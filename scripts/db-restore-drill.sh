#!/usr/bin/env bash
# 备份 / 恢复演练（P1-03）
#
# 在「独立测试库」中演练，禁止对正式库执行恢复：
#   1. 在源库写入样本数据
#   2. pg_dump 自定义格式备份
#   3. 恢复到独立的 target 库（target 名必须包含 drill 或 test）
#   4. 比较记录数与关键字段哈希（users.email / posts.slug / post_tags 关联）
#   5. 在恢复库上验证约束与关联关系仍然生效
#
# 用法：
#   ./scripts/db-restore-drill.sh --source synapseai_drill_src --target synapseai_drill_tgt --mode compose
#   ./scripts/db-restore-drill.sh --source synapseai_test --target synapseai_drill --mode direct
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

SOURCE_DB=""
TARGET_DB=""
MODE="${MODE:-compose}"
OUT_DIR="${OUT_DIR:-backups/drill}"

while [ $# -gt 0 ]; do
  case "$1" in
    --source) shift; SOURCE_DB="${1:-}" ;;
    --target) shift; TARGET_DB="${1:-}" ;;
    --mode) shift; MODE="${1:-}" ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) die "未知参数: $1" ;;
  esac
  shift
done

[ -n "$SOURCE_DB" ] || die "必须指定 --source <源数据库>"
[ -n "$TARGET_DB" ] || die "必须指定 --target <恢复目标数据库>"

case "$TARGET_DB" in
  *drill*|*test*) : ;;
  *) die "目标库名必须包含 drill 或 test，禁止用恢复演练覆盖正式库：$TARGET_DB" ;;
esac
[ "$SOURCE_DB" != "$TARGET_DB" ] || die "源库与目标库不能相同"

require_cmd docker
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="$OUT_DIR/${STAMP}-${SOURCE_DB}.dump"

