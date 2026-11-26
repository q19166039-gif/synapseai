#!/usr/bin/env bash
# 部署/回滚公共函数（R01/R03/R05）
# 只在目标服务器（大阪 /opt/synapseai）执行，不在 CI 里跑。
set -euo pipefail

REPO_SLUG="${REPO_SLUG:-q19166039-gif/synapseai}"
IMAGE_REPO="${IMAGE_REPO:-ghcr.io/q19166039-gif/synapseai}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
RELEASE_FILE="$STATE_DIR/release.json"
HISTORY_FILE="$STATE_DIR/deploy-history.log"
DEPLOY_LOCK="${DEPLOY_LOCK:-/var/lock/synapseai-deploy.lock}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8000/api/healthz}"
GH_API="${GH_API:-https://api.github.com}"

log() { printf '[deploy] %s\n' "$*"; }
warn() { printf '[deploy] 警告: %s\n' "$*" >&2; }
die() { printf '[deploy] 错误: %s\n' "$*" >&2; exit 1; }

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || die "缺少命令: $c"
  done
}

acquire_lock() {
  require_cmd flock
  exec 9>"$DEPLOY_LOCK" || die "无法打开部署锁 $DEPLOY_LOCK"
  flock -n 9 || die "已有部署/回滚正在执行（部署锁被占用）"
}

gh_token() {
  if [ -n "${GH_TOKEN:-}" ]; then printf '%s' "$GH_TOKEN"; return 0; fi
  local f="${GH_TOKEN_FILE:-$HOME/.config/synapseai/gh-token}"
  [ -r "$f" ] || die "缺少 GitHub token：设置 GH_TOKEN 或写入 $f（只需读仓库权限）"
  tr -d '\r\n' < "$f"
}

gh_get() { # $1=API path
  local tok
  tok="$(gh_token)"
  curl -fsS --max-time 30 \
    -H "Authorization: Bearer $tok" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$GH_API$1"
}

# 校验镜像引用形态：只接受本仓库 + 完整 digest 或 40 位 commit tag
# 返回：digest | tag
parse_image_ref() {
  local ref="$1" hex
  [ -n "$ref" ] || die "镜像引用为空"
  case "$ref" in
    "$IMAGE_REPO"@sha256:*)
      hex="${ref##*@sha256:}"
      case "$hex" in
        *[!0-9a-f]*|"") die "digest 非法：$ref" ;;
      esac
      [ "${#hex}" -eq 64 ] || die "digest 长度必须为 64 位十六进制：$ref"
      printf 'digest'
      ;;
    "$IMAGE_REPO":*)
      hex="${ref##*:}"
      case "$hex" in
        *[!0-9a-f]*|"") die "tag 非法（禁止 latest/main 等可变标签）：$ref" ;;
      esac
      [ "${#hex}" -eq 40 ] || die "tag 必须是 40 位 commit SHA：$ref"
      printf 'tag'
      ;;
    *)
      die "镜像必须来自 $IMAGE_REPO，且形如 $IMAGE_REPO@sha256:<64hex> 或 $IMAGE_REPO:<40hex>"
      ;;
  esac
}

image_label() { # $1=ref $2=label
  docker image inspect --format "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null || true
}

image_repo_digest() { # $1=ref -> repo@digest
  docker image inspect --format '{{ index .RepoDigests 0 }}' "$1" 2>/dev/null || true
}

# 拉取镜像并校验来源标签（org.opencontainers.image.source / revision）
pull_and_verify_source() { # $1=ref -> stdout: commit sha
  local ref="$1" source revision expected_commit=""
  docker pull -q "$ref" >/dev/null || die "镜像拉取失败：$ref（检查 GHCR 凭据/权限）"

  source="$(image_label "$ref" org.opencontainers.image.source)"
  revision="$(image_label "$ref" org.opencontainers.image.revision)"

  case "$source" in
    *"$REPO_SLUG"*) : ;;
    *) die "镜像来源标签不符：source=$source（期望包含 $REPO_SLUG）" ;;
  esac

  case "$revision" in
    *[!0-9a-f]*|"") die "镜像缺少合法 org.opencontainers.image.revision 标签" ;;
  esac
  [ "${#revision}" -eq 40 ] || die "镜像 revision 标签不是 40 位 commit SHA：$revision"

  printf '%s' "$revision"
}

