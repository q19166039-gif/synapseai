#!/usr/bin/env bash
# 部署/回滚公共函数（R01/R03/R05 + R10/R11/R12/R14/R18 整改）
# 只在目标服务器（大阪 /opt/synapseai）或 CI 部署演练中执行。
set -euo pipefail

REPO_SLUG="${REPO_SLUG:-q19166039-gif/synapseai}"
IMAGE_REPO="${IMAGE_REPO:-ghcr.io/q19166039-gif/synapseai}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
RELEASE_FILE="$STATE_DIR/release.json"
STATE_FILE="$STATE_DIR/deploy-state.json"
IMAGES_ENV_FILE="$STATE_DIR/images.env"
HISTORY_FILE="$STATE_DIR/deploy-history.log"
DEPLOY_LOCK="${DEPLOY_LOCK:-/var/lock/synapseai-deploy.lock}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8000/api/healthz}"
GH_API="${GH_API:-https://api.github.com}"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
# CI 演练模式：允许使用本地已加载镜像并跳过远端门禁（仅 GITHUB_ACTIONS 或显式 --test-mode 可用）
DEPLOY_TEST_MODE="${DEPLOY_TEST_MODE:-0}"

log() { printf '[deploy] %s\n' "$*"; }
warn() { printf '[deploy] 警告: %s\n' "$*" >&2; }
die() { printf '[deploy] 错误: %s\n' "$*" >&2; exit 1; }

# compose 始终带上持久化的镜像引用文件，保证重启/后续命令不会回到旧版本
compose() {
  local args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
  [ -f "$IMAGES_ENV_FILE" ] && args+=(--env-file "$IMAGES_ENV_FILE")
  docker compose "${args[@]}" "$@"
}

require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || die "缺少命令: $c"
  done
}

assert_test_mode_allowed() {
  [ "$DEPLOY_TEST_MODE" = "1" ] || return 0
  if [ "${GITHUB_ACTIONS:-}" = "true" ] || [ "${DEPLOY_TEST_ALLOW:-}" = "1" ]; then
    return 0
  fi
  die "DEPLOY_TEST_MODE 只允许在 CI 演练中使用（需要 GITHUB_ACTIONS=true 或 DEPLOY_TEST_ALLOW=1）"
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

# --- 镜像引用校验（R10：应用镜像与迁移镜像分别校验，禁止混用）---
parse_image_ref_common() { # $1=ref $2=允许的后缀(空或 -migrate) $3=用途
  local ref="$1" suffix="$2" kind="$3" hex
  [ -n "$ref" ] || die "${kind}镜像引用为空"
  case "$ref" in
    "$IMAGE_REPO"@sha256:*)
      hex="${ref##*@sha256:}"
      case "$hex" in *[!0-9a-f]*|"") die "${kind}镜像 digest 非法：$ref" ;; esac
      [ "${#hex}" -eq 64 ] || die "${kind}镜像 digest 长度必须为 64 位十六进制：$ref"
      # digest 引用无法携带标签后缀，改用 manifest 交叉校验来区分应用/迁移镜像
      printf 'digest'
      ;;
    "$IMAGE_REPO":*)
      local tag="${ref##*:}"
      [ "$suffix" = "-migrate" ] && { case "$tag" in *-migrate) : ;; *) die "${kind}镜像 must 以 -migrate 结尾：$ref" ;; esac; }
      [ "$suffix" = "" ] && { case "$tag" in *-migrate) die "应用镜像不允许使用迁移镜像标签：$ref" ;; esac; }
      hex="${tag%-migrate}"
      case "$hex" in *[!0-9a-f]*|"") die "${kind}镜像 tag 非法（禁止可变标签）：$ref" ;; esac
      [ "${#hex}" -eq 40 ] || die "${kind}镜像 tag 必须是 40 位 commit SHA（迁移镜像可带 -migrate）：$ref"
      printf 'tag'
      ;;
    *) die "${kind}镜像必须来自 $IMAGE_REPO，且形如 $IMAGE_REPO@sha256:<64hex> 或 $IMAGE_REPO:<40hex>${suffix}" ;;
  esac
}

parse_app_image_ref() { parse_image_ref_common "$1" "" "应用"; }
parse_migrate_image_ref() { parse_image_ref_common "$1" "-migrate" "迁移"; }

image_label() { # $1=ref $2=label
  docker image inspect --format "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null || true
}

image_repo_digest() { # $1=ref -> repo@digest
  docker image inspect --format '{{ index .RepoDigests 0 }}' "$1" 2>/dev/null || true
}