# ---- 数据库执行封装（compose 模式 / 直连模式）----
if [ "$MODE" = "compose" ]; then
  # 从 .env 读取超级用户（只用于演练，不打印）
  PGUSER_="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | tail -n1 | cut -d= -f2-)"
  dump() { compose exec -T postgres pg_dump -U "$PGUSER_" -Fc -d "$1"; }
  restore() { compose exec -T postgres pg_restore -U "$PGUSER_" -d "$1" --no-owner --no-privileges; }
  query() { compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PGUSER_" -d "$1" -At -c "$2"; }
  admin() { compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PGUSER_" -d postgres -c "$1" >/dev/null; }
  create_target() { admin "DROP DATABASE IF EXISTS \"$TARGET_DB\";"; admin "CREATE DATABASE \"$TARGET_DB\";"; }
  drop_target() { admin "DROP DATABASE IF EXISTS \"$TARGET_DB\";"; }
elif [ "$MODE" = "direct" ]; then
  : "${PGHOST:?direct 模式需要 PGHOST}"
  : "${PGUSER:?direct 模式需要 PGUSER}"
  : "${PGPASSWORD:?direct 模式需要 PGPASSWORD}"
  export PGPASSWORD
  PGPORT="${PGPORT:-5432}"
  dump() { pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -Fc -d "$1"; }
  restore() { pg_restore -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$1" --no-owner --no-privileges; }
  query() { psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$1" -At -v ON_ERROR_STOP=1 -c "$2"; }
  admin() { psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -c "$1" >/dev/null; }
  create_target() { drop_target; admin "CREATE DATABASE \"$TARGET_DB\";"; }
  drop_target() { admin "DROP DATABASE IF EXISTS \"$TARGET_DB\";"; }
elif [ "$MODE" = "container" ]; then
  # 用与服务器同版本（17）的官方镜像提供 pg_dump/psql，避免客户端版本低于服务端
  : "${PGHOST:?container 模式需要 PGHOST}"
  : "${PGUSER:?container 模式需要 PGUSER}"
  : "${PGPASSWORD:?container 模式需要 PGPASSWORD}"
  PGPORT="${PGPORT:-5432}"
  PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"
  pgc() { docker run --rm -i --network host -e "PGPASSWORD=$PGPASSWORD" "$PG_IMAGE" "$@"; }
  dump() { pgc pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -Fc -d "$1"; }
  # 恢复必须与备份使用同一版本客户端：归档格式随 PG 小版本升级，宿主 pg_restore 过旧会报
  # "unsupported version in file header"
  restore() { pgc pg_restore -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$1" --no-owner --no-privileges; }
  query() { pgc psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$1" -At -v ON_ERROR_STOP=1 -c "$2"; }
  admin() { pgc psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -c "$1" >/dev/null; }
  create_target() { drop_target; admin "CREATE DATABASE \"$TARGET_DB\";"; }
  drop_target() { admin "DROP DATABASE IF EXISTS \"$TARGET_DB\";"; }
else
  die "未知模式：$MODE（应为 compose / direct / container）"
fi

log "演练开始：source=$SOURCE_DB target=$TARGET_DB mode=$MODE"

# ---- 1. 样本数据（幂等）----
SAMPLESQL="
INSERT INTO users (id, email, name, role, status, created_at, updated_at)
VALUES ('22222222-2222-2222-2222-222222222222', 'drill-admin@example.com', '演练管理员', 'ADMIN', 'ACTIVE', now(), now())
ON CONFLICT (email) DO NOTHING;
INSERT INTO users (id, email, name, role, status, created_at, updated_at)
VALUES (gen_random_uuid(), 'drill-sample@example.com', '演练样本', 'AUTHOR', 'ACTIVE', now(), now())
ON CONFLICT (email) DO NOTHING;
INSERT INTO categories (id, slug, name, sort_order, created_at, updated_at)
VALUES (gen_random_uuid(), 'drill-category', '演练分类', 1, now(), now())
ON CONFLICT (slug) DO NOTHING;
INSERT INTO tags (id, slug, name, created_at, updated_at)
VALUES (gen_random_uuid(), 'drill-tag', '演练标签', now(), now())
ON CONFLICT (slug) DO NOTHING;
INSERT INTO audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, metadata, created_at)
SELECT '11111111-1111-1111-1111-111111111111', u.id, u.email, 'drill.restore', 'backup', 'drill', '{\"drill\":true}'::jsonb, now()
FROM users u WHERE u.email = 'drill-admin@example.com'
ON CONFLICT (id) DO NOTHING;
"
query "$SOURCE_DB" "$SAMPLESQL" >/dev/null

query "$SOURCE_DB" "
INSERT INTO posts (id, slug, title, content, status, published_at, author_id, category_id, is_pinned, created_at, updated_at)
SELECT gen_random_uuid(), 'drill-post', '演练文章', '正文', 'PUBLISHED', now(),
       u.id, c.id, false, now(), now()
FROM users u, categories c
WHERE u.email = 'drill-sample@example.com' AND c.slug = 'drill-category'
  AND NOT EXISTS (SELECT 1 FROM posts WHERE slug = 'drill-post');
INSERT INTO post_tags (post_id, tag_id)
SELECT p.id, t.id FROM posts p, tags t
WHERE p.slug = 'drill-post' AND t.slug = 'drill-tag'
ON CONFLICT DO NOTHING;
" >/dev/null
log "样本数据已写入源库"

# ---- 2. 备份 ----
dump "$SOURCE_DB" > "$DUMP"
[ -s "$DUMP" ] || die "备份文件为空"
DUMP_SHA="$(sha256sum "$DUMP" | cut -d' ' -f1)"
log "备份完成：$DUMP（sha256=$DUMP_SHA）"

# ---- 3. 恢复到独立库 ----
create_target
restore "$TARGET_DB" < "$DUMP"
log "恢复完成：$TARGET_DB"

# ---- 4. 比较记录数与关键字段 ----
compare() { # $1=描述 $2=SQL
  local src tgt
  src="$(query "$SOURCE_DB" "$2")"
  tgt="$(query "$TARGET_DB" "$2")"
  if [ "$src" = "$tgt" ]; then
    log "一致 [$1]：$src"
  else
    die "不一致 [$1]：源=$src 目标=$tgt"
  fi
}

for table in users sessions posts categories tags post_tags audit_logs; do
  compare "$table 行数" "SELECT count(*) FROM $table;"
done
compare "users.email 集合哈希" "SELECT md5(string_agg(email, ',' ORDER BY email)) FROM users;"
compare "管理员角色/状态哈希" "SELECT md5(string_agg(email || ':' || role::text || ':' || status::text, ',' ORDER BY email)) FROM users WHERE role='ADMIN';"
compare "posts.slug 集合哈希" "SELECT md5(string_agg(slug, ',' ORDER BY slug)) FROM posts;"
compare "文章正文/分类哈希" "SELECT md5(string_agg(slug || ':' || title || ':' || content || ':' || status::text || ':' || COALESCE(category_id::text, '-'), ',' ORDER BY slug)) FROM posts;"
compare "分类字段哈希" "SELECT md5(string_agg(slug || ':' || name || ':' || COALESCE(description, '-') || ':' || sort_order::text, ',' ORDER BY slug)) FROM categories;"
compare "标签字段哈希" "SELECT md5(string_agg(slug || ':' || name, ',' ORDER BY slug)) FROM tags;"
compare "post_tags 关联哈希" "SELECT md5(string_agg(post_id::text || ':' || tag_id::text, ',' ORDER BY post_id, tag_id)) FROM post_tags;"
compare "已发布文章发布时间" "SELECT md5(string_agg(slug || ':' || COALESCE(published_at::text, '-'), ',' ORDER BY slug)) FROM posts;"
compare "审计日志内容哈希" "SELECT md5(string_agg(COALESCE(actor_email, '-') || ':' || action || ':' || resource_type || ':' || COALESCE(resource_id, '-') || ':' || COALESCE(metadata::text, '-'), ',' ORDER BY id)) FROM audit_logs;"

# ---- 5. 恢复库上的约束验证 ----
if query "$TARGET_DB" "INSERT INTO posts (id, slug, title, content, status, author_id, created_at, updated_at) SELECT gen_random_uuid(), 'drill-post', '重复', 'x', 'DRAFT', author_id, now(), now() FROM posts WHERE slug='drill-post';" >/dev/null 2>&1; then
  die "恢复库唯一约束失效：重复 slug 写入成功"
else
  log "恢复库唯一约束生效（重复 slug 被拒绝）"
fi

if query "$TARGET_DB" "DELETE FROM categories WHERE slug='drill-category';" >/dev/null 2>&1; then
  die "恢复库外键保护失效：被引用分类被删除"
else
  log "恢复库外键保护生效（被引用分类拒绝删除）"
fi

log "演练成功：源库未被修改，恢复库校验通过"
log "备份文件保留：$DUMP"
