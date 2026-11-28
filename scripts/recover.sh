#!/usr/bin/env bash
# 失败恢复 / 宿主机重启后的应用启动入口（R19）
#
# 为什么需要这个脚本：
#   部署失败（尤其迁移已成功、应用未通过验收）后，state/images.env 仍指向**旧版本**。
#   此时若直接 `docker compose up -d`，就会拿旧应用去连已经升级过的库。
#   因此启动前必须用 images.env 记录的迁移镜像跑 `migrate status`，
#   确认 schema 与旧应用兼容；不兼容就拒绝启动，交给人工前向修复或回滚方案。
#
# 本脚本负责启动应用与入口；若存在未完成发布状态事务，会按意图重放 release/images/manifest，
# 应用验证通过后再补 deploy-state 并清除意图；不触碰数据库结构。
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

usage() {
  cat <<'EOF'
用法: recover.sh [--dry-run] [--test-mode]

  --dry-run     只做 schema 兼容性检查与镜像打印，不启动容器
  --test-mode   CI 演练模式（仅 GITHUB_ACTIONS=true 时可用）
EOF
}

DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --test-mode) DEPLOY_TEST_MODE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1" ;;
  esac
  shift
done

[ -f "$COMPOSE_FILE" ] || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
assert_test_mode_allowed
require_cmd docker curl python3 flock
acquire_lock

# R05：dry-run 不得重放正式发布事务。存在残留意图时直接拒绝，要求先执行正式 recover。
if [ "$DRY_RUN" -eq 1 ] && [ -f "$STATE_TXN_FILE" ]; then
  die "存在未完成发布状态事务（$STATE_TXN_FILE）：dry-run 不重放状态，请先执行正式 ./scripts/recover.sh"
fi

# 若上次发布状态提交中断，先只重放正式文件（images/release/manifest），
# 待应用启动并验证通过后再补 deploy-state 并清除意图。
recover_pending_release_transaction prepare

APP_IMAGE="$(images_env_value APP_IMAGE)"
MIGRATE_IMAGE="$(images_env_value MIGRATE_IMAGE)"
[ -n "$APP_IMAGE" ] || die "state/images.env 缺少 APP_IMAGE，无可用版本记录"
[ -n "$MIGRATE_IMAGE" ] || die "state/images.env 缺少 MIGRATE_IMAGE，无法校验 schema 兼容性"
export APP_IMAGE MIGRATE_IMAGE

# 恢复后写状态时不能把 target/commit 清空：digest 取自 images.env，commit 取自
# release.json，保证 deploy-state.json 与 release.json / images.env 仍然一致
APP_IMAGE_DIGEST="$(images_env_value APP_IMAGE_DIGEST)"
MIGRATE_IMAGE_DIGEST="$(images_env_value MIGRATE_IMAGE_DIGEST)"
DEPLOY_COMMIT="$(release_field current commit)"
export APP_IMAGE_DIGEST MIGRATE_IMAGE_DIGEST DEPLOY_COMMIT

log "恢复目标: $APP_IMAGE"
log "迁移镜像: $MIGRATE_IMAGE"
[ "$DEPLOY_ENV" = "production" ] && require_production_digest_refs "$APP_IMAGE" "$MIGRATE_IMAGE" || true

# 核心门禁：数据库可能已被新版本迁移过，旧应用不一定还兼容
assert_schema_compatible_with_refs "$APP_IMAGE" "$MIGRATE_IMAGE"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run：schema 兼容性检查通过，未启动容器、未修改任何状态"
  exit 0
fi

FAIL_STAGE="starting"
on_exit() {
  local rc="${1:-1}"
  [ "$rc" -ne 0 ] || return 0
  set +e
  trap - EXIT
  MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "恢复启动失败（exit=$rc）" || warn "无法写入失败状态"
  MIGRATION_STATE="$(migration_state_summary 20 2>/dev/null)" || MIGRATION_STATE="unknown"
  set_state FAILED "${FAIL_STAGE:-unknown}" "恢复启动失败（exit=$rc，迁移状态=${MIGRATION_STATE}）" || warn "无法写入失败状态"
  exit "$rc"
}
trap 'rc=$?; on_exit "$rc"' EXIT
die() {
  set +e
  set_state FAILED "${FAIL_STAGE:-unknown}" "$*" >/dev/null 2>&1 || true
  printf '[deploy] 错误: %s\n' "$*" >&2
  exit 1
}

compose up -d --remove-orphans

FAIL_STAGE="verifying"
wait_http_200 "$HEALTH_URL" 150 "healthz"
log "healthz 通过"
wait_readyz 90
log "readyz 通过"
verify_running_image "$APP_IMAGE" >/dev/null
log "运行镜像与 images.env 记录一致"

MIGRATION_STATE="applied"
if [ -f "$STATE_TXN_FILE" ]; then
  apply_release_transaction "$STATE_TXN_FILE" --complete
  log "未完成发布状态事务已在应用启动验证后提交"
else
  set_state SUCCESS "recovered" "使用 images.env 记录的版本恢复启动"
fi
log "恢复完成（数据库结构未变更；发布状态已按事务/现有记录对齐）"
