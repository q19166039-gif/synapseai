#!/usr/bin/env bash
# 生产部署（R01 门禁落地 + R03 不可变镜像 + R05/R10/R11/R12/R14/R18 整改）
#
# 关键保证：
#   1. 应用镜像与迁移镜像分别校验引用形态，禁止混用（应用不得带 -migrate，迁移必须带）
#   2. 生产优先使用完整 digest；出现 release-manifest.json 时交叉校验
#      应用镜像 / 迁移镜像 / commit 三者一致
#   3. APP_IMAGE 与 MIGRATE_IMAGE 在**整个部署事务内**保持同一取值，并持久化到
#      state/images.env，避免重启或后续命令插值到旧版本
#   4. 生产必须显式配置 MIGRATION_DATABASE_URL，禁止回退到应用账户连接串
#   5. 迁移前强制备份（生产禁止 --skip-backup 绕过）
#   6. 状态机 PENDING → MIGRATING → STARTING → VERIFYING → SUCCESS / FAILED，
#      失败记录实际运行版本、失败阶段与迁移状态；迁移已成功但应用启动失败时
#      不盲目回退数据库
#   7. 部署后 healthz + 容器内 readyz（含业务表就绪）+ 运行镜像 ID 校验
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

usage() {
  cat <<'EOF'
用法: deploy.sh <image-ref> --migrate-image <ref> [选项]

  <image-ref>   应用镜像：ghcr.io/...@sha256:<64hex> 或 ghcr.io/...:<40 位 commit SHA>

选项:
  --migrate-image <ref>  迁移镜像（必须带 -migrate 标签或独立 digest）
  --manifest <file>      发布清单 release-manifest.json，用于交叉校验 digest 与 commit
  --skip-backup          仅非生产环境可用；生产环境直接拒绝
  --dry-run              只做校验并打印计划，不改动运行状态
  --test-mode            CI 演练模式（仅 GITHUB_ACTIONS=true 时可用）
EOF
}

IMAGE_REF=""
MIGRATE_IMAGE=""
MANIFEST=""
SKIP_BACKUP=0
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --migrate-image) shift; MIGRATE_IMAGE="${1:-}"; [ -n "$MIGRATE_IMAGE" ] || die "--migrate-image 需要镜像引用" ;;
    --manifest) shift; MANIFEST="${1:-}"; [ -n "$MANIFEST" ] || die "--manifest 需要文件路径" ;;
    --skip-backup) SKIP_BACKUP=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --test-mode) DEPLOY_TEST_MODE=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数: $1" ;;
    *) [ -z "$IMAGE_REF" ] || die "只能指定一个镜像引用"; IMAGE_REF="$1" ;;
  esac
  shift
done

[ -n "$IMAGE_REF" ] || { usage; die "必须指定应用镜像引用"; }
[ -n "$MIGRATE_IMAGE" ] || die "必须指定 --migrate-image（部署与迁移必须同版本，禁止不带迁移镜像上线）"
[ -f "$COMPOSE_FILE" ] || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"

assert_test_mode_allowed
require_cmd docker curl python3 flock
acquire_lock
guard_pending_release_transaction "$([ "$DRY_RUN" -eq 1 ] && echo dry-run || echo repair)"

# --- 0. 引用形态校验（R10：应用 / 迁移分别校验，禁止混用）---
APP_KIND="$(parse_app_image_ref "$IMAGE_REF")"
MIG_KIND="$(parse_migrate_image_ref "$MIGRATE_IMAGE")"
log "应用镜像: $IMAGE_REF ($APP_KIND)"
log "迁移镜像: $MIGRATE_IMAGE ($MIG_KIND)"

