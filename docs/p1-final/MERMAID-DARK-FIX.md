# F1 深色主题 Mermaid 可读性修复（P1-FINAL）

## 结论

- 浅色/深色主题下的 Mermaid 图节点背景、文字、边框、连线和箭头均可读。
- 不关闭 DOMPurify，不降低 `securityLevel`，不恢复 `foreignObject`、事件属性、危险链接或外部资源。
- 不扩大 CSP；不引入新依赖；编辑器预览与公开文章继续使用同一 `sanitizeMermaidSvg`。
- 修复失败时仍保留源码降级显示。

## 根因（复现后的精确结论）

原逻辑把所有 `url(...)` 和 `var(...)` 都视为危险 CSS：

```ts
/url\s*\(|expression\s*\(|@import|javascript:|behavior\s*:|binding\s*:|var\s*\(/i
```

Mermaid 12.3.0 的深色主题会生成内部渐变引用，例如：

```css
#m1 .node rect { stroke: url(#m1-gradient); }
```

该 `url` 是 **SVG 内部片段引用**，不是外部资源。原正则命中后把整个 `<style>` 移除，节点和文字回落到 SVG 默认黑色，造成深色主题黑块/黑字。

同时，部分 Mermaid 图形会输出 `var(--mermaid-font-family)` 或
`var(--mermaid-usecase-font-size, 12px)`。这类变量属于 Mermaid 命名空间，也不能用简单“删除 var 检查”处理。

## 修复

新增纯函数模块 `src/lib/mermaid-css.ts`，由 `article-enhancers.tsx` 调用：

- 允许 `url(#fragment)`，但只允许 `#` 开头的内部片段，且 ID 字符集受限。
- 允许 `var(--mermaid-*)`：
  - 变量名必须匹配 `--mermaid-[a-z0-9-]+`；
  - fallback 只允许颜色/长度/字体等简单安全字符，不允许 `url(`、嵌套 `var(`、`expression`、声明分隔符或注释。
- 仍拒绝：
  - 外部、协议相对、`data:`、`javascript:` URL；
  - `expression(`、`@import`、`behavior:`、`binding:`、`-moz-binding`；
  - CSS 反斜杠转义（阻断 `u\72l(...)` 一类的关键字拼接）；
  - 未闭合的 `url(` / `var(`；
  - 非 Mermaid 命名空间变量。

修复仍采用“整段 style 不安全则丢弃并显示源码”的保守策略，不尝试逐条修复未知 CSS，避免扩大信任边界。

## 测试

- `tests/unit/mermaid-css.test.ts`：6 组纯函数安全回归，覆盖内部 gradient、Mermaid 变量、外部/data/协议相对 URL、危险 fallback、CSS 转义、未闭合函数。
- `e2e/mermaid-readable.spec.ts`：
  - 浅色公开文章；
  - 初始加载即深色；
  - 浅→深→浅及快速切换；
  - 4 张 Mermaid 图同时存在；
  - 编辑器实时预览浅/深色；
  - 移动端 390×844 深色；
  - 校验 computed style：文字/节点对比度、节点边框、连线、箭头 marker，不只看 `<svg>` 是否存在。
- `playwright.mermaid.config.ts`：Chromium / Firefox / WebKit 三浏览器。
- 现有恶意 Mermaid、CSP、Markdown 与完整 E2E 继续执行。

## 截图

`docs/p1-final/screenshots/`：

- `public-light.png`
- `public-dark.png`
- `public-dark-toggle.png`
- `multiple-dark.png`
- `multiple-light.png`
- `editor-light.png`
- `editor-dark.png`
- `mobile-dark.png`

## 安全边界说明

- DOMPurify 的 SVG profile、禁止标签与属性保持不变。
- 只放宽了 Mermaid 生成的 `style` 内容判定，没有放宽 SVG 结构或 URI 属性。
- 内部 `url(#id)` 只能引用同一 SVG 内的图形；`href`/`xlink:href`/`src` 仍在禁止列表。
- 外部资源、事件属性、脚本、`foreignObject` 仍全部阻断。
- CSP 不变，未新增内联脚本或网络来源。


## 本地验证（2026-11-29）

| 检查 | 结果 |
| --- | --- |
| `tsc --noEmit` | 通过 |
| `eslint .` | 通过 |
| `next build` | 通过 |
| 单元测试 | 105 / 105 通过（`mermaid-css` 6 / 6） |
| PostgreSQL 集成测试 | 60 / 60 通过（独立空测试库） |
| 完整 Playwright E2E | 55 / 55 通过 |
| Mermaid 三浏览器专项 | 18 / 18 通过（Chromium / Firefox / WebKit 各 6） |

完整 E2E 与专项测试均使用真实 PostgreSQL、真实登录和真实浏览器；专项测试会校验 computed style，而不是只检查 SVG 节点存在。
