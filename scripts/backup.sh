#!/usr/bin/env bash
# 备份：pg_dump + 持久资源打包；保留 7 日
# 生产环境编排为 compose.prod.yaml（需要 APP_IMAGE/MIGRATE_IMAGE 与 .env），
# 因此这里显式带上 .env 与 state/images.env，保证与部署使用同一套镜像引用。
set -euo pipefail
cd "$(dirname "$0")/.."

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="backups/${STAMP}"
mkdir -p "$OUT"

COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml

compose_args=(-f "$COMPOSE_FILE")
for f in .env state/images.env; do
  [ -f "$f" ] && compose_args+=(--env-file "$f")
done

docker compose "${compose_args[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$OUT/db.dump"
tar czf "$OUT/volumes.tar.gz" -C data . 2>/dev/null || true
[ -s "$OUT/db.dump" ] || { echo "备份失败：db.dump 为空"; exit 1; }
sha256sum "$OUT"/* > "$OUT/SHA256SUMS"
ls -1dt backups/*/ | tail -n +8 | xargs -r rm -rf   # 保留最近 7 份
echo "备份完成：$OUT"
