/**
 * 依赖门禁（scripts/audit-gate.mjs）行为测试（R13）
 *
 * 覆盖 fail-closed 的全部关键分支：缺报告、空文件、非法 JSON、工具故障、
 * 结构不支持、无漏洞通过、未处置高危失败、精确未过期豁免通过、过期豁免失败、
 * 通配符豁免失败。
 *
 * 用真实子进程执行脚本，验证的是退出码与 stderr，而不是内部函数。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const GATE = join(process.cwd(), "scripts", "audit-gate.mjs");
const dir = mkdtempSync(join(tmpdir(), "audit-gate-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

let counter = 0;
function file(content: string) {
  counter += 1;
  const path = join(dir, `f${counter}.json`);
  writeFileSync(path, content, "utf8");
  return path;
}

function run({ prod, all, status, allow }: { prod: string; all: string; status: string; allow: string }) {
  try {
    execFileSync(process.execPath, [GATE, "--prod", prod, "--all", all, "--status", status, "--allow", allow], {
      stdio: "pipe",
    });
    return { code: 0, stderr: "" };
  } catch (error) {
    const e = error as { status?: number; stderr?: unknown };
    return { code: e.status ?? 1, stderr: String(e.stderr ?? "") };
  }
}

const cleanReport = JSON.stringify({ advisories: {}, vulnerabilities: {} });
const highReport = JSON.stringify({
  advisories: {
    "1234": { module_name: "left-package", severity: "high", title: "示例高危", url: "https://example.test/adv/1234" },
  },
});
const okStatus = "PROD_EXIT=0\nALL_EXIT=0\n";
const foundStatus = "PROD_EXIT=1\nALL_EXIT=1\n";

function allowlist(entries: unknown[]) {
  return file(JSON.stringify({ entries }));
}

describe("fail-closed 基础场景", () => {
  it("报告缺失 → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: join(dir, "missing.json"), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("存在");
  });

  it("空文件 → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file("   \n"), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("空文件");
  });

  it("非法 JSON → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file("{not json"), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("合法 JSON");
  });

  it("扫描工具异常退出（非 0/1）→ 失败", () => {
    const status = file("PROD_EXIT=2\nALL_EXIT=0\n");
    const r = run({ prod: file(cleanReport), all: file(cleanReport), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("扫描工具异常");
  });

  it("缺少状态文件 → 失败（无法区分发现漏洞与工具故障）", () => {
    const r = run({ prod: file(cleanReport), all: file(cleanReport), status: join(dir, "no-status"), allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("状态文件");
  });

  it("结构不受支持 → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file(JSON.stringify({ message: "ok" })), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("无法识别");
  });

  it("合法报告且无漏洞 → 通过", () => {
    const status = file(okStatus);
    const r = run({ prod: file(cleanReport), all: file(cleanReport), status, allow: allowlist([]) });
    expect(r.code).toBe(0);
  });

  it("报告是 JSON null → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file("null"), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("结构非法");
  });

  it("报告是 JSON 数组 → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file("[]"), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("结构非法");
  });

  it("advisories 为 null → 失败", () => {
    const status = file(okStatus);
    const r = run({ prod: file(JSON.stringify({ advisories: null })), all: cleanReport, status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("advisories 必须是对象");
  });

  it("状态文件缺少 ALL_EXIT → 失败", () => {
    const status = file("PROD_EXIT=0\n");
    const r = run({ prod: file(cleanReport), all: file(cleanReport), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("缺少 ALL_EXIT");
  });

  it("状态文件含无法解析的行 → 失败", () => {
    const status = file("PROD_EXIT=0\nALL_EXIT=0\nnoise\n");
    const r = run({ prod: file(cleanReport), all: file(cleanReport), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("非法行");
  });
});

describe("漏洞等级与豁免边界", () => {
  it("未知严重等级 → 失败（不得静默忽略）", () => {
    const status = file(foundStatus);
    const weird = JSON.stringify({
      advisories: { "9999": { module_name: "left-package", severity: "SEVERE", title: "级别损坏" } },
    });
    const r = run({ prod: file(weird), all: file(weird), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("未知漏洞等级");
  });

  it("缺少 severity 字段 → 失败", () => {
    const status = file(foundStatus);
    const missing = JSON.stringify({ advisories: { "9999": { module_name: "left-package", title: "无级别" } } });
    const r = run({ prod: file(missing), all: file(missing), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("未知漏洞等级");
  });
});

describe("漏洞与豁免", () => {
  it("生产依赖有未处置 high → 失败", () => {
    const status = file(foundStatus);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow: allowlist([]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("未处置漏洞");
  });

  it("精确且未过期的豁免 → 通过", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "left-package",
        advisory: "1234",
        reason: "该包仅用于构建期且调用路径不可达，已评估无利用条件",
        expires: "2099-12-31",
        owner: "sec",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(0);
  });

  it("按 advisory URL 精确豁免 → 通过", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "left-package",
        advisory: "https://example.test/adv/1234",
        reason: "该包仅用于构建期且调用路径不可达，已评估无利用条件",
        expires: "2099-12-31",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(0);
  });

  it("整包豁免（不给 advisory）→ 失败", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "left-package",
        reason: "该包历史漏洞较多，整体豁免以便先发布后续再说",
        expires: "2099-12-31",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("缺少 advisory");
  });

  it("过期豁免 → 失败", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "left-package",
        advisory: "1234",
        reason: "该包仅用于构建期且调用路径不可达，已评估无利用条件",
        expires: "2020-01-01",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("expires 已过期");
  });

  it("通配符豁免 → 失败", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "*",
        reason: "研发阶段临时忽略全部漏洞以便先发布后续再处理",
        expires: "2099-12-31",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("禁止通配符");
  });

  it("reason 过短 → 失败", () => {
    const status = file(foundStatus);
    const allow = allowlist([{ module: "left-package", advisory: "1234", reason: "已知", expires: "2099-12-31" }]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("reason");
  });

  it("豁免模块与漏洞模块不匹配 → 失败", () => {
    const status = file(foundStatus);
    const allow = allowlist([
      {
        module: "other-package",
        advisory: "1234",
        reason: "该包仅用于构建期且调用路径不可达，已评估无利用条件",
        expires: "2099-12-31",
      },
    ]);
    const r = run({ prod: file(highReport), all: file(highReport), status, allow });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("未处置漏洞");
  });
});
