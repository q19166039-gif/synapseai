#!/usr/bin/env bash
# 恢复（R03/R07 加固）：显式目标身份 + 物理隔离证明 + 用户授权 + 生产恢复前备份 + 单事务恢复。
#
# 用法:
#   RESTORE_AUTHORIZED=1 ./scripts/restore.sh <backup-dir> --yes-confirm --target <db> [--target-class isolated|production] [--dry-run]
#   RESTORE_TARGET_CLASS=isolated ...                         # 声明隔离目标，但仍需通过项目/容器/卷物理证明
#   RESTORE_ALLOW_PRODUCTION=1 RESTORE_PRE_BACKUP=<dir> ...   # production 目标额外必需
#
# 关键保证:
#   - --target 必须与容器实际 POSTGRES_DB 完全一致。
#   - 隔离证明来自实际 Compose 项目、postgres 容器标签与 /var/lib/postgresql/data 持久卷，
#     不只看 DEPLOY_ENV=test；无法证明时自动回到 production 门禁。
#   - production 恢复前备份必须校验完整、对应实际目标库，且未超过 RESTORE_PRE_BACKUP_MAX_AGE_HOURS。
#   - RESTORE_AUTHORIZED=1 + --yes-confirm 是显式人工授权。
#   - pg_restore 使用 --single-transaction --exit-on-error --clean --if-exists；
#     任一 SQL 失败都会回滚整个恢复事务，不留下部分恢复状态。
#   - 独立恢复演练请使用 scripts/db-restore-drill.sh，不经过本脚本。
set -euo pipefail
cd "$(dirname "$0")/.."

# 生产身份常量：用于拒绝把生产项目/卷/库伪装成 isolated。
readonly PRODUCTION_PROJECT="synapseai"
readonly PRODUCTION_DATABASE="synapseai"
readonly PRODUCTION_VOLUME="synapseai_pgdata"
readonly PRODUCTION_WORKDIR="/opt/synapseai"
readonly PRODUCTION_CONTAINER="synapseai-postgres-1"

DIR=""
CONFIRM=0
TARGET=""
TARGET_CLASS="${RESTORE_TARGET_CLASS:-production}"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
PREBACKUP_MAX_AGE_HOURS="${RESTORE_PRE_BACKUP_MAX_AGE_HOURS:-24}"
DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes-confirm) CONFIRM=1 ;;
    --target) shift; TARGET="${1:-}" ;;
    --target-class) shift; TARGET_CLASS="${1:-}" ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "未知参数：$1" >&2; exit 2 ;;
    *)
      [ -z "$DIR" ] || { echo "只能指定一个备份目录" >&2; exit 2; }
      DIR="$1"
      ;;
  esac
  shift
done

[ -n "$DIR" ] || { echo "用法: restore.sh <备份目录> --yes-confirm --target <db>" >&2; exit 2; }
[ "$CONFIRM" -eq 1 ] || { echo "缺少 --yes-confirm，已中止" >&2; exit 1; }
[ "${RESTORE_AUTHORIZED:-0}" = "1" ] || {
  echo "缺少 RESTORE_AUTHORIZED=1：恢复必须有明确的人工授权" >&2
  exit 1
}
[ -n "$TARGET" ] || { echo "缺少 --target：必须显式声明恢复目标库" >&2; exit 1; }
case "$TARGET_CLASS" in
  isolated) ;;
  production) ;;
  *) echo "无效 --target-class：$TARGET_CLASS（只能是 isolated 或 production）" >&2; exit 2 ;;
esac
case "$PREBACKUP_MAX_AGE_HOURS" in
  ''|*[!0-9]*|0) echo "无效 RESTORE_PRE_BACKUP_MAX_AGE_HOURS：$PREBACKUP_MAX_AGE_HOURS" >&2; exit 2 ;;
esac

validate_backup() { # $1=目录 $2=用途；校验 SHA256SUMS 中全部文件
  local dir="$1" label="$2"
  [ -d "$dir" ] || { echo "$label 备份目录不存在：$dir" >&2; return 1; }
  [ -s "$dir/db.dump" ] || { echo "$label 备份不完整：缺少 db.dump" >&2; return 1; }
  [ -s "$dir/SHA256SUMS" ] || { echo "$label 备份缺少 SHA256SUMS，拒绝恢复" >&2; return 1; }
  ( cd "$dir" && sha256sum -c SHA256SUMS >/dev/null ) \
    || { echo "$label 备份 SHA256SUMS 校验失败，拒绝恢复" >&2; return 1; }
  return 0
}