# 生产必须使用迁移账户连接串（R11）；正式部署必须提供发布清单并使用完整 digest（R20）
if [ "$DEPLOY_ENV" = "production" ] && [ "$DEPLOY_TEST_MODE" != "1" ]; then
  grep -qE '^MIGRATION_DATABASE_URL=.*[^ ]' "$ENV_FILE" || die "生产环境必须在 $ENV_FILE 显式配置 MIGRATION_DATABASE_URL（禁止回退到应用账户连接串）"
  [ -n "$MANIFEST" ] || die "生产部署必须提供 --manifest release-manifest.json（含 appDigest / migrateDigest / commit）"
  # P1-04R A06/A09：生产不允许测试 Cookie 配置，也不允许缺省 Origin/代理密钥
  if grep -qE '^(COOKIE_SECURE=0|SYNAPSE_TEST_MODE=1)' "$ENV_FILE"; then
    die "生产环境禁止 COOKIE_SECURE=0 / SYNAPSE_TEST_MODE=1（会关闭 Secure Cookie）"
  fi
  grep -qE '^APP_ORIGIN=https://[^ /]+' "$ENV_FILE" || die "生产环境必须配置 APP_ORIGIN=https://<公网主机>"
  grep -qE '^SYNAPSE_PROXY_SECRET=[A-Za-z0-9_-]{32,}' "$ENV_FILE" || die "生产环境必须配置至少 32 位的 SYNAPSE_PROXY_SECRET"
fi

# --- 1. 拉取并校验镜像来源 ---
APP_COMMIT="$(pull_and_verify_source "$IMAGE_REF" "应用")"
MIG_COMMIT="$(pull_and_verify_source "$MIGRATE_IMAGE" "迁移")"

if [ "$APP_KIND" = "tag" ]; then
  [ "${IMAGE_REF##*:}" = "$APP_COMMIT" ] || die "应用镜像 tag 与 revision 标签不一致"
fi
if [ "$MIG_KIND" = "tag" ]; then
  [ "${MIGRATE_IMAGE##*:}" = "${MIG_COMMIT}-migrate" ] || die "迁移镜像 tag 与 revision 标签不一致"
fi

if [ -n "$APP_COMMIT" ] && [ -n "$MIG_COMMIT" ]; then
  [ "$APP_COMMIT" = "$MIG_COMMIT" ] || die "应用镜像 commit($APP_COMMIT) 与迁移镜像 commit($MIG_COMMIT) 不一致"
fi

APP_IMAGE_DIGEST="$(resolve_image_digest "$IMAGE_REF")"
MIGRATE_IMAGE_DIGEST="$(resolve_image_digest "$MIGRATE_IMAGE")"
log "应用 digest: $APP_IMAGE_DIGEST"
log "迁移 digest: $MIGRATE_IMAGE_DIGEST"

if [ "$APP_KIND" = "digest" ]; then
  [ "${IMAGE_REF##*@}" = "$APP_IMAGE_DIGEST" ] || die "拉取到的应用 digest 与目标不一致"
fi
if [ "$MIG_KIND" = "digest" ]; then
  [ "${MIGRATE_IMAGE##*@}" = "$MIGRATE_IMAGE_DIGEST" ] || die "拉取到的迁移 digest 与目标不一致"
fi
require_production_digest_refs "$IMAGE_REF" "$MIGRATE_IMAGE"

DEPLOY_COMMIT="${APP_COMMIT:-${MANIFEST_COMMIT:-}}"
MANIFEST_CI_URL=""
if [ -n "$MANIFEST" ]; then
  MANIFEST_APP="$(MANIFEST_JSON="$(cat "$MANIFEST")" python3 -c 'import json,os;print(json.loads(os.environ["MANIFEST_JSON"]).get("commit",""))')"
  DEPLOY_COMMIT="${DEPLOY_COMMIT:-$MANIFEST_APP}"
  MANIFEST_CI_URL="$(verify_release_manifest "$MANIFEST" "$APP_IMAGE_DIGEST" "$MIGRATE_IMAGE_DIGEST" "$DEPLOY_COMMIT")" \
    || die "发布清单校验失败（应用/迁移镜像、commit 或 ciRunUrl 不对应）"
  log "发布清单校验通过：$MANIFEST（CI=$MANIFEST_CI_URL）"
fi

[ -n "$DEPLOY_COMMIT" ] || die "无法确定部署 commit（缺少镜像 revision 标签与 manifest）"

# --- 2. CI 门禁：严格使用清单声明的 run，不再用同 commit 的任意成功 run 替代 ---
if [ -n "$MANIFEST_CI_URL" ]; then
  verify_manifest_ci_run "$MANIFEST" "$DEPLOY_COMMIT" "$MANIFEST_CI_URL" \
    || die "发布清单 artifact 与 CI run 校验失败"
  CI_URL="$MANIFEST_CI_URL"
  log "CI 运行（来自发布清单 artifact）: $CI_URL"
