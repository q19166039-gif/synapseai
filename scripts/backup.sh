#!/usr/bin/env bash
# 备份：pg_dump + 持久资源 + 配置/发布状态打包；每日 timer 与部署前共用。
# 生产环境编排为 compose.prod.yaml（需要 APP_IMAGE/MIGRATE_IMAGE 与 .env），
# 因此这里显式带上 .env 与 state/images.env，保证与部署使用同一套镜像引用。
set -Eeuo pipefail
cd "$(dirname "$0")/.."

KIND="predeploy"
case "${1:-}" in
  --daily) KIND="daily" ;;
  --weekly) KIND="weekly" ;;
  "") : ;;
  *) echo "用法: backup.sh [--daily|--weekly]" >&2; exit 2 ;;
esac

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_ROOT="${BACKUP_ROOT:-backups}"
OUT="${BACKUP_ROOT}/${STAMP}"
STATUS_FILE="${BACKUP_ROOT}/status.json"
FAILURE_DIR="${BACKUP_ROOT}/failures"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-7}"
KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-4}"
mkdir -p "$OUT" "$FAILURE_DIR"
chmod 700 "$BACKUP_ROOT" "$OUT" "$FAILURE_DIR" 2>/dev/null || true

write_status() { # $1=success|failure $2=detail
  local state="$1" detail="${2:-}" tmp
  tmp="$(mktemp "${BACKUP_ROOT}/.status.XXXXXX")"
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
old["lastBackupPath"] = os.environ.get("STATUS_PATH", "")
if state == "success":
    old["lastSuccessAt"] = now
    old["lastSuccessPath"] = os.environ.get("STATUS_PATH", "")
    old["lastError"] = None
else:
    old["lastFailureAt"] = now
    old["lastError"] = os.environ.get("STATUS_DETAIL") or "unknown failure"
print(json.dumps(old, indent=2, ensure_ascii=False))
PY
  chmod 600 "$tmp"
  mv "$tmp" "$STATUS_FILE"
}

on_error() {
  local rc=$? line=${1:-unknown}
  trap - ERR
  FAIL_DETAIL="backup failed at line ${line} (exit=${rc})"
  printf '%s\n' "$FAIL_DETAIL" > "${FAILURE_DIR}/${STAMP}.log"
  chmod 600 "${FAILURE_DIR}/${STAMP}.log"
  write_status failure "$FAIL_DETAIL" || true
  echo "备份失败：$FAIL_DETAIL" >&2
}
trap 'on_error $LINENO' ERR

COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"

compose_args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
[ -f "$STATE_DIR/images.env" ] && compose_args+=(--env-file "$STATE_DIR/images.env")

docker compose "${compose_args[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$OUT/db.dump"
[ -s "$OUT/db.dump" ] || { echo "备份失败：db.dump 为空"; exit 1; }
chmod 600 "$OUT/db.dump"

# 归档格式可读性校验：不只看文件非空，还要让 pg_restore 真正解析目录。
docker compose "${compose_args[@]}" exec -T postgres pg_restore -l < "$OUT/db.dump" > "$OUT/db.restore-list.txt"
if ! grep -q "TABLE DATA" "$OUT/db.restore-list.txt"; then
  # 首次部署/空库也是合法备份：确认数据库确实没有业务表；有表却缺 TABLE DATA 才是坏 dump。
  table_count="$(docker compose "${compose_args[@]}" exec -T postgres sh -c \
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('"'"'pg_catalog'"'"','"'"'information_schema'"'"')"')"
  [ "$table_count" = "0" ] || { echo "备份失败：dump 中没有 TABLE DATA，但数据库存在业务表（count=$table_count）"; exit 1; }
  echo "备份为空库（无业务表），dump 目录可解析，继续"
fi
chmod 600 "$OUT/db.restore-list.txt"

tar czf "$OUT/volumes.tar.gz" -C data . 2>/dev/null || true
if [ -f "$OUT/volumes.tar.gz" ]; then chmod 600 "$OUT/volumes.tar.gz"; fi

# 配置/发布状态含 .env 等凭据，归档本身 600，临时目录 700；不打印文件内容。
CONFIG_FILES=()
for f in "$ENV_FILE" Caddyfile compose.prod.yaml "$STATE_DIR/release.json" "$STATE_DIR/deploy-state.json" "$STATE_DIR/images.env" "$STATE_DIR/deploy-history.log"; do
  [ -f "$f" ] && CONFIG_FILES+=("$f")
done
[ -d "$STATE_DIR/manifests" ] && CONFIG_FILES+=("$STATE_DIR/manifests")
if [ "${#CONFIG_FILES[@]}" -gt 0 ]; then
  tar czf "$OUT/config.tar.gz" -- "${CONFIG_FILES[@]}"
  chmod 600 "$OUT/config.tar.gz"
  tar -tzf "$OUT/config.tar.gz" > "$OUT/config.list.txt"
  chmod 600 "$OUT/config.list.txt"
fi

sha256sum "$OUT"/* > "$OUT/SHA256SUMS"
chmod 600 "$OUT/SHA256SUMS"
(cd "$OUT" && sha256sum -c SHA256SUMS >/dev/null)

# 只清理时间戳命名的普通备份目录；weekly 与 drill 不参与每日轮转。
mapfile -t DAILY_DIRS < <(find "$BACKUP_ROOT" -maxdepth 1 -mindepth 1 -type d -regextype posix-extended \
  -regex '.*/[0-9]{8}T[0-9]{6}Z' -printf '%f\n' | sort -r)
if [ "${#DAILY_DIRS[@]}" -gt "$KEEP_DAILY" ]; then
  for old in "${DAILY_DIRS[@]:$KEEP_DAILY}"; do rm -rf -- "${BACKUP_ROOT:?}/${old}"; done
fi

# 每周保留：周日 daily 备份用硬链接快照，独立保留 4 周。
if [ "$KIND" = "daily" ] && [ "$(date -u +%u)" = "7" ]; then
  WEEKLY_DIR="${BACKUP_ROOT}/weekly"
  mkdir -p "$WEEKLY_DIR"
  chmod 700 "$WEEKLY_DIR" 2>/dev/null || true
  [ -e "$WEEKLY_DIR/$STAMP" ] || cp -al "$OUT" "$WEEKLY_DIR/$STAMP"
  mapfile -t WEEKLY_DIRS < <(find "$WEEKLY_DIR" -maxdepth 1 -mindepth 1 -type d -printf '%f\n' | sort -r)
  if [ "${#WEEKLY_DIRS[@]}" -gt "$KEEP_WEEKLY" ]; then
    for old in "${WEEKLY_DIRS[@]:$KEEP_WEEKLY}"; do rm -rf -- "${WEEKLY_DIR:?}/${old}"; done
  fi
fi

write_status success ""
echo "备份完成：$OUT（kind=$KIND，文件已校验）"
