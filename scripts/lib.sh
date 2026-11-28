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
MANIFEST_DIR="${MANIFEST_DIR:-$STATE_DIR/manifests}"
CURRENT_MANIFEST_FILE="${CURRENT_MANIFEST_FILE:-$STATE_DIR/release-manifest.json}"
LEGACY_MANIFEST_FILE="${LEGACY_MANIFEST_FILE:-release-manifest.json}"
# CI 演练模式：允许使用本地已加载镜像并跳过远端门禁（仅 GITHUB_ACTIONS 或显式 --test-mode 可用）
DEPLOY_TEST_MODE="${DEPLOY_TEST_MODE:-0}"

log() { printf '[deploy] %s\n' "$*"; }
warn() { printf '[deploy] 警告: %s\n' "$*" >&2; }
die() { printf '[deploy] 错误: %s\n' "$*" >&2; exit 1; }

# compose 的镜像来源优先级：当前进程环境变量 > state/images.env > .env
# 部署事务内 APP_IMAGE/MIGRATE_IMAGE 由调用方 export，绝不提前写入 images.env；
# 只有验收通过后 images.env 才被更新（R19 状态与正式版本分离）。
compose() {
  local args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
  if [ -z "${APP_IMAGE:-}" ] || [ -z "${MIGRATE_IMAGE:-}" ]; then
    [ -f "$IMAGES_ENV_FILE" ] && args+=(--env-file "$IMAGES_ENV_FILE")
  fi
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
  local owner mode uid
  mkdir -p "$(dirname "$DEPLOY_LOCK")"
  if [ -e "$DEPLOY_LOCK" ] || [ -L "$DEPLOY_LOCK" ]; then
    [ -f "$DEPLOY_LOCK" ] && [ ! -L "$DEPLOY_LOCK" ] || die "部署锁不是普通文件或为符号链接：$DEPLOY_LOCK（不自动删除，请人工确认）"
    owner="$(stat -c '%u' "$DEPLOY_LOCK")"
    mode="$(stat -c '%a' "$DEPLOY_LOCK")"
    uid="$(id -u)"
    if [ "$owner" != "$uid" ]; then
      die "部署锁所有者(uid=$owner)与当前运行用户(uid=$uid)不一致：$DEPLOY_LOCK；先确认没有活动部署进程，再人工修正所有者/权限，禁止盲目删除"
    fi
    # 允许 600/660；其他模式视为历史漂移，由所有者收紧为 600。
    if [ "$mode" != "600" ] && [ "$mode" != "660" ]; then
      chmod 600 "$DEPLOY_LOCK" || die "无法收紧部署锁权限：$DEPLOY_LOCK"
    fi
  fi
  umask 077
  # >> 不截断其他进程可能仍在使用的锁文件；拿到 flock 后才写入状态。
  exec 9>>"$DEPLOY_LOCK" || die "无法打开部署锁 $DEPLOY_LOCK"
  flock -n 9 || die "已有部署/回滚正在执行（部署锁被占用）"
  owner="$(stat -c '%u' "$DEPLOY_LOCK")"
  [ "$owner" = "$(id -u)" ] || die "部署锁在打开后被其他用户替换/持有：$DEPLOY_LOCK"
  chmod 600 "$DEPLOY_LOCK" 2>/dev/null || die "无法设置部署锁权限 600：$DEPLOY_LOCK"
  log "部署锁已获取：$DEPLOY_LOCK（owner=$(id -un), mode=600）"
}