else
  CI_URL="$(verify_ci_success "$DEPLOY_COMMIT")" || die "commit $DEPLOY_COMMIT 未通过 CI，拒绝部署"
  log "CI 运行（无清单回退校验）: $CI_URL"
fi

# --- 2b. 角色脚本漂移门禁（0005）---
# 生产目标版本的 roles.sql 必须与本机部署副本逐字节一致；同时静态确认脚本已包含
# 0005 三张表的专用授权，避免旧副本在迁移后漏授新表。
ROLES_SQL="scripts/postgres/roles.sql"
[ -r "$ROLES_SQL" ] || die "缺少 $ROLES_SQL"
for table in learning_progress exercise_attempts wrong_answers; do
  grep -q "'$table'" "$ROLES_SQL" || die "部署副本 $ROLES_SQL 未包含 0005 表 $table 的授权"
done
ROLES_SQL_SHA256="$(sha256sum "$ROLES_SQL" | awk '{print $1}')"
log "部署副本 roles.sql sha256=$ROLES_SQL_SHA256"
if [ -n "$MANIFEST" ]; then
  MANIFEST_ROLES_SHA="$(MANIFEST_JSON="$(cat "$MANIFEST")" python3 -c 'import json,os;print(json.loads(os.environ["MANIFEST_JSON"]).get("rolesSqlSha256",""))')"
  if [ "$DEPLOY_ENV" = "production" ] && [ "$DEPLOY_TEST_MODE" != "1" ]; then
    [ -n "$MANIFEST_ROLES_SHA" ] || die "生产发布清单缺少 rolesSqlSha256，拒绝部署"
    [ "$MANIFEST_ROLES_SHA" = "$ROLES_SQL_SHA256" ] || die "roles.sql 配置漂移：清单=$MANIFEST_ROLES_SHA 部署副本=$ROLES_SQL_SHA256"
    log "roles.sql 与目标版本清单一致"
  fi
fi

# --- 2c. 部署脚本版本/哈希门禁 ---
# 发布清单绑定该 commit 的部署脚本哈希；任何 deploy/lib/assert/备份/回滚脚本
# 漂移都在这里失败，禁止在脚本版本不一致时宣告部署成功。
if [ -n "$MANIFEST" ]; then
  FAIL_STAGE="deploy-scripts"
  ./scripts/check-deploy-scripts.sh "$MANIFEST" \
    || die "部署脚本版本/哈希校验失败：请先按发布流程同步 /opt/synapseai/scripts"
fi

# --- 3. 整个事务内固定镜像变量（R10/R12/R19）---
# 目标镜像只通过当前进程环境变量传递给 compose，**验收前不写 images.env**：
# 一旦写入，宿主机重启或后续手工 `compose up` 就会把未验收的镜像当成正式版本。
APP_IMAGE="$IMAGE_REF"
export APP_IMAGE MIGRATE_IMAGE

CURRENT_IMAGE="$(release_field current image)"
CURRENT_DIGEST="$(release_field current digest)"
log "部署前版本: ${CURRENT_IMAGE:-未记录} ${CURRENT_DIGEST:-}"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run：校验全部通过，未做任何变更（不写 deploy-state / images.env / release.json）"
  log "  计划应用镜像: $APP_IMAGE ($APP_IMAGE_DIGEST)"
  log "  计划迁移镜像: $MIGRATE_IMAGE ($MIGRATE_IMAGE_DIGEST)"
  log "  计划 commit  : $DEPLOY_COMMIT"
  exit 0
fi

set_state PENDING "validate" "开始校验镜像与门禁"
FAIL_STAGE="validate"
# 任意阶段失败（含 die 的显式 exit）都落一条 FAILED 状态：
# 记录目标版本、实际运行版本与迁移状态；**不写 release.json / images.env**，
# 未验收的镜像绝不会被记为正式成功版本（R19）
on_exit() {
  local rc="${1:-1}"
  [ "$rc" -ne 0 ] || return 0
  set +e
  trap - EXIT
  # 先落 FAILED（不依赖任何 docker/psql 探测），再补迁移状态：保证退出码非 0 时状态一定翻转
  MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "部署失败（exit=$rc）" || warn "无法写入失败状态"
  MIGRATION_STATE="$(migration_state_summary 20 2>/dev/null)" || MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "部署失败（exit=$rc，迁移状态=${MIGRATION_STATE}）" || warn "无法写入失败状态"
  exit "$rc"
}
trap 'rc=$?; on_exit "$rc"' EXIT

