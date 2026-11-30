#!/usr/bin/env bash
# 0005 新表权限门禁：迁移并补授权后、启动应用前执行。
# 任意一项不满足即非 0 退出，deploy.sh 不会宣告部署成功。
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE"
require_cmd docker

read_env() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2-; }
POSTGRES_USER="$(read_env POSTGRES_USER)"
POSTGRES_DB="$(read_env POSTGRES_DB)"
[ -n "$POSTGRES_USER" ] || die ".env 缺少 POSTGRES_USER"
[ -n "$POSTGRES_DB" ] || die ".env 缺少 POSTGRES_DB"

log "校验 synapseai_app 对 0005 三张表的权限边界"

compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
DO $$
BEGIN
  IF to_regclass('public.learning_progress') IS NULL
     OR to_regclass('public.exercise_attempts') IS NULL
     OR to_regclass('public.wrong_answers') IS NULL THEN
    RAISE EXCEPTION 'P2-05 学习表不存在：迁移未完成';
  END IF;

  IF NOT has_table_privilege('synapseai_app', 'public.learning_progress', 'SELECT')
     OR NOT has_table_privilege('synapseai_app', 'public.learning_progress', 'INSERT')
     OR NOT has_table_privilege('synapseai_app', 'public.learning_progress', 'UPDATE')
     OR has_table_privilege('synapseai_app', 'public.learning_progress', 'DELETE') THEN
    RAISE EXCEPTION 'learning_progress 权限不符合 SELECT/INSERT/UPDATE（禁止 DELETE）';
  END IF;

  IF NOT has_table_privilege('synapseai_app', 'public.wrong_answers', 'SELECT')
     OR NOT has_table_privilege('synapseai_app', 'public.wrong_answers', 'INSERT')
     OR NOT has_table_privilege('synapseai_app', 'public.wrong_answers', 'UPDATE')
     OR has_table_privilege('synapseai_app', 'public.wrong_answers', 'DELETE') THEN
    RAISE EXCEPTION 'wrong_answers 权限不符合 SELECT/INSERT/UPDATE（禁止 DELETE）';
  END IF;

  IF NOT has_table_privilege('synapseai_app', 'public.exercise_attempts', 'SELECT')
     OR NOT has_table_privilege('synapseai_app', 'public.exercise_attempts', 'INSERT')
     OR has_table_privilege('synapseai_app', 'public.exercise_attempts', 'UPDATE')
     OR has_table_privilege('synapseai_app', 'public.exercise_attempts', 'DELETE') THEN
    RAISE EXCEPTION 'exercise_attempts 必须只允许 SELECT/INSERT（历史快照不可变）';
  END IF;

  -- 不得因本批调整而扩大既有表权限：抽查课程表仍有正常 DML。
  IF NOT has_table_privilege('synapseai_app', 'public.courses', 'DELETE')
     OR NOT has_table_privilege('synapseai_app', 'public.audit_logs', 'INSERT')
     OR has_table_privilege('synapseai_app', 'public.audit_logs', 'UPDATE')
     OR has_table_privilege('synapseai_app', 'public.audit_logs', 'DELETE') THEN
    RAISE EXCEPTION '既有表权限发生漂移';
  END IF;
END $$;
SELECT 'PASS 0005 学习表权限边界' AS result;
SQL

log "0005 新表权限校验通过"
