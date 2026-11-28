#!/usr/bin/env bash
# 备份：pg_dump + 持久资源 + 配置/发布状态打包；每日 timer 与部署前共用。
#
# R02/R04 加固：
#   - 所有备份（daily / weekly / predeploy）共用 BACKUP_LOCK，避免并发写入与同秒目录冲突。
#   - 先在 BACKUP_ROOT/.tmp-* 中完成写入与校验，全部成功后才 mv 为正式时间戳目录。
#   - 失败时删除临时目录，只记录失败状态与失败日志，不创建半成品备份。
#   - 轮转只处理通过 SHA256SUMS 自校验的完整备份；失败备份不会挤掉最后有效备份。
#   - 不打印 .env 或连接串内容。
set -Eeuo pipefail
cd "$(dirname "$0")/.."

KIND="predeploy"
case "${1:-}" in
  --daily) KIND="daily" ;;
  --weekly) KIND="weekly" ;;
  "") : ;;
  *) echo "用法: backup.sh [--daily|--weekly]" >&2; exit 2 ;;
esac

BACKUP_ROOT="${BACKUP_ROOT:-backups}"
BACKUP_LOCK="${BACKUP_LOCK:-$BACKUP_ROOT/.backup.lock}"
BACKUP_LOCK_TIMEOUT="${BACKUP_LOCK_TIMEOUT:-300}"
STATUS_FILE="${BACKUP_ROOT}/status.json"
FAILURE_DIR="${BACKUP_ROOT}/failures"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-7}"
KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-4}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
BASE_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
STAMP=""
OUT=""
TMP=""
FAIL_DETAIL=""
LOCK_HELD=0

write_status() { # $1=attempt|success|failure $2=detail
  local state="$1" detail="${2:-}" tmp
  # R06：只有成功持有备份锁的本进程才能改共享状态；未持锁进程只写自己的 failure 日志。
  [ "$LOCK_HELD" = "1" ] || return 0
  mkdir -p "$FAILURE_DIR" 2>/dev/null || true
  tmp="$(mktemp "${BACKUP_ROOT}/.status.XXXXXX")" || return 1
  STATUS_FILE="$STATUS_FILE" STATUS_STATE="$state" STATUS_DETAIL="$detail" STATUS_KIND="$KIND" \
    STATUS_PATH="$OUT" STATUS_STAMP="$STAMP" python3 > "$tmp" <<'PY'
import datetime, json, os
path = os.environ["STATUS_FILE"]
try:
    old = json.load(open(path, encoding="utf-8"))
except Exception:
    old = {}
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
state = os.environ["STATUS_STATE"]
old["lastAttemptAt"] = now
old["lastAttemptKind"] = os.environ.get("STATUS_KIND", "unknown")
old["lastAttemptPath"] = os.environ.get("STATUS_PATH", "")
if state == "attempt":
    old["lastAttemptAt"] = now
    old["lastAttemptKind"] = os.environ.get("STATUS_KIND", "unknown")
    old["lastAttemptPath"] = os.environ.get("STATUS_PATH", "")
    old["lastAttemptStatus"] = "running"
    old["inProgress"] = True
elif state == "success":
    old["lastSuccessAt"] = now
    old["lastSuccessPath"] = os.environ.get("STATUS_PATH", "")
    old["lastAttemptStatus"] = "success"
    old["inProgress"] = False
    old["lastError"] = None
else:
    old["lastFailureAt"] = now
    old["lastAttemptStatus"] = "failure"
    old["inProgress"] = False
    old["lastError"] = os.environ.get("STATUS_DETAIL") or "unknown failure"
print(json.dumps(old, indent=2, ensure_ascii=False))
PY
  chmod 600 "$tmp"
  mv "$tmp" "$STATUS_FILE"
}

fail() {
  FAIL_DETAIL="${*:-backup failed}"
  printf '备份失败：%s\n' "$FAIL_DETAIL" >&2
  exit 1
}

on_exit() {
  local rc=$?
  trap - EXIT
  if [ "$rc" -ne 0 ]; then
    [ -n "${TMP:-}" ] && rm -rf "$TMP"
    FAIL_DETAIL="${FAIL_DETAIL:-backup failed (exit=$rc)}"
    mkdir -p "$FAILURE_DIR" 2>/dev/null || true
    if [ -n "${FAILURE_DIR:-}" ]; then
      printf '%s\n' "$FAIL_DETAIL" >> "${FAILURE_DIR}/${STAMP:-unknown}-$$.log" 2>/dev/null || true
      chmod 600 "${FAILURE_DIR}/${STAMP:-unknown}-$$.log" 2>/dev/null || true
    fi
    write_status failure "$FAIL_DETAIL" || true
  fi
  exit "$rc"
}
trap 'on_exit $?' EXIT

