#!/usr/bin/env bash
# 恢复：需显式 --yes-confirm；默认禁止直接恢复生产库，需 RESTORE_ALLOW_PRODUCTION=1。
# 独立恢复演练请使用 scripts/db-restore-drill.sh。
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${1:?用法: restore.sh <备份目录> --yes-confirm}"
CONFIRM="${2:-}"
[ "$CONFIRM" = "--yes-confirm" ] || { echo "缺少 --yes-confirm，已中止"; exit 1; }
[ -s "$DIR/db.dump" ] || { echo "备份不完整：缺少 db.dump"; exit 1; }
[ -s "$DIR/SHA256SUMS" ] || { echo "备份缺少 SHA256SUMS，拒绝恢复"; exit 1; }

# 只校验 db.dump 一行，避免 SHA 文件里的绝对路径在其他机器失效。
EXPECTED="$(awk '$2=="db.dump" || $2 ~ /\/db.dump$/{print $1; exit}' "$DIR/SHA256SUMS")"
[ -n "$EXPECTED" ] || { echo "SHA256SUMS 中没有 db.dump，拒绝恢复"; exit 1; }
ACTUAL="$(sha256sum "$DIR/db.dump" | awk '{print $1}')"
[ "$EXPECTED" = "$ACTUAL" ] || { echo "db.dump 校验失败，拒绝恢复"; exit 1; }

COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
compose_args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
[ -f "$STATE_DIR/images.env" ] && compose_args+=(--env-file "$STATE_DIR/images.env")

DB_NAME="$(docker compose "${compose_args[@]}" exec -T postgres sh -c 'printf "%s" "$POSTGRES_DB"')"
case "$DB_NAME" in
  *test*|*drill*) : ;;
  *)
    [ "${RESTORE_ALLOW_PRODUCTION:-0}" = "1" ] || {
      echo "目标库 '$DB_NAME' 不像测试/演练库；正式恢复需显式 RESTORE_ALLOW_PRODUCTION=1" >&2
      exit 1
    }
    ;;
esac

echo "即将恢复备份 '$DIR' 到数据库 '$DB_NAME'。"
docker compose "${compose_args[@]}" exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < "$DIR/db.dump"
echo "恢复完成：$DIR"