# 校验“恢复前备份”确实来自同一个实际目标库：从 config.tar.gz 中只读出 ENV_FILE 的
# POSTGRES_DB，不打印文件内容或凭据。
prebackup_matches_target() { # $1=备份目录 $2=目标库
  local dir="$1" target="$2" result
  [ -s "$dir/config.tar.gz" ] || { echo "恢复前备份缺少 config.tar.gz，无法证明目标身份" >&2; return 1; }
  result="$(BACKUP_DIR="$dir" TARGET_DB="$target" ENV_BASENAME="${ENV_FILE##*/}" python3 - <<'PY'
import os, sys, tarfile
path = os.path.join(os.environ["BACKUP_DIR"], "config.tar.gz")
target = os.environ["TARGET_DB"]
base = os.environ["ENV_BASENAME"]
values = set()
try:
    with tarfile.open(path, "r:gz") as tar:
        for member in tar.getmembers():
            if not member.isfile() or os.path.basename(member.name) != base or member.size > 1_000_000:
                continue
            fh = tar.extractfile(member)
            if fh is None:
                continue
            try:
                text = fh.read().decode("utf-8")
            except Exception:
                continue
            for line in text.splitlines():
                line = line.strip()
                if line.startswith("POSTGRES_DB="):
                    values.add(line.split("=", 1)[1].strip().strip('"').strip("'"))
except Exception as e:
    print(f"archive-unreadable:{e}")
    sys.exit(0)
if not values:
    print("no-target-db")
elif len(values) != 1:
    print("conflicting-target-db")
elif next(iter(values)) != target:
    print("target-mismatch")
else:
    print("target-match")
PY
)" || { echo "恢复前备份目标身份校验失败" >&2; return 1; }
  [ "$result" = "target-match" ] || { echo "恢复前备份与目标不匹配：$result" >&2; return 1; }
  return 0
}

prebackup_dump_matches_target() { # $1=备份目录 $2=目标库；读取 pg_dump 自定义归档头中的 dbname
  local dir="$1" target="$2" dump_db
  if ! dump_db="$(docker compose "${compose_args[@]}" exec -T postgres pg_restore -l < "$dir/db.dump" 2>/dev/null \
    | sed -n 's/^; *dbname: *//p' | head -n 1)"; then
    echo "恢复前备份无法解析 dump 归档，拒绝使用" >&2
    return 1
  fi
  [ -n "$dump_db" ] || { echo "恢复前备份无法读取 dump 源库名，拒绝使用" >&2; return 1; }
  [ "$dump_db" = "$target" ] || {
    echo "恢复前备份 dump 源库不一致：dump=$dump_db，目标=$target" >&2
    return 1
  }
  return 0
}

validate_prebackup_age() { # $1=备份目录
  local dir="$1" mtime now age max_age
  [ -s "$dir/SHA256SUMS" ] || { echo "恢复前备份缺少 SHA256SUMS，无法判断新鲜度" >&2; return 1; }
  mtime="$(stat -c '%Y' "$dir/SHA256SUMS")"
  now="$(date +%s)"
  age=$(( now - mtime ))
  max_age=$(( PREBACKUP_MAX_AGE_HOURS * 3600 ))
  if [ "$age" -lt -300 ]; then
    echo "恢复前备份时间戳在未来，拒绝使用" >&2
    return 1
  fi
  if [ "$age" -gt "$max_age" ]; then
    echo "恢复前备份过旧：$((age/3600))h，超过 ${PREBACKUP_MAX_AGE_HOURS}h" >&2
    return 1
  fi
  return 0
}

clean_label() { # docker 缺失标签会输出 <no value>/<none>，统一视为空，避免误判
  case "$1" in
    "<no value>"|"<none>") printf '' ;;
    *) printf '%s' "$1" ;;
  esac
}

validate_backup "$DIR" "待恢复" || exit 1

COMPOSE_FILE="${COMPOSE_FILE:-compose.prod.yaml}"
[ -f "$COMPOSE_FILE" ] || COMPOSE_FILE=compose.yaml
ENV_FILE="${ENV_FILE:-.env}"
STATE_DIR="${STATE_DIR:-state}"
compose_args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE")
[ -f "$STATE_DIR/images.env" ] && compose_args+=(--env-file "$STATE_DIR/images.env")

mapfile -t POSTGRES_CIDS < <(docker compose "${compose_args[@]}" ps -q postgres)
[ "${#POSTGRES_CIDS[@]}" -eq 1 ] || {
  echo "无法唯一定位 postgres 容器（找到 ${#POSTGRES_CIDS[@]} 个），拒绝恢复" >&2
  exit 1
}
POSTGRES_CID="${POSTGRES_CIDS[0]}"
ACTUAL_DB="$(docker compose "${compose_args[@]}" exec -T postgres sh -c 'printf "%s" "$POSTGRES_DB"')"
[ -n "$ACTUAL_DB" ] || { echo "无法读取实际目标库名" >&2; exit 1; }
[ "$TARGET" = "$ACTUAL_DB" ] || {
  echo "目标身份不一致：--target=$TARGET，实际 POSTGRES_DB=$ACTUAL_DB" >&2
  exit 1
}

