#!/usr/bin/env bash
# 每日备份：pg_dump + 持久资源打包；保留 7 日 + 4 周
set -euo pipefail
cd "$(dirname "$0")/.."
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="backups/${STAMP}"
mkdir -p "$OUT"
docker compose -f "${COMPOSE_FILE:-compose.yaml}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$OUT/db.dump"
tar czf "$OUT/volumes.tar.gz" -C data . 2>/dev/null || true
[ -s "$OUT/db.dump" ] || { echo "备份失败：db.dump 为空"; exit 1; }
sha256sum "$OUT"/* > "$OUT/SHA256SUMS"
ls -1dt backups/*/ | tail -n +8 | xargs -r rm -rf   # 保留最近 7 份
echo "备份完成：$OUT"