# 取镜像的不可变 digest：优先 registry repo digest；本地加载镜像退化为镜像 ID（CI 演练用）
resolve_image_digest() { # $1=ref
  local ref="$1" repo_digest image_id
  repo_digest="$(image_repo_digest "$ref")"
  if [ -n "$repo_digest" ]; then printf '%s' "${repo_digest##*@}"; return 0; fi
  image_id="$(docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null || true)"
  [ -n "$image_id" ] || die "无法读取镜像 digest：$ref"
  printf '%s' "$image_id"
}

# 拉取镜像并校验来源标签（org.opencontainers.image.source / revision）
pull_and_verify_source() { # $1=ref $2=kind -> stdout: commit sha
  local ref="$1" kind="${2:-应用}" source revision
  if [ "$DEPLOY_TEST_MODE" = "1" ]; then
    docker image inspect "$ref" >/dev/null 2>&1 || die "${kind}镜像未加载：$ref"
  else
    docker pull -q "$ref" >/dev/null || die "${kind}镜像拉取失败：$ref（检查 GHCR 凭据/权限）"
  fi

  source="$(image_label "$ref" org.opencontainers.image.source)"
  revision="$(image_label "$ref" org.opencontainers.image.revision)"
  if [ "$DEPLOY_TEST_MODE" = "1" ] && [ -z "$source" ] && [ -z "$revision" ]; then
    # 演练镜像由 CI 本地构建，可能没有 OCI 标签；由调用方通过 manifest 提供 commit
    printf ''
    return 0
  fi

  case "$source" in
    *"$REPO_SLUG"*) : ;;
    *) die "${kind}镜像来源标签不符：source=$source（期望包含 $REPO_SLUG）" ;;
  esac
  case "$revision" in *[!0-9a-f]*|"") die "${kind}镜像缺少合法 org.opencontainers.image.revision 标签" ;; esac
  [ "${#revision}" -eq 40 ] || die "${kind}镜像 revision 标签不是 40 位 commit SHA：$revision"
  printf '%s' "$revision"
}