# 事务开始后，任何 die 都必须先把状态落 FAILED，再退出（避免只留下 MIGRATING 卡死）
die() {
  set +e
  MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "$*" >/dev/null 2>&1 || true
  printf '[deploy] 错误: %s\n' "$*" >&2
  exit 1
}

# --- 4. 数据库就绪 + 角色初始化（角色必须先于迁移存在，备份也依赖数据库在线）---
FAIL_STAGE="roles-bootstrap"
set_state MIGRATING "roles-bootstrap" "启动数据库并初始化角色"
log "启动数据库并初始化角色"
compose up -d postgres
wait_service_healthy postgres 120
./scripts/db-bootstrap-roles.sh

# --- 5. 迁移前备份（生产禁止跳过）---
FAIL_STAGE="backup"
if [ "$SKIP_BACKUP" -eq 1 ]; then
  [ "$DEPLOY_ENV" != "production" ] || die "生产环境禁止 --skip-backup：迁移前必须完成备份"
  warn "已跳过迁移前备份（非生产环境，--skip-backup）"
else
  log "执行迁移前备份"
  env COMPOSE_FILE="$COMPOSE_FILE" ENV_FILE="$ENV_FILE" STATE_DIR="$STATE_DIR" ./scripts/backup.sh
fi

# --- 6. 迁移（与应用启动分离）---
FAIL_STAGE="migrating"
set_state MIGRATING "migrating" "执行数据库迁移：$MIGRATE_IMAGE"
log "执行迁移: $MIGRATE_IMAGE"
# 先确认数据库没有领先于本次目标版本的迁移，避免把旧 commit 部署到已升级的库
assert_migration_history_not_ahead
if ! run_migrator "migrate deploy"; then
  FAIL_STAGE="migrating"
  die "数据库迁移失败（迁移镜像 ${MIGRATE_IMAGE}）；应用不会被替换"
fi

# 迁移后补逐表授权（roles.sql 幂等，建表后再次执行才生效）
./scripts/db-bootstrap-roles.sh
FAIL_STAGE="db-privileges"
./scripts/assert-db-roles.sh
MIGRATION_STATE="applied"

# --- 7. 启动应用 ---
FAIL_STAGE="starting"
set_state STARTING "starting" "启动应用容器：$APP_IMAGE"
log "启动应用容器"
compose up -d --remove-orphans

# --- 8. 验证 ---
FAIL_STAGE="verifying"
set_state VERIFYING "verifying" "等待 healthz 与 readyz"
wait_http_200 "$HEALTH_URL" 150 "healthz"
log "healthz 通过"
wait_readyz 90
log "readyz 通过（数据库真实查询 + 业务表就绪）"

RUNNING_ID="$(verify_running_image "$IMAGE_REF")"
log "运行镜像 ID 校验通过: $RUNNING_ID"

# --- 9. 验收通过后才更新正式版本记录（R19/R01）---
# 先写完整状态事务意图，再逐个更新 images.env / manifest / release.json / deploy-state.json；
# 任一步中断时意图保留，recover.sh 可幂等重放，不允许把单文件 rename 当作整体原子。
TXN="$(begin_release_transaction "deploy" "$APP_IMAGE" "$APP_IMAGE_DIGEST" "$MIGRATE_IMAGE" "$MIGRATE_IMAGE_DIGEST" "$DEPLOY_COMMIT" "$CI_URL" "$MANIFEST" "SUCCESS" "completed" "部署成功")"   || die "写发布状态事务意图失败"
apply_release_transaction "$TXN"
log "部署完成"
log "  app      : $APP_IMAGE"
log "  app digest: $APP_IMAGE_DIGEST"
log "  migrate  : $MIGRATE_IMAGE"
log "  migrate digest: $MIGRATE_IMAGE_DIGEST"
log "  commit   : $DEPLOY_COMMIT"
log "  ci       : $CI_URL"
log "  上一版本 : ${CURRENT_IMAGE:-无}"
