#!/usr/bin/env bash
# 用真实 Caddy 容器验证仓库 Caddyfile 的 HTTP 行为，而不是只做语法校验。
# - 上游 app 由同版本 Caddy 的 respond 子命令模拟，始终返回 200 + "upstream-ok"
# - 公网 Host 下四个健康路径及其子路径必须在 Caddy 层 404
# - 回环 Host 下 /api/healthz 仍应代理到上游，证明内部健康检查未被误伤
set -Eeuo pipefail
IFS=$'\n\t'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CADDY_IMAGE="${CADDY_IMAGE:-docker.m.daocloud.io/library/caddy:2.10-alpine}"
PUBLIC_HOST="${PUBLIC_HOST:-blog.synapseai.dpdns.org}"
NETWORK="synapseai-caddy-test-$$"
CADDY_NAME="synapseai-caddy-$$"
APP_NAME="synapseai-caddy-app-$$"
PORT="${CADDY_TEST_PORT:-18000}"
BODY_FILE="$(mktemp)"
CADDY_LOG="$(mktemp)"

cleanup() {
  docker rm -f "$CADDY_NAME" "$APP_NAME" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  rm -f "$BODY_FILE" "$CADDY_LOG"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  echo "--- caddy log ---" >&2
  cat "$CADDY_LOG" >&2 || true
  exit 1
}

request() {
  local host="$1"
  local path="$2"
  curl --noproxy '*' -sS --max-time 10 -o "$BODY_FILE" -w '%{http_code}' \
    -H "Host: $host" "http://127.0.0.1:${PORT}${path}"
}

assert_status() {
  local expected="$1"
  local host="$2"
  local path="$3"
  local actual
  actual="$(request "$host" "$path")"
  if [[ "$actual" != "$expected" ]]; then
    fail "${host}${path} 期望 HTTP ${expected}，实际 ${actual}"
  fi
  printf 'ok  %-28s %-48s %s\n' "$host" "$path" "$actual"
}

assert_body() {
  local expected="$1"
  local host="$2"
  local path="$3"
  assert_status 200 "$host" "$path"
  if ! grep -Fq "$expected" "$BODY_FILE"; then
    fail "${host}${path} 响应正文不含 ${expected}"
  fi
}

command -v docker >/dev/null || fail "缺少 docker"
command -v curl >/dev/null || fail "缺少 curl"

docker network create "$NETWORK" >/dev/null
docker run -d --rm --name "$APP_NAME" --network "$NETWORK" --network-alias app \
  --entrypoint caddy "$CADDY_IMAGE" respond --listen :3000 --body upstream-ok >/dev/null
docker run -d --name "$CADDY_NAME" --network "$NETWORK" \
  -e SYNAPSE_PROXY_SECRET=test-only-secret-not-for-production \
  -p "127.0.0.1:${PORT}:8000" \
  -v "${REPO_ROOT}/Caddyfile:/etc/caddy/Caddyfile:ro" \
  "$CADDY_IMAGE" >/dev/null

for _ in $(seq 1 40); do
  if curl --noproxy '*' -sS --max-time 1 -o /dev/null "http://127.0.0.1:${PORT}/" 2>/dev/null; then
    break
  fi
  sleep 0.25
done
docker logs "$CADDY_NAME" >"$CADDY_LOG" 2>&1 || true
curl --noproxy '*' -sS --max-time 3 -o /dev/null "http://127.0.0.1:${PORT}/" \
  || fail "Caddy 未在 127.0.0.1:${PORT} 就绪"

# 公网 Host：四个健康路径及一级/多级子路径都必须 404
for path in /api/healthz /api/healthz/ /api/healthz/probe /api/healthz/a/b \
            /api/readyz /api/readyz/ /api/readyz/probe /api/readyz/a/b \
            /healthz /healthz/ /healthz/probe /healthz/a/b \
            /readyz /readyz/ /readyz/probe /readyz/a/b; do
  assert_status 404 "$PUBLIC_HOST" "$path"
done

# 公网普通页面仍正常代理，证明 404 只作用于健康路径
assert_body upstream-ok "$PUBLIC_HOST" /
assert_body upstream-ok "$PUBLIC_HOST" /posts

# 内部回环 Host：应用健康检查仍可代理；readiness 保持只由容器内应用直连
assert_body upstream-ok 127.0.0.1 /api/healthz
assert_status 404 127.0.0.1 /api/readyz

echo "Caddy runtime test passed: $(basename "$REPO_ROOT")/Caddyfile"
