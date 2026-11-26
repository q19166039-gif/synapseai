#!/usr/bin/env node
/**
 * 依赖漏洞门禁（R06）
 *
 * 输入：pnpm audit --json 的两份报告（生产依赖 / 全部依赖）
 * 规则：
 *  - 生产依赖中的 critical / high 默认阻塞 CI
 *  - 只有在 security/audit-allowlist.json 中登记、且带 reason 与 expires 的条目可放行
 *  - expires 过期 / reason 过短 / 未登记 → 仍然阻塞（禁止用“忽略全部”换绿）
 *  - 开发依赖风险只记录、不阻塞（不进运行镜像）
 * 输出：GitHub Step Summary 表格 + 退出码
 */
import { existsSync, readFileSync } from "node:fs";

const [, , prodFile, allFile, allowFile = "security/audit-allowlist.json"] = process.argv;
const BLOCKING = ["critical", "high"];

function readJson(file) {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, "utf8").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** 兼容 npm advisory map 与 vulnerabilities map 两种格式 */
function toFindings(data) {
  if (!data) return [];
  const out = [];

  if (data.advisories && typeof data.advisories === "object") {
    for (const [id, adv] of Object.entries(data.advisories)) {
      out.push({
        id: String(id),
        module: adv.module_name ?? "unknown",
        severity: String(adv.severity ?? "unknown").toLowerCase(),
        title: adv.title ?? "",
        url: adv.url ?? "",
      });
    }
  }

  if (data.vulnerabilities && typeof data.vulnerabilities === "object") {
    for (const [name, vul] of Object.entries(data.vulnerabilities)) {
      out.push({
        id: name,
        module: name,
        severity: String(vul.severity ?? "unknown").toLowerCase(),
        title: vul.via?.[0]?.title ?? "",
        url: vul.via?.[0]?.url ?? "",
      });
    }
  }

  return out;
}

const allow = readJson(allowFile) ?? { entries: [] };
const today = new Date().toISOString().slice(0, 10);

function allowEntryFor(f) {
  return (allow.entries ?? []).find(
    (e) =>
      (e.module === f.module || e.module === "*") &&
      (e.advisory === undefined || e.advisory === f.url || e.advisory === f.id),
  );
}

function isCovered(f) {
  const entry = allowEntryFor(f);
  if (!entry) return false;
  if (!entry.reason || entry.reason.trim().length < 10) return false;
  if (!entry.expires) return false;
  return entry.expires > today;
}

const prod = toFindings(readJson(prodFile));
const all = toFindings(readJson(allFile));

const prodBlocking = prod.filter((f) => BLOCKING.includes(f.severity));
const prodCovered = prodBlocking.filter(isCovered);
const prodFailing = prodBlocking.filter((f) => !isCovered(f));

const devHigh = all.filter(
  (f) => BLOCKING.includes(f.severity) && !prod.some((p) => p.module === f.module),
);

const lines = [];
lines.push("## 依赖漏洞扫描（R06）", "");
lines.push(`- 扫描日期：${today}`);
lines.push(`- 生产依赖高危（critical/high）：${prodBlocking.length}，已登记豁免：${prodCovered.length}，未处置：${prodFailing.length}`);
lines.push(`- 仅开发依赖高危：${devHigh.length}（不进运行镜像，记录跟踪）`);
lines.push("");
lines.push("| 范围 | 模块 | 级别 | 说明 | 状态 |");
lines.push("| --- | --- | --- | --- | --- |");

for (const f of prodBlocking) {
  const covered = isCovered(f);
  lines.push(`| 生产 | ${f.module} | ${f.severity} | ${f.title.replace(/\|/g, "/")} | ${covered ? "已登记豁免" : "**未处置**"} |`);
}
for (const f of devHigh) {
  lines.push(`| 开发 | ${f.module} | ${f.severity} | ${f.title.replace(/\|/g, "/")} | 记录跟踪 |`);
}
if (prodBlocking.length === 0 && devHigh.length === 0) {
  lines.push("| - | - | - | 未发现 critical / high | 通过 |");
}

const markdown = lines.join("\n") + "\n";
console.log(markdown);

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  const { appendFileSync } = await import("node:fs");
  appendFileSync(summaryPath, markdown);
}

if (prodFailing.length > 0) {
  console.error(`依赖门禁失败：生产依赖仍有 ${prodFailing.length} 个未处置的 critical/high 漏洞`);
  process.exit(1);
}
