# 数据库说明

## 目标形态（第一阶段未建表）

| 表 | 说明 |
|---|---|
| `users` | 管理员账户（后续阶段） |
| `sessions` | 会话 |
| `posts` | 文章（DRAFT / PUBLISHED / ARCHIVED） |
| `categories` | 分类 |
| `tags` | 标签 |
| `post_tags` | 文章-标签关联 |
| `audit_logs` | 操作日志 |

## 约束原则

- 稳定主键 + 明确外键；`slug` 唯一约束；时间统一 UTC。
- 创建/更新/发布时间分开存储；多表写入使用事务。
- 迁移文件必须进入仓库；正式环境禁止破坏性重置（`migrate reset` 禁用）。

## 当前状态

`prisma/schema.prisma` 仅有 datasource 与 generator，**未定义任何业务模型**；按 P1-02 指令“不得提前创建正式业务数据表”。

## 连接与访问控制

- 连接串只存在于服务器 `.env`（600），不进仓库。
- PostgreSQL 不发布宿主机端口，仅 compose 网络内可达。
- 测试与正式库分离；初始化脚本不使用固定生产管理员密码。
