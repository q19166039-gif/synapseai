#!/usr/bin/env bash
# 数据库角色初始化（一次性，可重复执行）
#
#   创建/更新 synapseai_migrator（DDL）与 synapseai_app（仅 DML）两个账户，
#   并把 public schema 的结构修改权限从 PUBLIC / app 账户收回。
#
# 需要 .env 中具备：
#   POSTGRES_USER / POSTGRES_DB（超级用户，仅用于本脚本登录）
#   APP_DB_PASSWORD / MIGRATOR_DB_PASSWORD（两个业务账户的口令）
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
require_cmd docker

# 从 .env 读取（不 export 到全局，避免污染后续命令）
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"
POSTGRES_PASSWORD="$(grep -E '^POSTGRES_PASSWORD=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"
APP_DB_PASSWORD="$(grep -E '^APP_DB_PASSWORD=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"
MIGRATOR_DB_PASSWORD="$(grep -E '^MIGRATOR_DB_PASSWORD=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"

[ -n "$POSTGRES_USER" ] || die ".env 缺少 POSTGRES_USER"
[ -n "$POSTGRES_DB" ] || die ".env 缺少 POSTGRES_DB"
[ -n "$APP_DB_PASSWORD" ] || die ".env 缺少 APP_DB_PASSWORD"
[ -n "$MIGRATOR_DB_PASSWORD" ] || die ".env 缺少 MIGRATOR_DB_PASSWORD"

log "初始化数据库角色（幂等）"

# 口令通过容器内环境变量传入，不出现在宿主机进程参数里
compose exec -T \
  -e PGPASSWORD="$POSTGRES_PASSWORD" \
  -e APP_DB_PASSWORD="$APP_DB_PASSWORD" \
  -e MIGRATOR_DB_PASSWORD="$MIGRATOR_DB_PASSWORD" \
  postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
      -v app_password="$APP_DB_PASSWORD" \
      -v migrator_password="$MIGRATOR_DB_PASSWORD" -f -' < scripts/postgres/roles.sql

log "角色初始化完成：synapseai_migrator（DDL）/ synapseai_app（仅 DML）"
