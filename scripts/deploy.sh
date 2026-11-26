#!/usr/bin/env bash
# 生产部署（R01 门禁落地 + R03 不可变镜像 + R05 状态记录）
#
# 关键保证：
#   1. 只接受本仓库镜像的完整 digest 或 40 位 commit tag，拒绝 latest
#   2. 拉取后校验镜像标签（source / revision）确认镜像确实由目标 commit 构建
#   3. 通过 GitHub API 校验该 commit 在 main 上有成功的 pipeline 运行，否则拒绝部署
#   4. 部署锁防并发；迁移与业务启动分离；迁移前强制备份
#   5. 部署后等待 healthz + 容器内 readyz，并校验实际运行镜像 ID 与目标一致
#   6. 记录 current / previous 与部署历史
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

usage() {
  cat <<'EOF'
用法: deploy.sh <image-ref> [选项]

  <image-ref>   必须是 ghcr.io/q19166039-gif/synapseai@sha256:<64hex>
                或 ghcr.io/q19166039-gif/synapseai:<40 位 commit SHA>

选项:
  --migrate-image <ref>  同时执行数据库迁移（迁移镜像，同样必须是 digest 或 commit tag）
  --skip-backup          跳过迁移前备份（仅限明确知道无需备份的场景）
  --dry-run              只做校验并打印计划，不改动运行状态

示例:
  deploy.sh ghcr.io/q19166039-gif/synapseai@sha256:abc...
  deploy.sh ghcr.io/q19166039-gif/synapseai:$(git rev-parse HEAD) \
            --migrate-image ghcr.io/q19166039-gif/synapseai:$(git rev-parse HEAD)-migrate
EOF
}

IMAGE_REF=""
MIGRATE_IMAGE=""
SKIP_BACKUP=0
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --migrate-image) shift; MIGRATE_IMAGE="${1:-}"; [ -n "$MIGRATE_IMAGE" ] || die "--migrate-image 需要镜像引用" ;;
    --skip-backup) SKIP_BACKUP=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数: $1" ;;
    *) [ -z "$IMAGE_REF" ] || die "只能指定一个镜像引用"; IMAGE_REF="$1" ;;
  esac
  shift
done

[ -n "$IMAGE_REF" ] || { usage; die "必须指定镜像引用"; }
[ -f "$COMPOSE_FILE" ] || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"

require_cmd docker curl python3 flock
acquire_lock

IMAGE_KIND="$(parse_image_ref "$IMAGE_REF")"
log "目标镜像: $IMAGE_REF ($IMAGE_KIND)"

# --- 1. 拉取并校验镜像来源，得到镜像内记录的 commit ---
IMAGE_COMMIT="$(pull_and_verify_source "$IMAGE_REF")"
log "镜像 revision 标签: $IMAGE_COMMIT"

if [ "$IMAGE_KIND" = "tag" ]; then
  REF_COMMIT="${IMAGE_REF##*:}"
  [ "$REF_COMMIT" = "$IMAGE_COMMIT" ] \
    || die "tag($REF_COMMIT) 与镜像 revision 标签($IMAGE_COMMIT) 不一致，拒绝部署"
fi

REPO_DIGEST="$(image_repo_digest "$IMAGE_REF")"
[ -n "$REPO_DIGEST" ] || die "无法读取镜像 repo digest"
IMAGE_DIGEST="${REPO_DIGEST##*@}"
log "镜像 digest: $IMAGE_DIGEST"

if [ "$IMAGE_KIND" = "digest" ]; then
  [ "${IMAGE_REF##*@}" = "$IMAGE_DIGEST" ] || die "拉取到的 digest($IMAGE_DIGEST) 与目标不一致"
fi

# --- 2. CI 门禁：同一 commit 必须存在成功的 pipeline 运行 ---
CI_URL="$(verify_ci_success "$IMAGE_COMMIT")" || die "commit $IMAGE_COMMIT 未通过 CI，拒绝部署"
log "CI 运行: $CI_URL"

# --- 3. 迁移镜像（可选）同样要求不可变引用 ---
if [ -n "$MIGRATE_IMAGE" ]; then
  MIG_KIND="$(parse_image_ref "$MIGRATE_IMAGE")"
  docker pull -q "$MIGRATE_IMAGE" >/dev/null || die "迁移镜像拉取失败"
  MIG_REVISION="$(image_label "$MIGRATE_IMAGE" org.opencontainers.image.revision)"
  [ "$MIG_REVISION" = "$IMAGE_COMMIT" ] \
    || die "迁移镜像 revision($MIG_REVISION) 与应用镜像 commit($IMAGE_COMMIT) 不一致"
  log "迁移镜像校验通过: $MIGRATE_IMAGE ($MIG_KIND)"
fi

# --- 4. 记录部署前版本 ---
CURRENT_IMAGE="$(release_field current image)"
CURRENT_DIGEST="$(release_field current digest)"
log "部署前版本: ${CURRENT_IMAGE:-未记录} ${CURRENT_DIGEST:-}"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run：校验全部通过，未做任何变更"
  exit 0
fi

# --- 5. 迁移前备份（必须在任何结构变更前完成）---
if [ "$SKIP_BACKUP" -eq 1 ]; then
  warn "已跳过迁移前备份（--skip-backup）"
else
  log "执行迁移前备份"
  ./scripts/backup.sh
fi

# --- 6. 数据库迁移（与应用启动分离）---
if [ -n "$MIGRATE_IMAGE" ]; then
  log "执行迁移: $MIGRATE_IMAGE"
  MIGRATE_IMAGE="$MIGRATE_IMAGE" compose --profile tools run --rm migrator
else
  log "本次未指定迁移镜像，跳过迁移步骤"
fi

# --- 7. 启动新版本 ---
log "启动应用容器"
APP_IMAGE="$IMAGE_REF" compose up -d --remove-orphans

# --- 8. 就绪校验 ---
wait_http_200 "$HEALTH_URL" 90 "healthz"
log "healthz 通过"
wait_readyz 60
log "readyz 通过（数据库真实查询）"

RUNNING_ID="$(verify_running_image "$IMAGE_REF")"
log "运行镜像 ID 校验通过: $RUNNING_ID"

# --- 9. 记录部署后版本 ---
write_release "$IMAGE_REF" "$IMAGE_DIGEST" "$IMAGE_COMMIT" "$CI_URL"
log "部署完成"
log "  image    : $IMAGE_REF"
log "  digest   : $IMAGE_DIGEST"
log "  commit   : $IMAGE_COMMIT"
log "  ci       : $CI_URL"
log "  上一版本 : ${CURRENT_IMAGE:-无}"