gh_token() {
  if [ -n "${GH_TOKEN:-}" ]; then printf '%s' "$GH_TOKEN"; return 0; fi
  local f="${GH_TOKEN_FILE:-$HOME/.config/synapseai/gh-token}"
  if [ -r "$f" ]; then tr -d '\r\n' < "$f"; return 0; fi
  # 大阪生产把只读 CI token 放在 /opt/synapseai/github.env（变量名 GITHUB_TOKEN）；
  # 只抽取该变量，不 source 整个文件，避免意外执行其他内容。
  local env_file="${GH_TOKEN_ENV_FILE:-github.env}"
  if [ -r "$env_file" ]; then
    local token
    token="$(sed -n 's/^GITHUB_TOKEN=//p' "$env_file" | head -n1 | tr -d '\r\n')"
    if [ -n "$token" ]; then printf '%s' "$token"; return 0; fi
  fi
  die "缺少 GitHub token：设置 GH_TOKEN、写入 $f，或提供只读 token 文件 $env_file"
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

# --- 发布清单（R10/R20 + P1-11）：commit / CI run / 两个 digest 必须来自同一份清单 ---
# 输出 manifest 中的 ciRunUrl（生产必须非空），供 release.json 原样记录。
verify_release_manifest() { # $1=manifest path $2=app digest $3=migrate digest $4=commit
  local manifest="$1" app_digest="$2" migrate_digest="$3" commit="$4"
  [ -r "$manifest" ] || die "发布清单不可读：$manifest"
  MANIFEST_JSON="$(cat "$manifest")" MANIFEST_TEST_MODE="$DEPLOY_TEST_MODE" \
    python3 - "$app_digest" "$migrate_digest" "$commit" "$REPO_SLUG" <<'PY'
import json, os, re, sys
app, migrate, commit, repo = sys.argv[1:5]
data = json.loads(os.environ["MANIFEST_JSON"])
test_mode = os.environ.get("MANIFEST_TEST_MODE") == "1"
if not isinstance(data, dict):
    print("发布清单根节点必须是对象", file=sys.stderr)
    sys.exit(4)

SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
RUN_URL = re.compile(rf"^https://github\.com/{re.escape(repo)}/actions/runs/[0-9]+$")

def norm(value):
    text = "" if value is None else str(value)
    return text.split("@")[-1]

errors = []
required = ["appDigest", "migrateDigest", "commit"]
if not test_mode:
    required.append("ciRunUrl")
for field in required:
    if field not in data or data[field] in (None, ""):
        errors.append(f"发布清单缺少 {field}（必须同时包含 appDigest / migrateDigest / commit / ciRunUrl）")
if not errors:
    if not SHA256.match(str(data["appDigest"])):
        errors.append(f"appDigest 不是完整 sha256 digest：{data['appDigest']}")
    if not SHA256.match(str(data["migrateDigest"])):
        errors.append(f"migrateDigest 不是完整 sha256 digest：{data['migrateDigest']}")
    if not re.match(r"^[0-9a-f]{40}$", str(data["commit"])):
        errors.append(f"commit 不是 40 位 commit SHA：{data['commit']}")
    if norm(data["appDigest"]) != norm(app):
        errors.append(f"清单应用镜像 digest 不一致：{data['appDigest']} != {app}")
    if norm(data["migrateDigest"]) != norm(migrate):
        errors.append(f"清单迁移镜像 digest 不一致：{data['migrateDigest']} != {migrate}")
    if str(data["commit"]) != commit:
        errors.append(f"清单 commit 不一致：{data['commit']} != {commit}")
    ci = str(data.get("ciRunUrl") or "")
    if ci and not RUN_URL.match(ci):
        errors.append(f"ciRunUrl 不是本仓库的 run 地址：{ci}")

if errors:
    for e in errors: print(e, file=sys.stderr)
    sys.exit(4)
print(str(data.get("ciRunUrl") or ""))
PY
}

# 清单必须确实来自它声称的 CI run：查询 run 元数据，并下载该 run 的 manifest artifact
# 与本文件做语义比对。生产严格校验；--test-mode 演练跳过网络与 artifact。
verify_manifest_ci_run() { # $1=manifest path $2=commit $3=ci url
  local manifest="$1" commit="$2" ci_url="$3" run_id run_json artifacts_json archive_url tmpdir
  if [ "$DEPLOY_TEST_MODE" = "1" ]; then return 0; fi
  [ -n "$ci_url" ] || die "生产部署清单缺少 ciRunUrl"
  run_id="${ci_url##*/}"
  case "$ci_url" in
    "https://github.com/$REPO_SLUG/actions/runs/"*) : ;;
    *) die "ciRunUrl 不属于 $REPO_SLUG：$ci_url" ;;
  esac
  case "$run_id" in *[!0-9]*|"") die "ciRunUrl 中 run id 非法：$ci_url" ;; esac

  run_json="$(gh_get "/repos/$REPO_SLUG/actions/runs/$run_id")" || die "无法读取发布 CI run：$ci_url"
  RUN_JSON="$run_json" python3 - "$commit" "$run_id" <<'PY'
import json, os, sys
commit, run_id = sys.argv[1:3]
r = json.loads(os.environ["RUN_JSON"])
errors = []
if str(r.get("id")) != run_id: errors.append(f"run id 不一致：{r.get('id')} != {run_id}")
if r.get("name") != "pipeline": errors.append(f"不是 pipeline workflow：{r.get('name')}")
if r.get("head_sha") != commit: errors.append(f"CI run commit 不一致：{r.get('head_sha')} != {commit}")
if r.get("head_branch") != "main": errors.append(f"CI run 不是 main：{r.get('head_branch')}")
if r.get("event") not in {"push", "workflow_dispatch"}: errors.append(f"CI run 事件不受支持：{r.get('event')}")
if r.get("status") != "completed" or r.get("conclusion") != "success":
    errors.append(f"CI run 未成功：status={r.get('status')} conclusion={r.get('conclusion')}")
if errors:
    for e in errors: print(e, file=sys.stderr)
    sys.exit(5)
print("ci-run-ok")
PY

  artifacts_json="$(gh_get "/repos/$REPO_SLUG/actions/runs/$run_id/artifacts?per_page=100")" \
    || die "无法读取发布 CI run 的 artifacts"
  archive_url="$(ARTIFACTS_JSON="$artifacts_json" python3 - "$commit" <<'PY'
