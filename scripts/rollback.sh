#!/usr/bin/env bash
# 回滚（R05 + R14/R18 整改）
#
# 关键保证：
#   1. 应用镜像与迁移镜像分别校验引用形态，禁止混用；生产优先 digest
#   2. 默认回滚到状态文件记录的 previous（同时取它的应用与迁移镜像及其 digest）
#   3. 部署锁防并发；使用与部署完全相同的镜像来源与 CI 门禁
#   4. 回滚前用目标版本的迁移镜像执行 `prisma migrate status`：
#      只有确认旧应用与当前 schema 兼容才允许回滚应用镜像
#   5. 绝不自动执行破坏性数据库恢复（无 pg_restore / DROP / migrate reset）
#   6. 失败时记录阶段与数据库迁移状态；迁移已成功而新应用启动失败的场景，
#      不盲目回退数据库
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

usage() {
  cat <<'EOF'
用法: rollback.sh [<image-ref>] [--migrate-image <ref>] [--manifest <file>] [--dry-run] [--test-mode]

  <image-ref>            省略时使用 state/release.json 中 previous 的应用镜像
  --migrate-image <ref>  目标版本的迁移镜像（等价于 previous 记录的迁移镜像）

说明:
  - 回滚只切换应用镜像，不做任何数据库结构回退或数据恢复
  - 目标版本 migrations 与数据库现状不一致时拒绝回滚（需前向修复）
EOF
}

IMAGE_REF=""
MIGRATE_IMAGE=""
MANIFEST=""
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --migrate-image) shift; MIGRATE_IMAGE="${1:-}"; [ -n "$MIGRATE_IMAGE" ] || die "--migrate-image 需要镜像引用" ;;
    --manifest) shift; MANIFEST="${1:-}"; [ -n "$MANIFEST" ] || die "--manifest 需要文件路径" ;;
    --dry-run) DRY_RUN=1 ;;
    --test-mode) DEPLOY_TEST_MODE=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数: $1" ;;
    *) [ -z "$IMAGE_REF" ] || die "只能指定一个镜像引用"; IMAGE_REF="$1" ;;
  esac
  shift
done

[ -f "$COMPOSE_FILE" ] || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
assert_test_mode_allowed
require_cmd docker curl python3 flock
acquire_lock
guard_pending_release_transaction "$([ "$DRY_RUN" -eq 1 ] && echo dry-run || echo repair)"
FAIL_STAGE="validate"
on_exit() {
  local rc="${1:-1}"
  [ "$rc" -ne 0 ] || return 0
  # dry-run 不得改动正式部署状态（R19）
  [ "$DRY_RUN" -eq 0 ] || return 0
  set +e
  trap - EXIT
  MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "回滚失败（exit=$rc）" || warn "无法写入失败状态"
  MIGRATION_STATE="$(migration_state_summary 20 2>/dev/null)" || MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "回滚失败（exit=$rc，迁移状态=${MIGRATION_STATE}）" || warn "无法写入失败状态"
  exit "$rc"
}
trap 'rc=$?; on_exit "$rc"' EXIT
# 事务开始后 die 也必须落 FAILED（dry-run 除外）
die() {
  if [ "$DRY_RUN" -eq 1 ]; then printf '[deploy] 错误: %s\n' "$*" >&2; exit 1; fi
  set +e
  set_state FAILED "${FAIL_STAGE:-unknown}" "$*" >/dev/null 2>&1 || true
  printf '[deploy] 错误: %s\n' "$*" >&2
  exit 1
}

# --- 目标版本（应用 + 迁移必须成对）---
if [ -z "$IMAGE_REF" ]; then
  IMAGE_REF="$(release_field previous image)"
  [ -n "$IMAGE_REF" ] || die "状态文件中没有可用的 previous 版本，请显式指定镜像引用"
  [ -n "$MIGRATE_IMAGE" ] || MIGRATE_IMAGE="$(release_field previous migrateImage)"
  [ -n "$MIGRATE_IMAGE" ] || die "previous 记录缺少迁移镜像，无法校验 schema 兼容性，拒绝回滚"
  log "使用 state 中记录的 previous: $IMAGE_REF"
fi
[ -n "$MIGRATE_IMAGE" ] || die "必须提供 --migrate-image（或 previous 中记录的迁移镜像），否则无法校验 schema 兼容性，拒绝回滚"

parse_app_image_ref "$IMAGE_REF" >/dev/null
parse_migrate_image_ref "$MIGRATE_IMAGE" >/dev/null
require_production_digest_refs "$IMAGE_REF" "$MIGRATE_IMAGE"

APP_COMMIT="$(pull_and_verify_source "$IMAGE_REF" "应用")"
MIG_COMMIT="$(pull_and_verify_source "$MIGRATE_IMAGE" "迁移")"
if [ -n "$APP_COMMIT" ] && [ -n "$MIG_COMMIT" ]; then
  [ "$APP_COMMIT" = "$MIG_COMMIT" ] || die "目标应用 commit($APP_COMMIT) 与迁移镜像 commit($MIG_COMMIT) 不一致"
fi
APP_IMAGE_DIGEST="$(resolve_image_digest "$IMAGE_REF")"
MIGRATE_IMAGE_DIGEST="$(resolve_image_digest "$MIGRATE_IMAGE")"
log "回滚目标: $IMAGE_REF (digest $APP_IMAGE_DIGEST, commit ${APP_COMMIT:-未知})"

