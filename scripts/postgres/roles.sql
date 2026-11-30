-- 数据库角色与权限分离（P1-03 / R08 收敛版）
--
-- 目标：
--   synapseai_migrator：具备 DDL 权限，仅用于执行迁移（一次性任务）
--   synapseai_app     ：只拥有必要业务表的 DML 权限；审计表只读+追加
--   public schema 的 CREATE 权限从 PUBLIC 收回
--
-- 与旧版的差异（R08 整改）：
--   1. 不再对 public schema 全部表做无差别 GRANT，改为逐表授权
--   2. audit_logs 只允许 SELECT / INSERT，明确 REVOKE UPDATE / DELETE / TRUNCATE
--   3. _prisma_migrations 不授予应用账户任何权限，并显式 REVOKE
--   4. 取消 ALTER DEFAULT PRIVILEGES（否则未来新增表会自动获得全部 DML 权限）
--   5. 先 REVOKE 再 GRANT：PostgreSQL 权限是叠加的，只改新授权无法收回历史权限
--
-- 执行方式（psql，需超级用户连接；密码由调用方通过受保护的 SQL 文件/标准输入传入，
-- 不进入命令行参数、日志或 shell trace）：
--   psql -v ON_ERROR_STOP=1 -f <渲染后的 SQL>
--
-- 幂等：可重复执行，建议在「新建库 → 初始化角色」与「迁移完成 → 补逐表授权」各执行一次
-- （未建表时逐表授权自动跳过，建表后再次执行即完成授权）。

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

-- 数据库级连接权限：先收回，再按需授予
--   迁移账户需要 CREATE on database：Prisma 迁移脚本首句为
--   `CREATE SCHEMA IF NOT EXISTS "public"`，PostgreSQL 会在该语句上校验数据库级
--   CREATE 权限（即使 schema 已存在），缺少该权限会导致 42501 迁移失败。
--   应用账户只给 CONNECT，不给任何建库/建 schema 能力。
REVOKE ALL ON DATABASE :"db" FROM synapseai_app;
REVOKE ALL ON DATABASE :"db" FROM synapseai_migrator;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE :"db" TO synapseai_migrator;
GRANT CONNECT ON DATABASE :"db" TO synapseai_app;

-- schema 级权限
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM synapseai_app;
GRANT USAGE, CREATE ON SCHEMA public TO synapseai_migrator;
GRANT USAGE ON SCHEMA public TO synapseai_app;

-- 先清空应用账户在 public 下所有对象上的历史权限（关键：权限叠加）
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM synapseai_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM synapseai_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM synapseai_app;

-- 取消会把未来新表自动授权给应用账户的默认权限
ALTER DEFAULT PRIVILEGES FOR ROLE synapseai_migrator IN SCHEMA public
  REVOKE ALL ON TABLES FROM synapseai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE synapseai_migrator IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM synapseai_app;

-- 逐表授权：业务表允许完整 DML（应用需要创建/更新/删除业务数据）
--   使用 DO 块 + to_regclass 判断，使本脚本可在迁移前（只建角色/schema 权限）与
--   迁移后（补逐表授权）各执行一次，且完全幂等（R09 要求：新建库流程可重复执行）
DO $$
DECLARE
  t text;
  business_tables text[] := ARRAY['users', 'sessions', 'posts', 'categories', 'tags', 'post_tags', 'login_attempts', 'courses', 'course_sections', 'lessons', 'exercises', 'exercise_choices', 'lesson_exercises'];
  mutable_learning_tables text[] := ARRAY['learning_progress', 'wrong_answers'];
  append_only_learning_tables text[] := ARRAY['exercise_attempts'];
BEGIN
  FOREACH t IN ARRAY business_tables LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM synapseai_app', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO synapseai_app', t);
    END IF;
  END LOOP;

  -- 学习进度与错题：可读、可新增、可更新；不授予 DELETE。
  -- 用户删除时的级联由数据库外键在表所有者权限下完成，应用账户不需要 DELETE。
  FOREACH t IN ARRAY mutable_learning_tables LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM synapseai_app', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO synapseai_app', t);
    END IF;
  END LOOP;

  -- 答题记录：只允许追加与读取，明确禁止 UPDATE/DELETE，保证历史快照不可变。
  FOREACH t IN ARRAY append_only_learning_tables LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM synapseai_app', t);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO synapseai_app', t);
    END IF;
  END LOOP;

  -- 审计表：只读 + 追加；禁止修改、删除、清空
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.audit_logs FROM synapseai_app';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public.audit_logs TO synapseai_app';
  END IF;

  -- 迁移记录表：应用账户不得读写（防篡改）
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public._prisma_migrations FROM synapseai_app';
  END IF;
END $$;

-- 明确收回应用账户的结构修改能力（双保险）
REVOKE CREATE ON SCHEMA public FROM synapseai_app;

-- 序列权限：当前 schema 使用 uuid，无序列依赖；如后续引入序列，必须在此显式授权

-- 验证输出
SELECT rolname, rolcanlogin
FROM pg_roles
WHERE rolname IN ('synapseai_migrator', 'synapseai_app')
ORDER BY rolname;

-- 输出应用账户逐表权限，便于 CI 断言（不泄露口令）
SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE grantee = 'synapseai_app' AND table_schema = 'public'
GROUP BY table_name
ORDER BY table_name;
