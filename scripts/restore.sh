#!/usr/bin/env bash
# 恢复（R03 加固）：显式目标身份 + 用户授权 + 生产恢复前备份 + 单事务恢复。
#
# 用法:
#   RESTORE_AUTHORIZED=1 ./scripts/restore.sh <backup-dir> --yes-confirm --target <db> [--target-class isolated|production] [--dry-run]
#   RESTORE_TARGET_CLASS=isolated ...                         # 测试/演练目标必须显式声明
#   RESTORE_ALLOW_PRODUCTION=1 RESTORE_PRE_BACKUP=<dir> ...   # production 目标额外必需
#
# 关键保证:
#   - 不以数据库名称作为唯一隔离判断；--target 必须与实际 POSTGRES_DB 完全一致。
#   - RESTORE_AUTHORIZED=1 是显式人工授权，缺失即拒绝。
#   - 目标看似生产库时，必须 RESTORE_ALLOW_PRODUCTION=1，且提供已校验的恢复前备份。
#   - pg_restore 使用 --single-transaction --exit-on-error --clean --if-exists；
#     任一 SQL 失败都会回滚整个恢复事务，不留下部分恢复状态。
#   - 独立恢复演练请使用 scripts/db-restore-drill.sh，不经过本脚本。
set -euo pipefail
cd "$(dirname "$0")/.."

DIR=""
CONFIRM=0
TARGET=""
TARGET_CLASS="${RESTORE_TARGET_CLASS:-production}"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes-confirm) CONFIRM=1 ;;
    --target) shift; TARGET="${1:-}" ;;
    --target-class) shift; TARGET_CLASS="${1:-}" ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,14p' "$0"; exit 0 ;;
    -*) echo "未知参数：$1" >&2; exit 2 ;;
    *)
      [ -z "$DIR" ] || { echo "只能指定一个备份目录" >&2; exit 2; }
      DIR="$1"
      ;;
  esac
  shift
done

[ -n "$DIR" ] || { echo "用法: restore.sh <备份目录> --yes-confirm --target <db>" >&2; exit 2; }
[ "$CONFIRM" -eq 1 ] || { echo "缺少 --yes-confirm，已中止" >&2; exit 1; }
[ "${RESTORE_AUTHORIZED:-0}" = "1" ] || {
  echo "缺少 RESTORE_AUTHORIZED=1：恢复必须有明确的人工授权" >&2
  exit 1
}
[ -n "$TARGET" ] || { echo "缺少 --target：必须显式声明恢复目标库" >&2; exit 1; }
case "$TARGET_CLASS" in
  isolated) ;;
  production) ;;
  *) echo "无效 --target-class：$TARGET_CLASS（只能是 isolated 或 production）" >&2; exit 2 ;;
esac

# 环境绑定：production 主机上禁止把目标“声明成 isolated”绕过生产恢复门禁。
# 本地演练/独立恢复环境必须显式 DEPLOY_ENV=test，不能只靠库名判断隔离。
if [ "$DEPLOY_ENV" = "production" ] && [ "$TARGET_CLASS" != "production" ]; then
  echo "DEPLOY_ENV=production 时禁止 --target-class=isolated；本地演练请显式设置 DEPLOY_ENV=test" >&2
  exit 1
fi

validate_backup() { # $1=目录 $2=用途；校验 SHA256SUMS 中全部文件
  local dir="$1" label="$2"
  [ -d "$dir" ] || { echo "$label 备份目录不存在：$dir" >&2; return 1; }
  [ -s "$dir/db.dump" ] || { echo "$label 备份不完整：缺少 db.dump" >&2; return 1; }
  [ -s "$dir/SHA256SUMS" ] || { echo "$label 备份缺少 SHA256SUMS，拒绝恢复" >&2; return 1; }
  ( cd "$dir" && sha256sum -c SHA256SUMS >/dev/null ) \
    || { echo "$label 备份 SHA256SUMS 校验失败，拒绝恢复" >&2; return 1; }
  return 0
}

validate_backup "$DIR" "待恢复" || exit 1

COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
compose_args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
[ -f "$STATE_DIR/images.env" ] && compose_args+=(--env-file "$STATE_DIR/images.env")

ACTUAL_DB="$(docker compose "${compose_args[@]}" exec -T postgres sh -c 'printf "%s" "$POSTGRES_DB"')"
[ -n "$ACTUAL_DB" ] || { echo "无法读取实际目标库名" >&2; exit 1; }
[ "$TARGET" = "$ACTUAL_DB" ] || {
  echo "目标身份不一致：--target=$TARGET，实际 POSTGRES_DB=$ACTUAL_DB" >&2
  exit 1
}

# 数据库名称只用于展示，不作为隔离环境的唯一依据；隔离/生产必须由调用人显式声明。
if [ "$TARGET_CLASS" = "production" ]; then
  [ "${RESTORE_ALLOW_PRODUCTION:-0}" = "1" ] || {
    echo "目标被声明为 production；正式恢复需 RESTORE_ALLOW_PRODUCTION=1" >&2
    exit 1
  }
  [ -n "${RESTORE_PRE_BACKUP:-}" ] || {
    echo "正式恢复前必须指定 RESTORE_PRE_BACKUP=<已校验备份目录>" >&2
    exit 1
  }
  validate_backup "$RESTORE_PRE_BACKUP" "恢复前" || exit 1
fi

echo "即将恢复 '$DIR' 到显式目标库 '$TARGET'（调用人声明 target-class=${TARGET_CLASS}）。"
if [ "$DRY_RUN" -eq 1 ]; then
  echo "dry-run：目标身份、授权与备份校验通过，未执行 pg_restore"
  exit 0
fi

# 单事务 + 遇错即停：在 PostgreSQL 事务内执行 DDL/DML，任何失败整体回滚。
# --clean/--if-exists 的删除也在同一事务中，不会留下“删了旧表但没恢复成新表”的中间态。
docker compose "${compose_args[@]}" exec -T postgres sh -c \
  'exec pg_restore -U "$POSTGRES_USER" -d "$1" --single-transaction --exit-on-error --clean --if-exists' \
  sh "$TARGET" < "$DIR/db.dump"

echo "恢复完成：$DIR -> $TARGET"