# R01：回滚必须绑定目标版本的真实发布清单。优先显式 --manifest，
# 否则只使用 previous 记录中归档的清单；生产环境没有清单直接拒绝，不能再以任意成功 run 代替。
if [ -z "$MANIFEST" ]; then
  PREV_MANIFEST="$(release_field previous manifestPath)"
  if [ -n "$PREV_MANIFEST" ] && [ -r "$PREV_MANIFEST" ]; then
    MANIFEST="$PREV_MANIFEST"
    log "使用 previous 记录的发布清单: $MANIFEST"
  fi
fi
if [ "$DEPLOY_ENV" = "production" ] && [ "$DEPLOY_TEST_MODE" != "1" ] && [ -z "$MANIFEST" ]; then
  die "生产回滚必须提供目标版本 --manifest（或 previous 中已归档的 manifestPath）；禁止无清单回滚"
fi

MANIFEST_CI_URL=""
if [ -n "$MANIFEST" ]; then
  MANIFEST_COMMIT="$(MANIFEST_JSON="$(cat "$MANIFEST")" python3 -c 'import json,os;print(json.loads(os.environ["MANIFEST_JSON"]).get("commit",""))')"
  DEPLOY_COMMIT="${APP_COMMIT:-$MANIFEST_COMMIT}"
  [ -n "$DEPLOY_COMMIT" ] || die "无法从镜像或清单确定回滚 commit"
  MANIFEST_CI_URL="$(verify_release_manifest "$MANIFEST" "$APP_IMAGE_DIGEST" "$MIGRATE_IMAGE_DIGEST" "$DEPLOY_COMMIT")" \
    || die "发布清单校验失败：目标镜像与清单不对应（appDigest / migrateDigest / commit 必须齐全一致）"
  verify_manifest_ci_run "$MANIFEST" "$DEPLOY_COMMIT" "$MANIFEST_CI_URL" \
    || die "发布清单 artifact 与 CI run 校验失败"
  CI_URL="$MANIFEST_CI_URL"
  log "发布清单校验通过：$MANIFEST（CI=$CI_URL）"
else
  [ "$DEPLOY_TEST_MODE" = "1" ] || die "非测试模式禁止无清单回滚"
  CI_URL="$(verify_ci_success "${APP_COMMIT:-unknown}")" || die "回滚 CI 门禁失败"
  DEPLOY_COMMIT="${APP_COMMIT:-unknown}"
  log "CI 门禁通过（测试模式）: $CI_URL"
fi

# --- schema 兼容性检查：目标版本 migrations 必须与数据库现状一致 ---
FAIL_STAGE="verifying-schema"
log "校验 schema 兼容性（migrate status，目标版本迁移镜像）"
APP_IMAGE="$IMAGE_REF"
MIGRATE_IMAGE="$MIGRATE_IMAGE"
export APP_IMAGE MIGRATE_IMAGE
STATUS_LOG="$(mktemp)"
set +e
run_migrator "migrate status" >"$STATUS_LOG" 2>&1
STATUS=$?
set -e
if [ "$STATUS" -ne 0 ]; then
  warn "迁移状态与目标版本不一致，拒绝回滚。日志摘要："
  sed -e 's#postgres\(ql\)\?://[^ ]*#<redacted-database-url>#g' "$STATUS_LOG" >&2 || true
  rm -f "$STATUS_LOG"
  die "数据库已应用到比目标版本更新的迁移，回滚会造成结构不兼容；请前向修复或人工评审"
fi
rm -f "$STATUS_LOG"
log "schema 兼容性检查通过"

CURRENT_IMAGE="$(release_field current image)"
CURRENT_DIGEST="$(release_field current digest)"
CURRENT_MIGRATE="$(release_field current migrateImage)"
PREVIOUS_BEFORE="$(release_field previous image)"
log "回滚前版本: ${CURRENT_IMAGE:-未记录} ${CURRENT_DIGEST:-}"
log "回滚前 previous: ${PREVIOUS_BEFORE:-无}"

if [ "$DRY_RUN" -eq 1 ]; then
  [ ! -f "$STATE_TXN_FILE" ] || die "存在未完成发布状态事务（$STATE_TXN_FILE），dry-run 不修改状态；请先运行 ./scripts/recover.sh"
  log "dry-run：校验通过，未做任何变更"
  exit 0
fi

# --- 执行回滚：只切换应用镜像，不触碰数据库结构、不恢复备份文件 ---
FAIL_STAGE="starting"
compose up -d --remove-orphans

FAIL_STAGE="verifying"
wait_http_200 "$HEALTH_URL" 90 "healthz"
log "healthz 通过"
wait_readyz 90
log "readyz 通过"

RUNNING_ID="$(verify_running_image "$IMAGE_REF")"
log "运行镜像 ID 校验通过: $RUNNING_ID"

# 记录：current=回滚目标（含迁移镜像 ref/digest），previous=回滚前版本。
# 有清单时同步归档并写入清单路径/SHA；release 的 ciRunUrl 来自清单，不用 manual-rollback 替代。
TXN="$(begin_release_transaction "rollback" "$IMAGE_REF" "$APP_IMAGE_DIGEST" "$MIGRATE_IMAGE" "$MIGRATE_IMAGE_DIGEST" "$DEPLOY_COMMIT" "$CI_URL" "$MANIFEST" "SUCCESS" "rolled-back" "回滚至 $IMAGE_REF")"   || die "写回滚状态事务意图失败"
apply_release_transaction "$TXN"

log "回滚成功（仅镜像回退，数据库结构未变更）"
log "  current  : $IMAGE_REF"
log "  迁移镜像 : $MIGRATE_IMAGE"
log "  previous : ${CURRENT_IMAGE:-无}（迁移镜像 ${CURRENT_MIGRATE:-无}）"
log "注意：若本次回滚由业务事故触发，请同步评估已应用迁移是否需要前向修复"
