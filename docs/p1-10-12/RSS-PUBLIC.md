# RSS 与公开站点

## 可见性

公开内容必须同时满足：

- `status = PUBLISHED`
- `publishedAt != null` 且 `publishedAt <= now`

草稿、归档、未来定时文章不会进入：

- 公开列表、文章详情、分类/标签页
- 中文检索
- sitemap
- RSS

## RSS

`GET /rss.xml`：

- `Content-Type: application/rss+xml; charset=utf-8`
- `Cache-Control: public, max-age=300, s-maxage=300`
- RSS 2.0，含 `atom:link rel="self"`
- `listPublicFeedPosts` 最多取 40 条，按 `publishedAt` 倒序
- 只取标题、slug、摘要、发布时间、更新时间、分类名，不加载正文
- 空库返回合法空 Feed，不返回 404

生成器 `src/lib/rss.ts`：

- 转义 `& < > " '`
- 清除 XML 1.0 不允许的控制字符，保留 `\t \n \r`
- 日期用 RFC 822 / `toUTCString`
- 不负责可见性判断，调用方必须先过滤

## 公开站点收尾

- 根元数据增加 `alternates.types` RSS。
- Footer 增加 RSS 链接。
- 新增 `src/app/icon.svg`，浏览器图标不再 404。
- 404 页增加站点头部/页脚与“浏览文章”入口。
- `middleware` 不对 `rss.xml`、`sitemap.xml` 设置 `no-store`，允许缓存。

## 验证

- 单元测试覆盖 XML 转义、空 Feed、日期、自链接。
- 集成测试覆盖只返回 PUBLISHED 且已到发布时间的文章，不含草稿/归档/未来文章。
- Playwright 覆盖 `/rss.xml` 200、`application/rss+xml`、`<rss version="2.0">`、不含 `DRAFT`/`ARCHIVED`。
- 生产 `/rss.xml` 当前仍 404；本批次部署后才可用。
