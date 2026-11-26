-- 数据库角色与权限分离（P1-03）
--
-- 目标：
--   synapseai_migrator：具备 DDL 权限，仅用于执行迁移/初始化（一次性任务）
--   synapseai_app     ：只有业务表读写权限，无 CREATE / 无 DDL；应用容器只注入该账户
--   public schema 的 CREATE 权限从 PUBLIC 收回，避免任意登录账户建表
--
-- 执行方式（psql，需超级用户连接）：
--   psql "$ADMIN_DATABASE_URL" \
--        -v app_password='...' -v migrator_password='...' \
--        -f scripts/postgres/roles.sql
-- 幂等：可重复执行（角色已存在则跳过创建，只更新密码与授权）。

SELECT current_database() AS db \gset

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'synapseai_migrator') THEN
    CREATE ROLE synapseai_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'synapseai_app') THEN
    CREATE ROLE synapseai_app LOGIN;
  END IF;
END $$;

ALTER ROLE synapseai_migrator PASSWORD :'migrator_password';
ALTER ROLE synapseai_app PASSWORD :'app_password';

-- 数据库级连接权限
GRANT CONNECT ON DATABASE :"db" TO synapseai_migrator;
GRANT CONNECT ON DATABASE :"db" TO synapseai_app;

-- schema 级权限：迁移账户可建对象，应用账户只读结构
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO synapseai_migrator;
GRANT USAGE ON SCHEMA public TO synapseai_app;

-- 已有对象授权（迁移已执行时生效；首次执行时为空集，不报错）
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO synapseai_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO synapseai_app;

-- 未来由迁移账户创建的对象，自动授予应用账户
ALTER DEFAULT PRIVILEGES FOR ROLE synapseai_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO synapseai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE synapseai_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO synapseai_app;

-- 明确收回应用账户的结构修改能力（双保险）
REVOKE CREATE ON SCHEMA public FROM synapseai_app;

-- 验证输出
SELECT rolname, rolcanlogin
FROM pg_roles
WHERE rolname IN ('synapseai_migrator', 'synapseai_app')
ORDER BY rolname;