PROJECT="$(clean_label "$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$POSTGRES_CID" 2>/dev/null || true)")"
SERVICE="$(clean_label "$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.service" }}' "$POSTGRES_CID" 2>/dev/null || true)")"
WORKDIR="$(clean_label "$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$POSTGRES_CID" 2>/dev/null || true)")"
CONTAINER_NAME="$(clean_label "$(docker inspect --format '{{.Name}}' "$POSTGRES_CID" 2>/dev/null || true)")"
CONTAINER_NAME="${CONTAINER_NAME#/}"

MOUNT="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}|{{.Name}}{{end}}{{end}}' "$POSTGRES_CID" 2>/dev/null || true)"
VOL_TYPE=""
VOL_NAME=""
IFS='|' read -r VOL_TYPE VOL_NAME <<< "$MOUNT"
VOL_PROJECT=""
if [ "$VOL_TYPE" = "volume" ] && [ -n "$VOL_NAME" ]; then
  VOL_PROJECT="$(clean_label "$(docker volume inspect --format '{{ index .Labels "com.docker.compose.project" }}' "$VOL_NAME" 2>/dev/null || true)")"
fi

echo "目标身份：project=${PROJECT:-<none>} container=${CONTAINER_NAME:-<none>} volume=${VOL_NAME:-<none>}(${VOL_TYPE:-<none>}) workdir=${WORKDIR:-<none>} db=$TARGET"

# 物理隔离证明：生产项目/容器/工作目录/卷/库名任一命中，或持久卷不是同一 Compose 项目的命名卷，
# 都不能视为 isolated；此时回落到 production 门禁，由 RESTORE_ALLOW_PRODUCTION=1 与恢复前备份兜底。
ISOLATED_PROVEN=0
if [ "$SERVICE" = "postgres" ] \
  && [ -n "$PROJECT" ] && [ "$PROJECT" != "$PRODUCTION_PROJECT" ] \
  && [ -n "$CONTAINER_NAME" ] && [ "$CONTAINER_NAME" != "$PRODUCTION_CONTAINER" ] \
  && [ -n "$WORKDIR" ] && [ "$WORKDIR" != "$PRODUCTION_WORKDIR" ] \
  && [ "$TARGET" != "$PRODUCTION_DATABASE" ] \
  && [ "$VOL_TYPE" = "volume" ] && [ -n "$VOL_NAME" ] && [ "$VOL_NAME" != "$PRODUCTION_VOLUME" ] \
  && [ "$VOL_PROJECT" = "$PROJECT" ]; then
  ISOLATED_PROVEN=1
fi

if [ "$TARGET_CLASS" = "isolated" ]; then
  if [ "$DEPLOY_ENV" = "production" ]; then
    echo "DEPLOY_ENV=production：不采纳 isolated 声明，按 production 门禁处理" >&2
    TARGET_CLASS="production"
  elif [ "$ISOLATED_PROVEN" -ne 1 ]; then
    echo "无法通过项目/容器/持久卷证明隔离目标：按 production 门禁处理" >&2
    TARGET_CLASS="production"
  fi
fi

if [ "$TARGET_CLASS" = "production" ]; then
  [ "${RESTORE_ALLOW_PRODUCTION:-0}" = "1" ] || {
    echo "目标按 production 门禁处理；正式恢复需 RESTORE_ALLOW_PRODUCTION=1" >&2
    exit 1
  }
  [ -n "${RESTORE_PRE_BACKUP:-}" ] || {
    echo "正式恢复前必须指定 RESTORE_PRE_BACKUP=<已校验备份目录>" >&2
    exit 1
  }
  validate_backup "$RESTORE_PRE_BACKUP" "恢复前" || exit 1
  prebackup_dump_matches_target "$RESTORE_PRE_BACKUP" "$TARGET" || exit 1
  prebackup_matches_target "$RESTORE_PRE_BACKUP" "$TARGET" || exit 1
  validate_prebackup_age "$RESTORE_PRE_BACKUP" || exit 1
fi

echo "即将恢复 '$DIR' 到显式目标库 '$TARGET'（最终 target-class=${TARGET_CLASS}）。"
if [ "$DRY_RUN" -eq 1 ]; then
  echo "dry-run：目标身份、隔离证明/生产门禁与备份校验通过，未执行 pg_restore"
  exit 0
fi

# 单事务 + 遇错即停：在 PostgreSQL 事务内执行 DDL/DML，任何失败整体回滚。
# --clean/--if-exists 的删除也在同一事务中，不会留下“删了旧表但没恢复成新表”的中间态。
docker compose "${compose_args[@]}" exec -T postgres sh -c \
  'exec pg_restore -U "$POSTGRES_USER" -d "$1" --single-transaction --exit-on-error --clean --if-exists' \
  sh "$TARGET" < "$DIR/db.dump"

echo "恢复完成：$DIR -> $TARGET"
