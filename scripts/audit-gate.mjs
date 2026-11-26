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

/** 读取并解析报告；任何异常都记为失败并返回 null */
function loadReport(file, label) {
  if (!file) {
    fail(`${label}报告路径未提供`);
    return null;
  }
  if (!existsSync(file)) {
    fail(`${label}报告不存在：${file}`);
    return null;
  }
  const raw = readFileSync(file, "utf8").trim();
  if (!raw) {
    fail(`${label}报告为空文件：${file}`);
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    fail(`${label}报告不是合法 JSON：${file}`);
    return null;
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
    const m = line.match(/^(PROD_EXIT|ALL_EXIT)=(-?\d+)$/);
    if (m) map[m[1]] = Number(m[2]);
  }
  if (!("PROD_EXIT" in map)) {
    fail("扫描状态文件缺少 PROD_EXIT");
    return null;
  }
  return map;
}

/** 0=无发现；1=有发现；其他=工具故障 */
function assertScanHealthy(code, label) {
  if (code === 0 || code === 1) return;
  fail(`${label}扫描工具异常退出（exit=${code}），按失败处理`);
}

function detectFormat(data, label) {
  if (!data || typeof data !== "object") {
    fail(`${label}报告结构不是对象`);
    return "invalid";
  }
  if (data.advisories && typeof data.advisories === "object") return "advisories";
  if (data.vulnerabilities && typeof data.vulnerabilities === "object") return "vulnerabilities";
  fail(`${label}报告结构无法识别（缺少 advisories / vulnerabilities）`);
  return "invalid";
}

function toFindings(data, format) {
  const out = [];
  if (format === "advisories") {
    for (const [id, adv] of Object.entries(data.advisories)) {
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
      const via = Array.isArray(vul.via) ? vul.via.find((v) => typeof v === "object") : undefined;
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
if (prodData) {
  const fmt = detectFormat(prodData, "生产依赖");
  if (fmt !== "invalid") prodFindings = toFindings(prodData, fmt);
}
if (allData) {
  const fmt = detectFormat(allData, "全部依赖");
  if (fmt !== "invalid") allFindings = toFindings(allData, fmt);
}
if (status) {
  assertScanHealthy(status.PROD_EXIT, "生产依赖");
  if ("ALL_EXIT" in status) assertScanHealthy(status.ALL_EXIT, "全部依赖");
}

const allowEntries = loadAllowlist(opts.allow);
const validEntries = [];
for (const entry of allowEntries) {
  const pkg = String(entry.module ?? entry.package ?? "");
  const problems = [];
  if (!pkg) problems.push("缺少 module/package");
  if (pkg.includes("*")) problems.push("禁止通配符豁免");
  if (!entry.reason || String(entry.reason).trim().length < 10) problems.push("reason 不足 10 字");
  if (!entry.expires) problems.push("缺少 expires");
  else if (String(entry.expires) <= today) problems.push("expires 已过期");
  if (problems.length > 0) {
    fail(`豁免条目无效（${pkg || "未命名"}）：${problems.join("、")}`);
    continue;
  }
  validEntries.push({ module: pkg, advisory: entry.advisory ? String(entry.advisory) : "" });
}

function isCovered(finding) {
  return validEntries.some((entry) => {
    if (entry.module !== finding.module) return false;
    if (!entry.advisory) return true;
    return entry.advisory === finding.id || entry.advisory === finding.url;
  });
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
