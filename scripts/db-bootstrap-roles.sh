#!/usr/bin/env bash
# 数据库角色初始化（一次性，可重复执行）
#
#   创建/更新 synapseai_migrator（DDL）与 synapseai_app（仅 DML）两个账户，
#   逐表授权，并用 REVOKE 收回历史多余权限（见 scripts/postgres/roles.sql）。
#
# 需要 .env 中具备：
#   POSTGRES_USER / POSTGRES_DB（超级用户，仅用于本脚本登录）
#   APP_DB_PASSWORD / MIGRATOR_DB_PASSWORD（两个业务账户的口令）
#
# R12：口令不得进入宿主机进程参数 / 日志 / shell trace。
#   这里把 \set 与 SQL 一起写进 600 权限的临时文件，通过标准输入送入容器内 psql；
#   超级用户口令完全不使用（官方 postgres 镜像对本地 socket 是 trust 认证），
#   因此 `docker compose exec` 的参数里不出现任何口令。
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
require_cmd docker

read_env() { # $1=key
  grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2-
}

POSTGRES_USER="$(read_env POSTGRES_USER)"
POSTGRES_DB="$(read_env POSTGRES_DB)"
APP_DB_PASSWORD="$(read_env APP_DB_PASSWORD)"
MIGRATOR_DB_PASSWORD="$(read_env MIGRATOR_DB_PASSWORD)"

[ -n "$POSTGRES_USER" ] || die ".env 缺少 POSTGRES_USER"
[ -n "$POSTGRES_DB" ] || die ".env 缺少 POSTGRES_DB"
[ -n "$APP_DB_PASSWORD" ] || die ".env 缺少 APP_DB_PASSWORD"
[ -n "$MIGRATOR_DB_PASSWORD" ] || die ".env 缺少 MIGRATOR_DB_PASSWORD"

log "初始化数据库角色（幂等，逐表授权）"

TMP_SQL="$(mktemp)"
chmod 600 "$TMP_SQL"
cleanup() { rm -f "$TMP_SQL"; }
trap cleanup EXIT INT TERM

# 单引号转义，避免口令里的引号破坏 SQL
sql_quote() { printf "%s" "$1" | sed "s/'/''/g"; }

{
  printf "\\set app_password '%s'\n" "$(sql_quote "$APP_DB_PASSWORD")"
  printf "\\set migrator_password '%s'\n" "$(sql_quote "$MIGRATOR_DB_PASSWORD")"
  cat scripts/postgres/roles.sql
} > "$TMP_SQL"

# 口令随 SQL 从标准输入进入容器，不在 exec 参数里；本地 socket 由镜像默认 trust 认证
compose exec -T postgres psql \
  -v ON_ERROR_STOP=1 \
  -U "$POSTGRES_USER" \
  -d "$POSTGRES_DB" \
  -f - < "$TMP_SQL"

log "角色初始化完成：synapseai_migrator（DDL）/ synapseai_app（业务表 DML + 审计仅追加）"