# 校验该 commit 在 main 上存在成功的 pipeline 运行（R01 门禁的服务端落地）
verify_ci_success() { # $1=commit -> stdout: run html_url
  local commit="$1" json
  if [ "$DEPLOY_TEST_MODE" = "1" ]; then printf 'test-mode'; return 0; fi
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

# --- 发布清单（R10）：应用镜像 / 迁移镜像 / commit 三者必须互相对应 ---
verify_release_manifest() { # $1=manifest json path $2=app digest $3=migrate digest $4=commit
  local manifest="$1" app_digest="$2" migrate_digest="$3" commit="$4"
  [ -r "$manifest" ] || die "发布清单不可读：$manifest"
  MANIFEST_JSON="$(cat "$manifest")" python3 - "$app_digest" "$migrate_digest" "$commit" <<'PY'
import json, os, sys
app, migrate, commit = sys.argv[1:4]
data = json.loads(os.environ["MANIFEST_JSON"])
def norm(d): return d.split("@")[-1]
errors = []
if norm(str(data.get("appDigest", ""))) != norm(app):
    errors.append(f"清单应用镜像 digest 不一致：{data.get('appDigest')} != {app}")
if data.get("migrateDigest") and norm(str(data["migrateDigest"])) != norm(migrate):
    errors.append(f"清单迁移镜像 digest 不一致：{data['migrateDigest']} != {migrate}")
if str(data.get("commit", "")) != commit:
    errors.append(f"清单 commit 不一致：{data.get('commit')} != {commit}")
if errors:
    for e in errors: print(e, file=sys.stderr)
    sys.exit(4)
print("manifest-ok")
PY
}

wait_http_200() { # $1=url $2=timeout seconds $3=描述
  local url="$1" timeout="${2:-90}" desc="${3:-$1}" deadline
  deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if curl -fsS --max-time 5 "$url" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  die "${desc} 在 ${timeout}s 内未通过：$url"
}

# readyz 被 Caddy 屏蔽在公网入口，只能在容器内探测；要求 schema 也就绪
wait_readyz() { # $1=timeout
  local timeout="${1:-60}" deadline body
  deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    body="$(compose exec -T app wget -q -O- http://127.0.0.1:3000/api/readyz 2>/dev/null || true)"
    if printf '%s' "$body" | grep -q '"status":"ready"'; then return 0; fi
    sleep 2
  done
  die "容器内 /api/readyz 在 ${timeout}s 内未就绪（数据库不可用、凭据错误或业务表缺失）"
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

read_release() { if [ -r "$RELEASE_FILE" ]; then cat "$RELEASE_FILE"; else printf '{}'; fi; }

# 持久化镜像引用：写 state/images.env，保证 compose 后续/重启后仍用同一版本
persist_images() { # $1=app ref $2=app digest $3=migrate ref $4=migrate digest
  mkdir -p "$STATE_DIR"
  local tmp
  tmp="$(mktemp "$STATE_DIR/images.XXXXXX")"
  {
    printf 'APP_IMAGE=%s\n' "$1"
    printf 'APP_IMAGE_DIGEST=%s\n' "$2"
    printf 'MIGRATE_IMAGE=%s\n' "$3"
    printf 'MIGRATE_IMAGE_DIGEST=%s\n' "$4"
  } > "$tmp"
  mv "$tmp" "$IMAGES_ENV_FILE"
  chmod 600 "$IMAGES_ENV_FILE"
}

# 部署状态机（R14）：PENDING / MIGRATING / STARTING / VERIFYING / SUCCESS / FAILED
set_state() { # $1=status $2=stage $3=detail
  mkdir -p "$STATE_DIR"
  local status="$1" stage="$2" detail="${3:-}" tmp
  tmp="$(mktemp "$STATE_DIR/state.XXXXXX")"
  STATE_STATUS="$status" STATE_STAGE="$stage" STATE_DETAIL="$detail" \
  APP_REF="${APP_IMAGE:-}" APP_DIGEST="${APP_IMAGE_DIGEST:-}" \
  MIG_REF="${MIGRATE_IMAGE:-}" MIG_DIGEST="${MIGRATE_IMAGE_DIGEST:-}" \
  python3 > "$tmp" <<'PY'
import datetime, json, os
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
state = {
    "status": os.environ["STATE_STATUS"],
    "stage": os.environ["STATE_STAGE"],
    "detail": os.environ["STATE_DETAIL"],
    "app": {"ref": os.environ.get("APP_REF", ""), "digest": os.environ.get("APP_DIGEST", "")},
    "migrate": {"ref": os.environ.get("MIG_REF", ""), "digest": os.environ.get("MIG_DIGEST", "")},
    "updatedAt": now,
}
print(json.dumps(state, indent=2, ensure_ascii=False))
PY
  mv "$tmp" "$STATE_FILE"
  chmod 600 "$STATE_FILE"
  printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status" "$stage" "${detail//$'\n'/ }" >> "$HISTORY_FILE"
  chmod 600 "$HISTORY_FILE" 2>/dev/null || true
}

# 原子写入发布状态（保留 current 与 previous，均记录引用与 digest）
write_release() { # $1=app ref $2=app digest $3=commit $4=ci_url $5=migrate ref $6=migrate digest
  local image="$1" digest="$2" commit="$3" ci_url="$4" mig_ref="${5:-}" mig_digest="${6:-}" prev_json tmp
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR" 2>/dev/null || true
  prev_json="$(read_release)"
  tmp="$(mktemp "$STATE_DIR/release.XXXXXX")"
  PREV_JSON="$prev_json" python3 - "$image" "$digest" "$commit" "$ci_url" "$mig_ref" "$mig_digest" > "$tmp" <<'PY'
import datetime, json, os, sys
image, digest, commit, ci_url, mig_ref, mig_digest = sys.argv[1:7]
prev = json.loads(os.environ.get("PREV_JSON") or "{}")
current_old = prev.get("current")
state = {
    "current": {
        "image": image,
        "digest": digest,
        "commit": commit,
        "ciRunUrl": ci_url,
        "migrateImage": mig_ref,
        "migrateDigest": mig_digest,
        "deployedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    },
    "previous": current_old if current_old else prev.get("previous"),
}
print(json.dumps(state, indent=2, ensure_ascii=False))
PY
  mv "$tmp" "$RELEASE_FILE"
  chmod 600 "$RELEASE_FILE"
  printf '%s %s %s %s %s %s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$image" "$digest" "$commit" "$mig_ref" "$mig_digest" >> "$HISTORY_FILE"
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

# 迁移执行统一入口（R14）：直接调用镜像内 Node/Prisma CLI，不依赖运行时下载 pnpm
# 注意：MIGRATE_IMAGE 必须已在事务开始时 export，此处不再做临时设置（R12）
run_migrator() { # $1=prisma 参数（如 "migrate deploy" / "migrate status"）
  local -a words=()
  [ -n "${MIGRATE_IMAGE:-}" ] || die "迁移镜像未设置（MIGRATE_IMAGE）"
  read -r -a words <<< "${1:-migrate deploy}"
  compose --profile tools run --rm --no-deps migrator \
    node node_modules/prisma/build/index.js "${words[@]}"
}

# 等待 compose 服务健康（用于迁移前确认 postgres 可用）
wait_service_healthy() { # $1=service $2=timeout
  local svc="$1" timeout="${2:-120}" deadline cid status
  deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    cid="$(compose ps -q "$svc" 2>/dev/null || true)"
    if [ -n "$cid" ]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
      [ "$status" = "healthy" ] && return 0
      [ "$status" = "running" ] && return 0
    fi
    sleep 2
  done
  die "服务 $svc 在 ${timeout}s 内未就绪"
}