import json, os, sys
commit = sys.argv[1]
data = json.loads(os.environ["ARTIFACTS_JSON"])
for a in data.get("artifacts", []):
    if a.get("name") == f"release-manifest-{commit}" and not a.get("expired"):
        print(a.get("archive_download_url") or "")
        sys.exit(0)
print("未找到本 run 的 release-manifest artifact", file=sys.stderr)
sys.exit(6)
PY
)" || die "发布 CI run 中没有有效的 release-manifest artifact"
  [ -n "$archive_url" ] || die "release-manifest artifact 下载地址为空"

  tmpdir="$(mktemp -d)"
  curl -fsSL --max-time 60 \
    -H "Authorization: Bearer $(gh_token)" \
    -H "Accept: application/vnd.github+json" \
    -o "$tmpdir/manifest.zip" "$archive_url" \
    || { rm -rf "$tmpdir"; die "下载 release-manifest artifact 失败"; }
  MANIFEST_PATH="$manifest" ZIP_PATH="$tmpdir/manifest.zip" python3 - <<'PY'
import json, os, sys, zipfile
local = json.load(open(os.environ["MANIFEST_PATH"], encoding="utf-8"))
with zipfile.ZipFile(os.environ["ZIP_PATH"]) as z:
    names = [n for n in z.namelist() if n.endswith("release-manifest.json")]
    if len(names) != 1:
        print(f"artifact 中 release-manifest.json 数量异常：{names}", file=sys.stderr)
        sys.exit(7)
    artifact = json.loads(z.read(names[0]))
if artifact != local:
    print("本地发布清单与 CI run artifact 不一致；禁止以其他 run 的清单替代", file=sys.stderr)
    sys.exit(7)
print("manifest-artifact-ok")
PY
  rm -rf "$tmpdir"
}

# 成功部署后原子更新：每次部署的清单、当前固定名清单、兼容旧固定名。
publish_release_manifest() { # $1=manifest path $2=commit
  local manifest="$1" commit="$2" normalized base current legacy
  [ -r "$manifest" ] || die "无法保存发布清单：$manifest 不存在"
  mkdir -p "$MANIFEST_DIR"
  chmod 700 "$MANIFEST_DIR" 2>/dev/null || true
  normalized="$(mktemp "$MANIFEST_DIR/.manifest.XXXXXX")"
  MANIFEST_JSON="$(cat "$manifest")" python3 > "$normalized" <<'PY'
import json, os
print(json.dumps(json.loads(os.environ["MANIFEST_JSON"]), indent=2, ensure_ascii=False, sort_keys=True))
PY
  chmod 600 "$normalized"
  base="$MANIFEST_DIR/release-manifest-$commit.json"
  mv "$normalized" "$base"
  current="$CURRENT_MANIFEST_FILE"
  mkdir -p "$(dirname "$current")"
  cp "$base" "$current.XXXXXX"
  chmod 600 "$current.XXXXXX"
  mv "$current.XXXXXX" "$current"
  # 兼容既有服务器约定：根目录固定名过去指向旧版本，成功后一并原子刷新。
  legacy="$LEGACY_MANIFEST_FILE"
  if [ "$DEPLOY_ENV" = "production" ] || [ -e "$legacy" ]; then
    mkdir -p "$(dirname "$legacy")"
    cp "$base" "$legacy.XXXXXX"
    chmod 600 "$legacy.XXXXXX"
    mv "$legacy.XXXXXX" "$legacy"
  fi
  printf '%s' "$base"
}

# 生产（非演练）必须使用完整 digest 引用；标签只允许在 CI 演练里出现
require_production_digest_refs() { # $1=app ref $2=migrate ref
  [ "$DEPLOY_ENV" = "production" ] || return 0
  [ "$DEPLOY_TEST_MODE" != "1" ] || return 0
  case "$1" in
    *@sha256:*) : ;;
    *) die "生产部署必须使用应用镜像完整 digest 引用（当前：$1）" ;;
  esac
  case "$2" in
    *@sha256:*) : ;;
    *) die "生产部署必须使用迁移镜像完整 digest 引用（当前：$2）" ;;
  esac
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