mkdir -p "$BACKUP_ROOT" "$FAILURE_DIR"
chmod 700 "$BACKUP_ROOT" "$FAILURE_DIR" 2>/dev/null || true

# --- 统一备份锁：同日 timer 与部署前备份不能并发写同一 BACKUP_ROOT ---
if [ -e "$BACKUP_LOCK" ] || [ -L "$BACKUP_LOCK" ]; then
  [ -f "$BACKUP_LOCK" ] && [ ! -L "$BACKUP_LOCK" ] \
    || fail "备份锁不是普通文件或为符号链接：$BACKUP_LOCK（不自动删除）"
  [ "$(stat -c '%u' "$BACKUP_LOCK")" = "$(id -u)" ] \
    || fail "备份锁所有者与当前用户不一致：$BACKUP_LOCK"
fi
exec 8>>"$BACKUP_LOCK" || fail "无法打开备份锁：$BACKUP_LOCK"
if ! flock -w "$BACKUP_LOCK_TIMEOUT" 8; then
  fail "等待备份锁超时（${BACKUP_LOCK_TIMEOUT}s）：$BACKUP_LOCK"
fi
LOCK_HELD=1
chmod 600 "$BACKUP_LOCK" 2>/dev/null || fail "无法设置备份锁权限：$BACKUP_LOCK"

# --- 同秒不冲突：在锁内选择唯一时间戳；带 -NN 后缀时仍参与轮转 ---
n=0
while :; do
  if [ "$n" -eq 0 ]; then
    STAMP="$BASE_STAMP"
  else
    STAMP="${BASE_STAMP}-$(printf '%02d' "$n")"
  fi
  OUT="${BACKUP_ROOT}/${STAMP}"
  [ ! -e "$OUT" ] && break
  n=$((n + 1))
  [ "$n" -le 99 ] || fail "同一秒内备份目录过多，无法分配唯一目录：$BASE_STAMP"
done

write_status attempt "" || fail "无法记录备份开始状态"
TMP="$(mktemp -d "${BACKUP_ROOT}/.tmp-${STAMP}.XXXXXX")" || fail "无法创建备份临时目录"
chmod 700 "$TMP"

COMPOSE_ARGS=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
[ -f "$STATE_DIR/images.env" ] && COMPOSE_ARGS+=(--env-file "$STATE_DIR/images.env")

# --- 1. 数据库 dump ---
docker compose "${COMPOSE_ARGS[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$TMP/db.dump" \
  || fail "pg_dump 失败（dump 未提交）"
[ -s "$TMP/db.dump" ] || fail "db.dump 为空"
chmod 600 "$TMP/db.dump"
[ "${BACKUP_FAIL_INJECT:-}" = "dump" ] && fail "注入失败：dump 后中止"

# --- 2. dump 可解析性；空库允许，但必须确认确实没有业务表 ---
docker compose "${COMPOSE_ARGS[@]}" exec -T postgres pg_restore -l < "$TMP/db.dump" > "$TMP/db.restore-list.txt" \
  || fail "pg_restore -l 无法解析 dump"
if ! grep -q "TABLE DATA" "$TMP/db.restore-list.txt"; then
  table_count="$(docker compose "${COMPOSE_ARGS[@]}" exec -T postgres sh -c \
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('"'"'pg_catalog'"'"','"'"'information_schema'"'"')"')" \
    || fail "无法确认空库业务表数量"
  [ "$table_count" = "0" ] || fail "dump 中没有 TABLE DATA，但数据库存在业务表（count=$table_count）"
  printf '空库备份（无业务表），dump 目录可解析\n'
fi
chmod 600 "$TMP/db.restore-list.txt"

# --- 3. 可选持久卷 ---
if [ -d data ]; then
  tar czf "$TMP/volumes.tar.gz" -C data . 2>/dev/null || rm -f "$TMP/volumes.tar.gz"
fi
[ -s "$TMP/volumes.tar.gz" ] && chmod 600 "$TMP/volumes.tar.gz" || rm -f "$TMP/volumes.tar.gz"

# --- 4. 配置/发布状态（含凭据，归档 600；不打印内容） ---
CONFIG_FILES=()
for f in "$ENV_FILE" Caddyfile compose.prod.yaml \
  "$STATE_DIR/release.json" "$STATE_DIR/deploy-state.json" "$STATE_DIR/images.env" "$STATE_DIR/deploy-history.log"; do
  [ -f "$f" ] && CONFIG_FILES+=("$f")
