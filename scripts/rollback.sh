#!/usr/bin/env bash
# 回滚（R05）
#
# 关键保证：
#   1. 镜像参数严格校验（必须是本仓库的 digest 或 40 位 commit tag，拒绝 latest）
#   2. 默认回滚到状态文件记录的 previous；显式指定镜像时同样记录到状态文件
#   3. 部署锁防并发
#   4. 回滚前用目标版本迁移镜像做 schema 兼容性检查，不兼容直接拒绝
#   5. 回滚后等待 healthz + 容器内真实 DB readyz，并校验运行镜像 digest 一致
#   6. 绝不自动执行破坏性数据库恢复（无 pg_restore / 无 DROP / 无 migrate reset）
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

usage() {
  cat <<'EOF'
用法: rollback.sh [<image-ref>] [--migrate-image <ref>] [--dry-run]

  <image-ref>            省略时回滚到 state/release.json 中的 previous
  --migrate-image <ref>  目标版本的迁移镜像，用于 schema 兼容性检查（必填）

说明:
  - 回滚只切换运行镜像，不做任何数据库结构回退或数据恢复
  - 目标版本与本库已应用迁移不兼容时，脚本拒绝执行（需人工制定前向修复方案）
EOF
}

IMAGE_REF=""
MIGRATE_IMAGE=""
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --migrate-image) shift; MIGRATE_IMAGE="${1:-}"; [ -n "$MIGRATE_IMAGE" ] || die "--migrate-image 需要镜像引用" ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数: $1" ;;
    *) [ -z "$IMAGE_REF" ] || die "只能指定一个镜像引用"; IMAGE_REF="$1" ;;
  esac
  shift
done

[ -f "$COMPOSE_FILE" ] || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
require_cmd docker curl python3 flock
acquire_lock

# --- 目标版本 ---
if [ -z "$IMAGE_REF" ]; then
  IMAGE_REF="$(release_field previous image)"
  [ -n "$IMAGE_REF" ] || die "状态文件中没有可用的 previous 版本，请显式指定镜像引用"
  log "未指定镜像，使用 state 中记录的 previous: $IMAGE_REF"
fi

IMAGE_KIND="$(parse_image_ref "$IMAGE_REF")"
[ -n "$MIGRATE_IMAGE" ] || die "必须提供 --migrate-image <目标版本迁移镜像>，否则无法校验 schema 兼容性，拒绝回滚"
parse_image_ref "$MIGRATE_IMAGE" >/dev/null

IMAGE_COMMIT="$(pull_and_verify_source "$IMAGE_REF")"
REPO_DIGEST="$(image_repo_digest "$IMAGE_REF")"
[ -n "$REPO_DIGEST" ] || die "无法读取镜像 repo digest"
IMAGE_DIGEST="${REPO_DIGEST##*@}"

if [ "$IMAGE_KIND" = "tag" ]; then
  [ "${IMAGE_REF##*:}" = "$IMAGE_COMMIT" ] || die "tag 与镜像 revision 标签不一致"
else
  [ "${IMAGE_REF##*@}" = "$IMAGE_DIGEST" ] || die "拉取到的 digest 与目标不一致"
fi
log "回滚目标: $IMAGE_REF (commit $IMAGE_COMMIT, digest $IMAGE_DIGEST)"

docker pull -q "$MIGRATE_IMAGE" >/dev/null || die "目标版本迁移镜像拉取失败"
MIG_REVISION="$(image_label "$MIGRATE_IMAGE" org.opencontainers.image.revision)"
[ "$MIG_REVISION" = "$IMAGE_COMMIT" ] || die "迁移镜像 revision 与目标 commit 不一致"

# --- 迁移兼容性检查：目标版本 migrations 目录必须与数据库现状一致 ---
log "校验 schema 兼容性（prisma migrate status）"
STATUS_LOG="$(mktemp)"
set +e
MIGRATE_IMAGE="$MIGRATE_IMAGE" compose --profile tools run --rm migrator \
  pnpm prisma migrate status >"$STATUS_LOG" 2>&1
STATUS=$?
set -e
if [ "$STATUS" -ne 0 ]; then
  warn "迁移状态与目标版本不一致，拒绝回滚。日志摘要："
  sed -e 's#postgres\(ql\)\?://[^ ]*#<redacted-database-url>#g' "$STATUS_LOG" >&2 || true
  rm -f "$STATUS_LOG"
  die "数据库已应用到比目标版本更新的迁移，自动回滚会造成结构不兼容；请前向修复或人工评审后再处理"
fi
rm -f "$STATUS_LOG"

CURRENT_IMAGE="$(release_field current image)"
CURRENT_DIGEST="$(release_field current digest)"
PREVIOUS_BEFORE="$(release_field previous image)"
log "回滚前版本: ${CURRENT_IMAGE:-未记录} ${CURRENT_DIGEST:-}"
log "回滚前 previous: ${PREVIOUS_BEFORE:-无}"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run：校验通过，未做任何变更"
  exit 0
fi

# --- 执行回滚：只切换镜像，不触碰数据库结构、不恢复备份文件 ---
APP_IMAGE="$IMAGE_REF" compose up -d --remove-orphans

wait_http_200 "$HEALTH_URL" 90 "healthz"
log "healthz 通过"
wait_readyz 60
log "readyz 通过（数据库真实查询）"

RUNNING_ID="$(verify_running_image "$IMAGE_REF")"
log "运行镜像 ID 校验通过: $RUNNING_ID"

# 记录：current=回滚目标，previous=回滚前版本（便于再次前滚）
write_release "$IMAGE_REF" "$IMAGE_DIGEST" "$IMAGE_COMMIT" "manual-rollback"

log "回滚成功（仅镜像回退，数据库结构未变更）"
log "  current  : $IMAGE_REF"
log "  previous : ${CURRENT_IMAGE:-无}"
log "注意：若本次回滚由业务事故触发，请同步评估已应用迁移是否需要前向修复"
