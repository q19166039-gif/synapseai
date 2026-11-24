#!/usr/bin/env bash
# 回滚到上一可用镜像：rollback.sh <commit-sha>
set -euo pipefail
SHA="${1:?用法: rollback.sh <commit-sha>}"
cd "$(dirname "$0")/.."
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=${SHA}/" .env
docker compose pull app && docker compose up -d app
curl -fsS http://127.0.0.1:8000/api/healthz >/dev/null && echo "回滚成功：${SHA}"