done
[ -d "$STATE_DIR/manifests" ] && CONFIG_FILES+=("$STATE_DIR/manifests")
if [ "${#CONFIG_FILES[@]}" -gt 0 ]; then
  tar czf "$TMP/config.tar.gz" -- "${CONFIG_FILES[@]}" || fail "配置归档失败"
  chmod 600 "$TMP/config.tar.gz"
  tar -tzf "$TMP/config.tar.gz" > "$TMP/config.list.txt" || fail "配置归档不可读"
  chmod 600 "$TMP/config.list.txt"
fi
[ "${BACKUP_FAIL_INJECT:-}" = "config" ] && fail "注入失败：配置归档后中止"

# --- 5. 自校验后再提交；校验文件使用相对路径，移动后仍可验证 ---
( cd "$TMP" && sha256sum -- * > SHA256SUMS ) || fail "生成 SHA256SUMS 失败"
chmod 600 "$TMP/SHA256SUMS"
( cd "$TMP" && sha256sum -c SHA256SUMS >/dev/null ) || fail "备份文件自校验失败"
[ "${BACKUP_FAIL_INJECT:-}" = "before-commit" ] && fail "注入失败：提交前中止"

if ! mv "$TMP" "$OUT"; then
  fail "提交备份目录失败：$TMP -> $OUT"
fi
TMP=""
chmod 700 "$OUT" 2>/dev/null || true
if ! ( cd "$OUT" && sha256sum -c SHA256SUMS >/dev/null ); then
  rm -rf -- "$OUT"
  fail "提交后校验失败，已删除不完整备份目录：$OUT"
fi

# --- 6. 轮转：只处理完整且校验通过的备份；不因失败备份删掉有效备份 ---
is_valid_backup() { # $1=目录
  local dir="$1"
  [ -d "$dir" ] || return 1
  [ -s "$dir/db.dump" ] || return 1
  [ -s "$dir/SHA256SUMS" ] || return 1
  ( cd "$dir" && sha256sum -c SHA256SUMS >/dev/null 2>&1 ) || return 1
  return 0
}

mapfile -t DAILY_DIRS < <(find "$BACKUP_ROOT" -maxdepth 1 -mindepth 1 -type d -regextype posix-extended \
  -regex '.*/[0-9]{8}T[0-9]{6}Z(-[0-9]{2})?' -printf '%f\n' | sort -r)
VALID_DAILY=()
for d in "${DAILY_DIRS[@]}"; do
  is_valid_backup "${BACKUP_ROOT}/${d}" && VALID_DAILY+=("$d") || printf '跳过无效/未完成备份目录：%s\n' "$d" >&2
done
if [ "${#VALID_DAILY[@]}" -gt "$KEEP_DAILY" ]; then
  for old in "${VALID_DAILY[@]:$KEEP_DAILY}"; do
    is_valid_backup "${BACKUP_ROOT}/${old}" || fail "轮转目标突然失去校验和：$old"
    rm -rf -- "${BACKUP_ROOT:?}/${old}"
  done
fi

# 每周保留：仅周日 daily，且只从已校验的当前备份生成硬链接快照。
if [ "$KIND" = "daily" ] && [ "$(date -u +%u)" = "7" ]; then
  WEEKLY_DIR="${BACKUP_ROOT}/weekly"
  mkdir -p "$WEEKLY_DIR"
  chmod 700 "$WEEKLY_DIR" 2>/dev/null || true
  [ -e "$WEEKLY_DIR/$STAMP" ] || cp -al "$OUT" "$WEEKLY_DIR/$STAMP"
  is_valid_backup "$WEEKLY_DIR/$STAMP" || fail "weekly 快照校验失败：$WEEKLY_DIR/$STAMP"
  mapfile -t WEEKLY_DIRS < <(find "$WEEKLY_DIR" -maxdepth 1 -mindepth 1 -type d -printf '%f\n' | sort -r)
  VALID_WEEKLY=()
  for d in "${WEEKLY_DIRS[@]}"; do
    is_valid_backup "$WEEKLY_DIR/$d" && VALID_WEEKLY+=("$d")
  done
  if [ "${#VALID_WEEKLY[@]}" -gt "$KEEP_WEEKLY" ]; then
    for old in "${VALID_WEEKLY[@]:$KEEP_WEEKLY}"; do rm -rf -- "${WEEKLY_DIR:?}/${old}"; done
  fi
fi

write_status success ""
printf '备份完成：%s（kind=%s，文件已校验）\n' "$OUT" "$KIND"
