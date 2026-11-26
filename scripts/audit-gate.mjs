#!/usr/bin/env node
/**
 * 依赖漏洞门禁（R06 + R13 fail-closed）
 *
 * 设计原则：任何"无法确认安全"的情况都必须失败，而不是放行。
 *
 * 失败（exit 1）：
 *   - 报告文件缺失 / 为空 / 非法 JSON / 结构无法识别
 *   - 扫描工具自身故障（pnpm audit 返回非 0/1 的退出码，或状态文件缺失）
 *   - 生产依赖存在未处置的 critical/high
 *   - 豁免条目缺 reason / reason 过短 / 缺 expires / expires 已过期
 *   - 豁免使用通配符（module 为 * 或含 *）
 *
 * 通过（exit 0）：
 *   - 合法报告且无 critical/high
 *   - 合法报告中的 critical/high 全部被精确、未过期的豁免覆盖
 *
 * 注意：pnpm audit 发现漏洞时退出码为 1（属于"有发现"，不是工具故障）；
 * 其他非零退出码（网络/registry/解析问题）视为工具故障，直接失败。
 */
import { existsSync, readFileSync, appendFileSync } from "node:fs";

const args = process.argv.slice(2);
const opts = { prod: null, all: null, status: null, allow: "security/audit-allowlist.json" };

for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (!key.startsWith("--")) usage(`未知参数: ${key}`);
  const name = key.slice(2);
  if (!(name in opts)) usage(`未知选项: ${key}`);
  opts[name] = args[i + 1];
  i += 1;
}

function usage(msg) {
  console.error(`依赖门禁配置错误：${msg}`);
  console.error("用法: audit-gate.mjs --prod <json> --all <json> --status <file> [--allow <json>]");
  process.exit(1);
}

const failures = [];
function fail(reason) {
  failures.push(reason);
}

/** 读取并解析报告；任何异常都记为失败并返回 undefined（null 是合法 JSON 值，要交给结构校验去拒绝） */
function loadReport(file, label) {
  if (!file) {
    fail(`${label}报告路径未提供`);
    return undefined;
  }
  if (!existsSync(file)) {
    fail(`${label}报告不存在：${file}`);
    return undefined;
  }
  const raw = readFileSync(file, "utf8").trim();
  if (!raw) {
    fail(`${label}报告为空文件：${file}`);
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    fail(`${label}报告不是合法 JSON：${file}`);
    return undefined;
  }
}

/** 读取扫描状态（工具退出码），任何异常都失败 */
function loadStatus(file) {
  if (!file || !existsSync(file)) {
    fail("缺少扫描状态文件，无法区分“发现漏洞”与“扫描工具故障”");
    return null;
  }
  const raw = readFileSync(file, "utf8");
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^(PROD_EXIT|ALL_EXIT)=(-?\d+)$/);
    if (!m) {
      // 状态文件里出现无法解析的行（例如被截断、被追加了别的输出）都不能信任
      fail(`扫描状态文件包含非法行：${line.slice(0, 40)}`);
      return null;
    }
    if (m[1] in map) {
      fail(`扫描状态文件重复定义 ${m[1]}`);
      return null;
    }
    map[m[1]] = Number(m[2]);
  }
  for (const key of ["PROD_EXIT", "ALL_EXIT"]) {
    if (!(key in map)) {
      fail(`扫描状态文件缺少 ${key}（两种范围都必须有退出码，不能只跑一半）`);
      return null;
    }
  }
  return map;
}

/** 0=无发现；1=有发现；其他=工具故障 */
function assertScanHealthy(code, label) {
  if (code === 0 || code === 1) return;
  fail(`${label}扫描工具异常退出（exit=${code}），按失败处理`);
}

const SEVERITIES = new Set(["critical", "high", "moderate", "medium", "low", "info"]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function detectFormat(data, label) {
  // null / 数组 / 标量 / 空对象一律不认：扫描工具崩溃或输出被替换时不能静默通过
  if (!isPlainObject(data)) {
    fail(`${label}报告结构非法（必须是 JSON 对象，不能是 null / 数组 / 标量）`);
    return "invalid";
  }
  if ("advisories" in data && !isPlainObject(data.advisories)) {
    fail(`${label}报告的 advisories 必须是对象（不能是 null / 数组）`);
    return "invalid";
  }
  if ("vulnerabilities" in data && !isPlainObject(data.vulnerabilities)) {
    fail(`${label}报告的 vulnerabilities 必须是对象（不能是 null / 数组）`);
    return "invalid";
  }
  if (isPlainObject(data.advisories) || isPlainObject(data.vulnerabilities)) {
    return "advisories" in data ? "advisories" : "vulnerabilities";
  }
  fail(`${label}报告结构无法识别（缺少 advisories / vulnerabilities 对象）`);
  return "invalid";
}

function toFindings(data, format) {
  const out = [];
  if (format === "advisories") {
    for (const [id, adv] of Object.entries(data.advisories)) {
      if (!isPlainObject(adv)) {
        out.push({ id: String(id), module: "unknown", severity: "invalid", title: "", url: "" });
        continue;
      }
      out.push({
        id: String(id),
        module: String(adv.module_name ?? "unknown"),
        severity: String(adv.severity ?? "unknown").toLowerCase(),
        title: String(adv.title ?? ""),
        url: String(adv.url ?? ""),
      });
    }
  }
  if (format === "vulnerabilities") {
    for (const [name, vul] of Object.entries(data.vulnerabilities)) {
      if (!isPlainObject(vul)) {
        out.push({ id: String(name), module: String(name), severity: "invalid", title: "", url: "" });
        continue;
      }
      const via = Array.isArray(vul.via) ? vul.via.find((v) => isPlainObject(v)) : undefined;
      out.push({
        id: String(vul.id ?? name),
        module: String(name),
        severity: String(vul.severity ?? "unknown").toLowerCase(),
        title: String(via?.title ?? ""),
        url: String(via?.url ?? ""),
      });
    }
  }
  return out;
}

function loadAllowlist(file) {
  if (!existsSync(file)) {
    fail(`豁免清单不存在：${file}`);
    return [];
  }
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(data.entries)) {
      fail("豁免清单结构非法（entries 必须是数组）");
      return [];
    }
    return data.entries;
  } catch {
    fail(`豁免清单不是合法 JSON：${file}`);
    return [];
  }
}

