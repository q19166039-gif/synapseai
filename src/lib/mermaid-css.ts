/**
 * Mermaid SVG 的 CSS 安全边界。
 *
 * 该文件保持为纯函数，便于单元测试；DOM 本身仍由 DOMPurify 处理。
 *
 * 允许：
 * - 内部片段引用 url(#id)，Mermaid 深色主题的 gradient 依赖它；
 * - Mermaid 命名空间 CSS 变量 var(--mermaid-*)，并只接受简单的安全 fallback。
 *
 * 拒绝：外部/数据 URL、CSS 转义、expression、@import、behavior/binding、
 * 非 Mermaid 变量、嵌套 var、以及 fallback 中的资源或声明分隔符。
 */

const SAFE_LOCAL_URL = /^#[-_A-Za-z0-9]+$/;
const SAFE_MERMAID_VAR_NAME = /^--mermaid-[a-z0-9-]+$/;
const SAFE_VAR_FALLBACK = /^[#A-Za-z0-9.,%+*/()"' \t_:!-]+$/;

function stripCssComments(value: string): string {
  return value.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** 从 openIndex（指向 "("）开始读取平衡的括号内容；遇到未闭合返回 null。 */
function readBalancedBody(value: string, openIndex: number): { body: string; end: number } | null {
  let depth = 0;
  let quote: string | null = null;
  for (let index = openIndex; index < value.length; index += 1) {
    const char = value[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth === 0) return { body: value.slice(openIndex + 1, index), end: index + 1 };
    }
  }
  return null;
}

function splitTopLevelComma(body: string): [string, string | null] {
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      return [body.slice(0, index), body.slice(index + 1)];
    }
  }
  return [body, null];
}

function isSafeVarBody(body: string): boolean {
  const [rawName, rawFallback] = splitTopLevelComma(body);
  if (!SAFE_MERMAID_VAR_NAME.test(rawName.trim())) return false;
  // 没有 fallback 的 Mermaid 变量可用于字体族等继承值，变量名已限定命名空间。
  if (rawFallback === null) return true;

  const fallback = rawFallback.trim();
  if (!fallback || fallback.includes("/*")) return false;
  if (/\burl\s*\(|\bvar\s*\(|expression\s*\(|javascript\s*:|behavior\s*:|binding\s*:|@import/i.test(fallback)) {
    return false;
  }
  return SAFE_VAR_FALLBACK.test(fallback);
}

function isSafeLocalUrl(rawTarget: string): boolean {
  let target = rawTarget.trim();
  const first = target[0];
  const last = target[target.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    target = target.slice(1, -1).trim();
  }
  return SAFE_LOCAL_URL.test(target);
}

/**
 * 返回 true 表示该 CSS 必须整段丢弃（保守降级为源码显示）。
 */
export function hasDangerousCss(value: string): boolean {
  const css = stripCssComments(value);

  // CSS 转义可以拼接出 url/expression 等关键字；Mermaid 生成样式不需要反斜杠。
  if (css.includes("\\")) return true;
  if (/expression\s*\(|@import|javascript\s*:|behavior\s*:|binding\s*:|-moz-binding/i.test(css)) return true;

  const urlCalls = (css.match(/\burl\s*\(/gi) ?? []).length;
  let checkedUrls = 0;
  for (const match of css.matchAll(/\burl\s*\(\s*([^)]*?)\s*\)/gi)) {
    checkedUrls += 1;
    if (!isSafeLocalUrl(match[1]!)) return true;
  }
  // 有 url( 但没有成对闭合，或存在嵌套/未匹配，直接拒绝。
  if (checkedUrls !== urlCalls) return true;

  const varCalls = (css.match(/\bvar\s*\(/gi) ?? []).length;
  let checkedVars = 0;
  for (const match of css.matchAll(/\bvar\s*\(/gi)) {
    const openIndex = (match.index ?? 0) + match[0].length - 1;
    const parsed = readBalancedBody(css, openIndex);
    if (!parsed || !isSafeVarBody(parsed.body)) return true;
    checkedVars += 1;
  }
  if (checkedVars !== varCalls) return true;

  return false;
}