# 部署状态机（R14/R19）：PENDING / MIGRATING / STARTING / VERIFYING / SUCCESS / FAILED
# 记录三类版本信息，便于失败后人工判断：
#   target  —— 本次要部署的镜像（ref + digest）与 commit
#   running —— 失败瞬间实际在运行的 app 容器镜像（不是目标镜像）
#   migration —— 数据库迁移状态（applied / pending / unknown / error）
set_state() { # $1=status $2=stage $3=detail
  mkdir -p "$STATE_DIR"
  local status="$1" stage="$2" detail="${3:-}" tmp
  local running_id="" running_ref=""
  running_id="$(running_app_image_id || true)"
  if [ -n "$running_id" ]; then
    running_ref="$(docker image inspect --format '{{ index .RepoTags 0 }}' "$running_id" 2>/dev/null || true)"
  fi
  tmp="$(mktemp "$STATE_DIR/state.XXXXXX")"
  STATE_STATUS="$status" STATE_STAGE="$stage" STATE_DETAIL="$detail" \
  APP_REF="${APP_IMAGE:-}" APP_DIGEST="${APP_IMAGE_DIGEST:-}" \
  MIG_REF="${MIGRATE_IMAGE:-}" MIG_DIGEST="${MIGRATE_IMAGE_DIGEST:-}" \
  DEPLOY_COMMIT_ENV="${DEPLOY_COMMIT:-}" \
  RUNNING_ID="$running_id" RUNNING_REF="${RUNNING_REF_OVERRIDE:-$running_ref}" \
  MIGRATION_STATE="${MIGRATION_STATE:-unknown}" \
  python3 > "$tmp" <<'PY'
import datetime, json, os
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
target = {
    "app": {"ref": os.environ.get("APP_REF", ""), "digest": os.environ.get("APP_DIGEST", "")},
    "migrate": {"ref": os.environ.get("MIG_REF", ""), "digest": os.environ.get("MIG_DIGEST", "")},
    "commit": os.environ.get("DEPLOY_COMMIT_ENV", ""),
}
running = {
    "app": {"ref": os.environ.get("RUNNING_REF", ""), "imageId": os.environ.get("RUNNING_ID", "")},
    "appIsTarget": bool(os.environ.get("RUNNING_ID")) and os.environ.get("RUNNING_ID") == os.environ.get("APP_DIGEST", ""),
}
state = {
    "status": os.environ["STATE_STATUS"],
    "stage": os.environ["STATE_STAGE"],
    "detail": os.environ["STATE_DETAIL"],
    "target": target,
    "running": running,
    "migration": {"status": os.environ.get("MIGRATION_STATE", "unknown")},
    # 兼容旧字段（历史脚本/演练断言使用）
    "app": target["app"],
    "migrate": target["migrate"],
    "updatedAt": now,
}
print(json.dumps(state, indent=2, ensure_ascii=False))
PY
  mv "$tmp" "$STATE_FILE"
  chmod 600 "$STATE_FILE"
  printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status" "$stage" "${detail//$'\n'/ }" >> "$HISTORY_FILE"
  chmod 600 "$HISTORY_FILE" 2>/dev/null || true
}

# 当前实际运行的 app 容器镜像 ID（没有容器时输出空）
running_app_image_id() {
  local cid
  cid="$(compose ps -q app 2>/dev/null | head -n1 || true)"
  [ -n "$cid" ] || return 0
  docker inspect --format '{{.Image}}' "$cid" 2>/dev/null || true
}

# 数据库迁移状态摘要：用当前事务里的迁移镜像跑 `prisma migrate status`（超时保护）
# 输出 applied / pending / error / unknown（不打印连接串）
migration_state_summary() { # $1=timeout seconds
  local timeout="${1:-20}" log rc
  [ -n "${MIGRATE_IMAGE:-}" ] || { printf 'unknown'; return 0; }
  log="$(mktemp)"
  set +e
  if command -v timeout >/dev/null 2>&1; then
    timeout "$timeout" bash -c 'set -e; . scripts/lib.sh; run_migrator "migrate status"' >"$log" 2>&1
  else
    run_migrator "migrate status" >"$log" 2>&1
  fi
  rc=$?
  set -e
  local result="unknown"
  if [ "$rc" -eq 0 ]; then
    result="applied"
  elif grep -qi "pending" "$log"; then
    result="pending"
  else
    result="error"
  fi
  rm -f "$log"
  printf '%s' "$result"
}

# 生产启动/恢复前的 schema 兼容性门禁（R19）：
# 数据库可能已被新版本迁移过，此时不能仅凭旧 images.env 起旧应用。
assert_schema_compatible_with_refs() { # $1=app ref $2=migrate ref $3=超时
  local app_ref="$1" mig_ref="$2" timeout="${3:-30}"
  APP_IMAGE="$app_ref" MIGRATE_IMAGE="$mig_ref" export APP_IMAGE MIGRATE_IMAGE
  log "校验 schema 与目标应用的兼容性（migrate status）"
  local log rc
  log="$(mktemp)"
  set +e
  run_migrator "migrate status" >"$log" 2>&1
  rc=$?
  set -e
  if [ "$rc" -ne 0 ]; then
    warn "schema 与目标应用不兼容（数据库已应用更新的迁移），拒绝启动旧应用。摘要："
    sed -e 's#postgres\(ql\)\?://[^ ]*#<redacted-database-url>#g' "$log" >&2 || true
    rm -f "$log"
    die "数据库 schema 已领先于目标应用镜像；请前向修复或按回滚方案人工处理，禁止仅凭 images.env 启动旧应用"
  fi
  rm -f "$log"
  log "schema 兼容性检查通过"
}

# 迁移历史一致性：数据库不能已应用「本地 migrations 目录里不存在」的更新迁移
# （否则说明数据库比目标版本新，继续 migrate deploy 会留下不可回退的结构差异）
assert_migration_history_not_ahead() {
  local log rc
  log="$(mktemp)"
  set +e
  run_migrator "migrate status" >"$log" 2>&1
  rc=$?
  set -e
  if grep -qE "but (are|is) missing from the local migrations directory|applied to the database, but missing" "$log"; then
    sed -e 's#postgres\(ql\)\?://[^ ]*#<redacted-database-url>#g' "$log" >&2 || true
    rm -f "$log"
    die "数据库已应用比目标版本更新的迁移，拒绝继续部署（请改用前向修复或人工评审方案）"
  fi
  rm -f "$log"
  # migrate status 在有未应用迁移时返回 1 属正常（首次部署），其余错误码说明连接/权限有问题
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
    die "无法读取迁移状态（exit=$rc），拒绝在状态未知时执行迁移"
  fi
}

# 读取 images.env 中的键值（文件不存在输出空）
images_env_value() { # $1=key
  [ -r "$IMAGES_ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$IMAGES_ENV_FILE" | head -n1
}

# 原子写入发布状态（保留 current 与 previous，均记录引用与 digest）
write_release() { # $1=app ref $2=app digest $3=commit $4=ci_url $5=migrate ref $6=migrate digest [$7=manifest path $8=manifest sha256 $9=operation $10=previous JSON override]
  local image="$1" digest="$2" commit="$3" ci_url="$4" mig_ref="${5:-}" mig_digest="${6:-}" manifest_path="${7:-}" manifest_sha="${8:-}" operation="${9:-deploy}" prev_override="${10:-}" prev_json tmp
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR" 2>/dev/null || true
  prev_json="$(read_release)"
  tmp="$(mktemp "$STATE_DIR/release.XXXXXX")"
  PREV_JSON="$prev_json" PREV_OVERRIDE="$prev_override" MANIFEST_DIR="$MANIFEST_DIR" STATE_DIR="$STATE_DIR" python3 - "$image" "$digest" "$commit" "$ci_url" "$mig_ref" "$mig_digest" "$manifest_path" "$manifest_sha" "$operation" > "$tmp" <<'PY'
import datetime, hashlib, json, os, sys
image, digest, commit, ci_url, mig_ref, mig_digest, manifest_path, manifest_sha, operation = sys.argv[1:10]
prev = json.loads(os.environ.get("PREV_JSON") or "{}")
override = os.environ.get("PREV_OVERRIDE") or ""
if override:
    prev = json.loads(override)
    if not isinstance(prev, dict):
        raise SystemExit("previous override 必须是对象")
current_old = prev.get("current")
current = {
    "image": image,
    "digest": digest,
    "commit": commit,
    "ciRunUrl": ci_url,
    "migrateImage": mig_ref,
    "migrateDigest": mig_digest,
    "operation": operation,
    "deployedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
if manifest_path:
    current["manifestPath"] = os.path.abspath(manifest_path)
    current["manifestSha256"] = manifest_sha

previous = current_old if current_old else prev.get("previous")
if isinstance(previous, dict) and previous and not previous.get("manifestPath"):
    # 兼容本批次之前已有的上一版本：尝试从固定命名清单补齐审计链。
    old_commit = str(previous.get("commit") or "")
    candidates = []
    if old_commit:
        candidates.extend([
            os.path.join(os.environ.get("MANIFEST_DIR", "state/manifests"), f"release-manifest-{old_commit}.json"),
            os.path.join(os.environ.get("STATE_DIR", "state"), f"release-manifest-{old_commit}.json"),
            f"release-manifest-{old_commit}.json",
            f"release-manifest-{old_commit[:7]}.json",
        ])
    for candidate in candidates:
        if os.path.isfile(candidate):
            previous["manifestPath"] = os.path.abspath(candidate)
            with open(candidate, "rb") as fh:
                previous["manifestSha256"] = hashlib.sha256(fh.read()).hexdigest()
            break

state = {"current": current, "previous": previous}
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

# --- R01 发布状态事务：单文件原子 rename 不等于整体事务原子 ---
# 先写 state-commit.json 意图（含全部目标文件内容），再逐个写正式文件；任一步中断后，
# recover.sh / 下一次部署可依据该意图幂等重放。成功后删除意图。
STATE_TXN_FILE="${STATE_TXN_FILE:-$STATE_DIR/state-commit.json}"

begin_release_transaction() { # $1=operation $2=app ref $3=app digest $4=migrate ref $5=migrate digest $6=commit $7=ci url $8=manifest source $9=status $10=stage $11=detail
  local operation="$1" app_ref="$2" app_digest="$3" mig_ref="$4" mig_digest="$5" commit="$6" ci_url="$7" manifest_source="${8:-}" status="$9" stage="${10:-completed}" detail="${11:-}"
  local previous_json tmp
  previous_json="$(read_release)"
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR" 2>/dev/null || true
  tmp="$(mktemp "$STATE_DIR/.txn.XXXXXX")"
  TXN_OPERATION="$operation" TXN_APP_REF="$app_ref" TXN_APP_DIGEST="$app_digest" \
  TXN_MIG_REF="$mig_ref" TXN_MIG_DIGEST="$mig_digest" TXN_COMMIT="$commit" TXN_CI_URL="$ci_url" \
  TXN_MANIFEST_SOURCE="$manifest_source" TXN_STATUS="$status" TXN_STAGE="$stage" TXN_DETAIL="$detail" \
  TXN_PREVIOUS_JSON="$previous_json" TXN_MANIFEST_DIR="$MANIFEST_DIR" \
  TXN_CURRENT_MANIFEST="$CURRENT_MANIFEST_FILE" TXN_LEGACY_MANIFEST="$LEGACY_MANIFEST_FILE" \
  TXN_IMAGES_ENV="$IMAGES_ENV_FILE" TXN_RELEASE_FILE="$RELEASE_FILE" TXN_DEPLOY_ENV="$DEPLOY_ENV" \
  python3 > "$tmp" <<'PY'
import datetime, hashlib, json, os, sys

def env(name, default=""):
    return os.environ.get(name, default)

operation = env("TXN_OPERATION")
app_ref = env("TXN_APP_REF")
app_digest = env("TXN_APP_DIGEST")
mig_ref = env("TXN_MIG_REF")
mig_digest = env("TXN_MIG_DIGEST")
commit = env("TXN_COMMIT")
ci_url = env("TXN_CI_URL")
manifest_source = env("TXN_MANIFEST_SOURCE")
status = env("TXN_STATUS")
stage = env("TXN_STAGE")
detail = env("TXN_DETAIL")
previous = json.loads(env("TXN_PREVIOUS_JSON") or "{}")
if not isinstance(previous, dict):
    raise SystemExit("release.json 根节点必须是对象")
current_old = previous.get("current")
prior = current_old if current_old else previous.get("previous")

manifest_text = ""
manifest_obj = None
manifest_path = ""
manifest_sha = ""
if manifest_source:
    with open(manifest_source, "r", encoding="utf-8") as fh:
        manifest_obj = json.load(fh)
    manifest_text = json.dumps(manifest_obj, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    manifest_path = os.path.abspath(os.path.join(env("TXN_MANIFEST_DIR"), f"release-manifest-{commit}.json"))
    manifest_sha = hashlib.sha256(manifest_text.encode()).hexdigest()

now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
current = {
    "image": app_ref,
    "digest": app_digest,
    "commit": commit,
    "ciRunUrl": ci_url,
    "migrateImage": mig_ref,
    "migrateDigest": mig_digest,
    "operation": operation,
    "deployedAt": now,
}
if manifest_path:
    current["manifestPath"] = manifest_path
    current["manifestSha256"] = manifest_sha
release = {"current": current, "previous": prior if isinstance(prior, dict) and prior else None}
txn = {
    "version": 1,
    "createdAt": now,
    "operation": operation,
    "target": {
        "app": {"ref": app_ref, "digest": app_digest},
        "migrate": {"ref": mig_ref, "digest": mig_digest},
        "commit": commit,
        "ciRunUrl": ci_url,
    },
    "manifest": {
        "source": os.path.abspath(manifest_source) if manifest_source else "",
        "path": manifest_path,
        "sha256": manifest_sha,
        "text": manifest_text,
        "writeLegacy": env("TXN_DEPLOY_ENV") == "production" or os.path.isfile(os.path.join(os.getcwd(), env("TXN_LEGACY_MANIFEST"))),
    } if manifest_path else None,
    "currentManifestFile": os.path.abspath(env("TXN_CURRENT_MANIFEST")),
    "legacyManifestFile": os.path.abspath(env("TXN_LEGACY_MANIFEST")),
    "imagesEnv": {
        "APP_IMAGE": app_ref,
        "APP_IMAGE_DIGEST": app_digest,
        "MIGRATE_IMAGE": mig_ref,
        "MIGRATE_IMAGE_DIGEST": mig_digest,
    },
    "release": release,
    "state": {"status": status, "stage": stage, "detail": detail, "migration": "applied"},
}
print(json.dumps(txn, indent=2, ensure_ascii=False))
PY
  chmod 600 "$tmp"
  mv "$tmp" "$STATE_TXN_FILE"
  printf '%s' "$STATE_TXN_FILE"
}

apply_release_transaction() { # $1=txn path [--prepare-only|--complete]
  local txn="$1" mode="${2:-complete}" tmp
  mode="${mode#--}"
  [ -r "$txn" ] || die "状态事务不可读：$txn"
  TXN_PATH="$txn" python3 - <<'PY'
import json, os
p = os.environ["TXN_PATH"]
data = json.load(open(p, encoding="utf-8"))
if data.get("version") != 1:
    raise SystemExit("状态事务版本不受支持")
target = data["target"]
for key in ("app", "migrate"):
    if not target[key].get("ref") or not target[key].get("digest"):
        raise SystemExit(f"状态事务缺少 target.{key}")
if len(target.get("commit", "")) != 40:
    raise SystemExit("状态事务 commit 非法")
rel = data["release"]["current"]
if rel["digest"] != target["app"]["digest"] or rel["migrateDigest"] != target["migrate"]["digest"]:
    raise SystemExit("状态事务 release 与 target digest 不一致")
imgs = data["imagesEnv"]
if imgs["APP_IMAGE_DIGEST"] != target["app"]["digest"] or imgs["MIGRATE_IMAGE_DIGEST"] != target["migrate"]["digest"]:
    raise SystemExit("状态事务 imagesEnv 与 target digest 不一致")
manifest = data.get("manifest")
if manifest:
    sha = __import__("hashlib").sha256(manifest["text"].encode()).hexdigest()
    if sha != manifest["sha256"]:
        raise SystemExit("状态事务 manifest 内容哈希不一致")
    if rel.get("manifestSha256") != manifest["sha256"]:
        raise SystemExit("状态事务 release.manifestSha256 不一致")
PY

  # 正式文件逐个原子写入；整体不是内核级事务，但意图文件会在全部完成前保留。
  TXN_PATH="$txn" TXN_IMAGES_ENV="$IMAGES_ENV_FILE" TXN_RELEASE_FILE="$RELEASE_FILE" python3 - <<'PY'
import json, os
data = json.load(open(os.environ["TXN_PATH"], encoding="utf-8"))
manifest = data.get("manifest")
if manifest:
    path = manifest["path"]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = manifest["text"]
    for dest in (path, data["currentManifestFile"]):
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        tmp = dest + ".txn"
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, dest)
    if manifest.get("writeLegacy"):
        dest = data["legacyManifestFile"]
        os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
        tmp = dest + ".txn"
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, dest)
imgs = data["imagesEnv"]
# images env 路径由 bash 环境传入，避免事务里保存绝对路径导致迁移演练不可移植
imgs_path = os.environ["TXN_IMAGES_ENV"]
os.makedirs(os.path.dirname(imgs_path), exist_ok=True)
tmp = imgs_path + ".txn"
with open(tmp, "w", encoding="utf-8") as fh:
    for key in ("APP_IMAGE", "APP_IMAGE_DIGEST", "MIGRATE_IMAGE", "MIGRATE_IMAGE_DIGEST"):
        fh.write(f"{key}={imgs[key]}\n")
os.chmod(tmp, 0o600)
os.replace(tmp, imgs_path)
rel_path = os.environ["TXN_RELEASE_FILE"]
os.makedirs(os.path.dirname(rel_path), exist_ok=True)
tmp = rel_path + ".txn"
with open(tmp, "w", encoding="utf-8") as fh:
    json.dump(data["release"], fh, indent=2, ensure_ascii=False)
    fh.write("\n")
os.chmod(tmp, 0o600)
os.replace(tmp, rel_path)
PY

  [ "$mode" = "prepare-only" ] && return 0

  # 状态文件最后写；写之前确认运行镜像确为目标，避免把失败启动记成 SUCCESS。
  eval "$(TXN_PATH="$txn" python3 - <<'PY'
import json, os, shlex
d = json.load(open(os.environ["TXN_PATH"], encoding="utf-8"))
t = d["target"]
for name, value in {
    "APP_IMAGE": t["app"]["ref"],
    "APP_IMAGE_DIGEST": t["app"]["digest"],
    "MIGRATE_IMAGE": t["migrate"]["ref"],
    "MIGRATE_IMAGE_DIGEST": t["migrate"]["digest"],
    "DEPLOY_COMMIT": t["commit"],
    "TXN_OPERATION": d["operation"],
    "TXN_STATUS": d["state"]["status"],
    "TXN_STAGE": d["state"]["stage"],
    "TXN_DETAIL": d["state"]["detail"],
}.items():
    print(f"{name}={shlex.quote(str(value))}")
PY
)"
  export APP_IMAGE APP_IMAGE_DIGEST MIGRATE_IMAGE MIGRATE_IMAGE_DIGEST DEPLOY_COMMIT
  MIGRATION_STATE="applied"
  if [ "$TXN_STATUS" = "SUCCESS" ]; then
    local running_id
    running_id="$(running_app_image_id || true)"
    [ -n "$running_id" ] && [ "$running_id" = "$APP_IMAGE_DIGEST" ] \
      || die "状态提交目标与运行镜像不一致（running=${running_id:-none}, target=$APP_IMAGE_DIGEST）；请先运行 ./scripts/recover.sh"
  fi
  set_state "$TXN_STATUS" "$TXN_STAGE" "$TXN_DETAIL"
  verify_state_consistency || die "发布状态文件一致性校验失败"
  rm -f "$txn"
  log "发布状态事务已提交：$TXN_OPERATION $DEPLOY_COMMIT"
}

complete_release_transaction() { # $1=txn path
  apply_release_transaction "$1" --complete
}

recover_pending_release_transaction() { # [prepare|complete]
  local mode="${1:-prepare}"
  [ -f "$STATE_TXN_FILE" ] || return 0
  log "检测到未完成发布状态事务：$STATE_TXN_FILE（mode=$mode）"
  if [ "$mode" = "complete" ]; then
    apply_release_transaction "$STATE_TXN_FILE" --complete
  else
    apply_release_transaction "$STATE_TXN_FILE" --prepare-only
  fi
}

# 部署/回滚入口的前置门禁：正式状态写入中断时，不允许在没有完成旧事务的情况下开始新操作。
# dry-run 一律拒绝；非 dry-run 仅在运行镜像已确为目标时自动补完，否则交给 recover.sh。
guard_pending_release_transaction() { # $1=dry-run|repair
  [ -f "$STATE_TXN_FILE" ] || return 0
  if [ "${1:-repair}" = "dry-run" ]; then
    die "存在未完成发布状态事务（$STATE_TXN_FILE）：dry-run 不修改状态，请先运行 ./scripts/recover.sh"
  fi
  log "发现未完成发布状态事务，先尝试幂等补完；运行镜像不匹配时请运行 ./scripts/recover.sh"
  recover_pending_release_transaction complete \
    || die "未完成发布状态事务无法自动补完，请先运行 ./scripts/recover.sh"
}

verify_state_consistency() {
  RELEASE_JSON="$(read_release)" IMAGES_ENV_FILE="$IMAGES_ENV_FILE" STATE_FILE="$STATE_FILE" \
    python3 - <<'PY'
import hashlib, json, os, sys
release = json.loads(os.environ["RELEASE_JSON"] or "{}")
cur = release.get("current") or {}
state = json.load(open(os.environ["STATE_FILE"], encoding="utf-8"))
imgs = {}
with open(os.environ["IMAGES_ENV_FILE"], encoding="utf-8") as fh:
    for line in fh:
        if "=" in line:
            k, v = line.rstrip("\n").split("=", 1)
            imgs[k] = v
errors = []
if not cur:
    errors.append("release.current 缺失")
if cur.get("image") != imgs.get("APP_IMAGE"):
    errors.append("release.current image != images.env APP_IMAGE")
if cur.get("digest") != imgs.get("APP_IMAGE_DIGEST"):
    errors.append("release.current digest != images.env APP_IMAGE_DIGEST")
if cur.get("migrateImage") != imgs.get("MIGRATE_IMAGE"):
    errors.append("release.current migrateImage != images.env MIGRATE_IMAGE")
if cur.get("migrateDigest") != imgs.get("MIGRATE_IMAGE_DIGEST"):
    errors.append("release.current migrateDigest != images.env MIGRATE_IMAGE_DIGEST")
target = state.get("target", {})
if target.get("app", {}).get("ref") != cur.get("image"):
    errors.append("deploy-state target.app.ref != release.current image")
if target.get("app", {}).get("digest") != cur.get("digest"):
    errors.append("deploy-state target.app.digest != release.current digest")
if target.get("migrate", {}).get("ref") != cur.get("migrateImage"):
    errors.append("deploy-state target.migrate.ref != release.current migrateImage")
if target.get("migrate", {}).get("digest") != cur.get("migrateDigest"):
    errors.append("deploy-state target.migrate.digest != release.current migrateDigest")
if target.get("commit") != cur.get("commit"):
    errors.append("deploy-state target.commit != release.current commit")
if state.get("status") == "SUCCESS":
    if state.get("running", {}).get("appIsTarget") is not True:
        errors.append("SUCCESS 状态但 running.appIsTarget 不为 true")
    if state.get("migration", {}).get("status") != "applied":
        errors.append("SUCCESS 状态但 migration.status 不是 applied")
manifest_path = cur.get("manifestPath")
if manifest_path:
    try:
        data = open(manifest_path, "rb").read()
    except Exception as e:
        errors.append(f"manifest 不可读：{e}")
    else:
        if hashlib.sha256(data).hexdigest() != cur.get("manifestSha256"):
            errors.append("manifest SHA256 不一致")
        manifest = json.loads(data)
        if manifest.get("commit") != cur.get("commit"):
            errors.append("manifest commit 与 release.commit 不一致")
        if manifest.get("appDigest") != cur.get("digest"):
            errors.append("manifest appDigest 与 release.digest 不一致")
        if manifest.get("migrateDigest") != cur.get("migrateDigest"):
            errors.append("manifest migrateDigest 与 release.migrateDigest 不一致")
        if manifest.get("ciRunUrl") != cur.get("ciRunUrl"):
            errors.append("manifest ciRunUrl 与 release.ciRunUrl 不一致")
if errors:
    for e in errors: print(e, file=sys.stderr)
    sys.exit(1)
print("release/images/deploy-state/manifest 一致")
PY
}