# 校验该 commit 在 main 上存在成功的 pipeline 运行（R01 门禁的服务端落地）
verify_ci_success() { # $1=commit -> stdout: run html_url
  local commit="$1" json
  json="$(gh_get "/repos/$REPO_SLUG/actions/runs?head_sha=$commit&per_page=30")" || die "无法查询 CI 运行状态"
  CI_JSON="$json" python3 - "$commit" <<'PY'
import json, os, sys
commit = sys.argv[1]
data = json.loads(os.environ["CI_JSON"])
runs = [
    r for r in data.get("workflow_runs", [])
    if r.get("name") == "pipeline"
    and r.get("head_sha") == commit
    and r.get("head_branch") == "main"
    and r.get("event") == "push"
]
ok = [r for r in runs if r.get("conclusion") == "success"]
if not ok:
    print(f"没有针对 {commit} 的成功 pipeline 运行（找到 {len(runs)} 条同 commit 运行）", file=sys.stderr)
    sys.exit(3)
print(ok[0]["html_url"])
PY
}

wait_http_200() { # $1=url $2=timeout seconds $3=描述
  local url="$1" timeout="${2:-90}" desc="${3:-$1}" deadline
  deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if curl -fsS --max-time 5 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  die "${desc} 在 ${timeout}s 内未通过：$url"
}

# readyz 被 Caddy 屏蔽在公网入口，只能在容器内探测
wait_readyz() { # $1=timeout
  local timeout="${1:-60}" deadline
  deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if compose exec -T app wget -q -O- http://127.0.0.1:3000/api/readyz >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  die "容器内 /api/readyz 在 ${timeout}s 内仍为 503（数据库不可用或凭据错误）"
}

# 校验容器实际运行的镜像与目标一致（不能只看 HTTP 200）
verify_running_image() { # $1=ref
  local ref="$1" cid running_id target_id
  cid="$(compose ps -q app)"
  [ -n "$cid" ] || die "app 容器不存在"
  running_id="$(docker inspect --format '{{.Image}}' "$cid")"
  target_id="$(docker image inspect --format '{{.Id}}' "$ref")"
  [ "$running_id" = "$target_id" ] || die "运行中容器镜像($running_id)与目标($target_id)不一致"
  printf '%s' "$running_id"
}

read_release() { # -> stdout JSON（无文件时输出 {}）
  if [ -r "$RELEASE_FILE" ]; then cat "$RELEASE_FILE"; else printf '{}'; fi
}

# 原子写入发布状态（保留 current 与 previous）
write_release() { # $1=image $2=digest $3=commit $4=ci_url
  local image="$1" digest="$2" commit="$3" ci_url="$4" prev_json tmp
  mkdir -p "$STATE_DIR"
  [ -d "$STATE_DIR" ] || die "无法创建状态目录 $STATE_DIR"
  chmod 700 "$STATE_DIR" 2>/dev/null || true
  prev_json="$(read_release)"
  tmp="$(mktemp "$STATE_DIR/release.XXXXXX")"
  PREV_JSON="$prev_json" python3 - "$image" "$digest" "$commit" "$ci_url" > "$tmp" <<'PY'
import datetime, json, os, sys
image, digest, commit, ci_url = sys.argv[1:5]
prev = json.loads(os.environ.get("PREV_JSON") or "{}")
current_old = prev.get("current")
state = {
    "current": {
        "image": image,
        "digest": digest,
        "commit": commit,
        "ciRunUrl": ci_url,
        "deployedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    },
    "previous": current_old if current_old else prev.get("previous"),
}
print(json.dumps(state, indent=2, ensure_ascii=False))
PY
  mv "$tmp" "$RELEASE_FILE"
  chmod 600 "$RELEASE_FILE"
  printf '%s %s %s %s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$image" "$digest" "$commit" >> "$HISTORY_FILE"
  chmod 600 "$HISTORY_FILE" 2>/dev/null || true
}

release_field() { # $1=slot(current|previous) $2=field
  RELEASE_JSON="$(read_release)" python3 - "$1" "$2" <<'PY'
import json, os, sys
slot, field = sys.argv[1], sys.argv[2]
data = json.loads(os.environ["RELEASE_JSON"])
obj = data.get(slot) or {}
print(obj.get(field, ""))
PY
}
