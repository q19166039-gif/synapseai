#!/usr/bin/env bash
# 恢复：需显式 --yes-confirm 参数；恢复正式数据前必须取得用户确认
set -euo pipefail
DIR="${1:?用法: restore.sh <备份目录> --yes-confirm}"
CONFIRM="${2:-}"
cd "$(dirname "$0")/.."
[ "$CONFIRM" = "--yes-confirm" ] || { echo "缺少 --yes-confirm，已中止"; exit 1; }
[ -s "$DIR/db.dump" ] || { echo "备份不完整：缺少 db.dump"; exit 1; }
docker compose -f "${COMPOSE_FILE:-compose.yaml}" exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < "$DIR/db.dump"
echo "恢复完成：$DIR"