const BLOCKING = new Set(["critical", "high"]);
const today = new Date().toISOString().slice(0, 10);

const status = loadStatus(opts.status);
const prodData = loadReport(opts.prod, "生产依赖");
const allData = loadReport(opts.all, "全部依赖");

let prodFindings = [];
let allFindings = [];
if (prodData !== undefined) {
  const fmt = detectFormat(prodData, "生产依赖");
  if (fmt !== "invalid") prodFindings = toFindings(prodData, fmt);
}
if (allData !== undefined) {
  const fmt = detectFormat(allData, "全部依赖");
  if (fmt !== "invalid") allFindings = toFindings(allData, fmt);
}
if (status) {
  assertScanHealthy(status.PROD_EXIT, "生产依赖");
  assertScanHealthy(status.ALL_EXIT, "全部依赖");
}

// 未知严重等级不能当"不是 high"放过去：级别字段损坏/新增枚举时必须人工确认
for (const finding of [...prodFindings, ...allFindings]) {
  if (!SEVERITIES.has(finding.severity)) {
    fail(`发现未知漏洞等级（${finding.module} severity=${finding.severity}），拒绝静默忽略`);
  }
}

const allowEntries = loadAllowlist(opts.allow);
const validEntries = [];
for (const entry of allowEntries) {
  const pkg = String(entry.module ?? entry.package ?? "");
  const problems = [];
  if (!pkg) problems.push("缺少 module/package");
  if (pkg.includes("*")) problems.push("禁止通配符豁免");
  // 豁免必须精确到 advisory ID 或 URL：整包豁免会顺带放过未来该包的所有新漏洞
  const advisory = entry.advisory ? String(entry.advisory).trim() : "";
  if (!advisory) problems.push("缺少 advisory（必须精确到 advisory ID 或 URL，禁止整包豁免）");
  if (!entry.reason || String(entry.reason).trim().length < 10) problems.push("reason 不足 10 字");
  if (!entry.expires) problems.push("缺少 expires");
  else if (String(entry.expires) <= today) problems.push("expires 已过期");
  if (problems.length > 0) {
    fail(`豁免条目无效（${pkg || "未命名"}）：${problems.join("、")}`);
    continue;
  }
  validEntries.push({ module: pkg, advisory });
}

function isCovered(finding) {
  return validEntries.some(
    (entry) => entry.module === finding.module && (entry.advisory === finding.id || entry.advisory === finding.url),
  );
}

const prodBlocking = prodFindings.filter((f) => BLOCKING.has(f.severity));
const covered = prodBlocking.filter(isCovered);
const uncovered = prodBlocking.filter((f) => !isCovered(f));
for (const f of uncovered) {
  fail(`生产依赖未处置漏洞：${f.module} ${f.severity} ${f.title.slice(0, 80)}`);
}

const devBlocking = allFindings.filter(
  (f) => BLOCKING.has(f.severity) && !prodFindings.some((p) => p.module === f.module),
);

const lines = [
  "## 依赖漏洞扫描（R06 / R13 fail-closed）",
  "",
  `- 扫描日期：${today}`,
  `- 生产依赖 critical/high：${prodBlocking.length}，精确豁免：${covered.length}，未处置：${uncovered.length}`,
  `- 仅开发依赖 critical/high：${devBlocking.length}（不进运行镜像，记录跟踪）`,
  `- 门禁结果：${failures.length === 0 ? "通过" : "**失败**"}`,
  "",
  "| 范围 | 模块 | 级别 | 说明 | 状态 |",
  "| --- | --- | --- | --- | --- |",
];
for (const f of prodBlocking) {
  lines.push(
    `| 生产 | ${f.module} | ${f.severity} | ${f.title.replace(/\|/g, "/")} | ${isCovered(f) ? "精确豁免" : "**未处置**"} |`,
  );
}
for (const f of devBlocking) {
  lines.push(`| 开发 | ${f.module} | ${f.severity} | ${f.title.replace(/\|/g, "/")} | 记录跟踪 |`);
}
if (prodBlocking.length === 0 && devBlocking.length === 0) {
  lines.push("| - | - | - | 未发现 critical / high | 通过 |");
}
if (failures.length > 0) {
  lines.push("", "### 失败原因", "");
  for (const reason of failures) lines.push(`- ${reason}`);
}

const markdown = `${lines.join("\n")}\n`;
console.log(markdown);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);

if (failures.length > 0) {
  console.error(`依赖门禁失败（${failures.length} 项）：`);
  for (const reason of failures) console.error(` - ${reason}`);
  process.exit(1);
}
