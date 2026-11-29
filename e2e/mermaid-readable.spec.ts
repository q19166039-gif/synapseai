import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const ADMIN_EMAIL = "admin@e2e.local";

// 完整 E2E 中 auth.spec.ts 会把管理员密码改为 Admin-Changed-2026y。
// 本文件既可能在 auth 之前单独执行，也可能在其后执行，因此两种密码都尝试。
async function loginForMermaid(page: Page): Promise<void> {
  for (const password of ["Admin-Test-2026x", "Admin-Changed-2026y"]) {
    await page.goto("/admin");
    if (/\/admin$/.test(page.url())) return;
    await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
    await page.getByLabel("密码").fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    const ok = await page.waitForURL(/\/admin$/, { timeout: 8_000 }).then(() => true, () => false);
    if (ok) return;
  }
  throw new Error("Mermaid 编辑器测试无法以现有管理员密码登录");
}

test.setTimeout(120_000);

const SHOT_DIR = "docs/p1-final/screenshots";
const SHOWCASE = "/posts/e2e-knowledge-showcase";
const TYPES = "/posts/e2e-mermaid-types";
const CANVAS = ".article-body .mermaid-canvas";

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

function parseColor(value: string): [number, number, number, number] | null {
  const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  }
  const hex = value.match(/^#([0-9a-f]{3,8})$/i)?.[1];
  if (hex) {
    const expanded = hex.length === 3 ? hex.split("").map((char) => char + char).join("") : hex;
    return [
      Number.parseInt(expanded.slice(0, 2), 16),
      Number.parseInt(expanded.slice(2, 4), 16),
      Number.parseInt(expanded.slice(4, 6), 16),
      expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1,
    ];
  }
  return null;
}

function contrastRatio(foreground: string, background: string): number | null {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg) return null;
  const composite = (channel: number, alpha: number, base: number) => channel * alpha + base * (1 - alpha);
  const fgRgb = [0, 1, 2].map((index) => composite(fg[index]!, fg[3]!, bg[index]!));
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (rgb: number[]) => 0.2126 * linear(rgb[0]!) + 0.7152 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!);
  const a = luminance(fgRgb);
  const b = luminance([bg[0]!, bg[1]!, bg[2]!]);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

type CanvasReadability = {
  index: number;
  hasSvg: boolean;
  dark: boolean;
  textFill: string | null;
  rectFill: string | null;
  rectStroke: string | null;
  edgeStroke: string | null;
  edgeMarkerEnd: string | null;
  markerFill: string | null;
};

async function readCanvases(page: Page, selector = CANVAS): Promise<CanvasReadability[]> {
  return page.evaluate((targetSelector) => {
    const dark = document.documentElement.classList.contains("dark");
    return Array.from(document.querySelectorAll<HTMLElement>(targetSelector)).map((canvas, index) => {
      const svg = canvas.querySelector<SVGSVGElement>("svg");
      if (!svg) {
        return {
          index,
          hasSvg: false,
          dark,
          textFill: null,
          rectFill: null,
          rectStroke: null,
          edgeStroke: null,
          edgeMarkerEnd: null,
          markerFill: null,
        };
      }
      // 节点必须从同一图形组内取文字与背景，避免把标签、背景层或另一个节点
      // 的颜色拼在一起得出假结论。时序图没有 g.node，改用 actor 矩形。
      const nodeGroup = Array.from(svg.querySelectorAll<SVGGElement>("g.node")).find((group) =>
        Array.from(group.querySelectorAll<SVGTextElement>("text")).some((node) => node.textContent?.trim()),
      );
      const text = nodeGroup?.querySelector<SVGTextElement>("text") ?? svg.querySelector<SVGTextElement>("text");
      const paths = Array.from(nodeGroup?.querySelectorAll<SVGPathElement>("path") ?? []);
      const visiblePath = paths.find((path) => {
        const style = getComputedStyle(path);
        return style.fill !== "none" && style.stroke !== "none";
      });
      let shape: Element | null = nodeGroup
        ? nodeGroup.querySelector<SVGRectElement>("rect.basic.label-container") ??
          visiblePath ??
          nodeGroup.querySelector<SVGRectElement>("rect") ??
          nodeGroup.querySelector<SVGPathElement>("path")
        : svg.querySelector<SVGRectElement>("rect.actor") ?? svg.querySelector<SVGRectElement>("rect");
      if (shape && getComputedStyle(shape).fill === "none") {
        shape = paths.find((path) => getComputedStyle(path).fill !== "none") ?? shape;
      }
      const edge =
        svg.querySelector<SVGPathElement>("path.flowchart-link") ??
        svg.querySelector<SVGPathElement>("path.edgePath") ??
        svg.querySelector<SVGPathElement>("path[marker-end]") ??
        svg.querySelector<SVGPathElement>("path[stroke]");
      const edgeMarkerEnd = edge ? getComputedStyle(edge).markerEnd : null;
      const markerId = edgeMarkerEnd?.match(/#([^"')]+)/)?.[1] ?? null;
      const marker = markerId
        ? svg.querySelector<SVGElement>(`[id="${markerId.replaceAll('"', '\\"')}"]`)
        : null;
      return {
        index,
        hasSvg: true,
        dark,
        textFill: text ? getComputedStyle(text.querySelector("tspan") ?? text).fill : null,
        rectFill: shape ? getComputedStyle(shape).fill : null,
        rectStroke: shape ? getComputedStyle(shape).stroke : null,
        edgeStroke: edge ? getComputedStyle(edge).stroke : null,
        edgeMarkerEnd: edgeMarkerEnd,
        markerFill: marker ? getComputedStyle(marker).fill : null,
      };
    });
  }, selector);
}

async function expectReadable(page: Page, expectedCount: number, selector = CANVAS) {
  await expect(page.locator(selector)).toHaveCount(expectedCount);
  const canvasLocators = await page.locator(selector).all();
  for (const canvas of canvasLocators) {
    await expect(canvas).toHaveAttribute("aria-busy", "false", { timeout: 45_000 });
    await expect(canvas.locator("svg")).toHaveCount(1, { timeout: 45_000 });
  }
  // 主题切换会触发异步重渲染；等所有 canvas 都重新出现 SVG 后再取样式，
  // 避免恰好读到 innerHTML 替换窗口。
  await page.waitForTimeout(300);
  await expect
    .poll(async () => {
      const current = await readCanvases(page, selector);
      return current.length === expectedCount && current.every((item) => item.hasSvg);
    }, { timeout: 45_000 })
    .toBe(true);
  const canvases = await readCanvases(page, selector);
  expect(canvases).toHaveLength(expectedCount);

  for (const item of canvases) {
    const label = `canvas ${item.index}`;
    expect(item.hasSvg, `${label} 缺少 SVG`).toBe(true);
    expect(item.textFill, `${label} 缺少文字`).not.toBeNull();
    expect(item.rectFill, `${label} 缺少节点背景`).not.toBeNull();
    expect(item.rectStroke, `${label} 缺少节点边框`).not.toBeNull();

    const transparent = /rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*0(?:\.0+)?\s*\)/;
    expect(item.textFill!, `${label} 文字透明`).not.toMatch(transparent);
    expect(item.rectFill!, `${label} 节点背景透明`).not.toMatch(transparent);
    expect(item.rectStroke!, `${label} 节点边框不可见`).not.toBe("none");

    if (item.dark) {
      // F1 的直接回归：样式被整段移除时，Mermaid 会回落到纯黑填充。
      expect(item.textFill!, `${label} 深色文字回落到纯黑`).not.toBe("rgb(0, 0, 0)");
      expect(item.rectFill!, `${label} 深色节点回落到纯黑`).not.toBe("rgb(0, 0, 0)");
    }

    const textContrast = contrastRatio(item.textFill!, item.rectFill!);
    if (textContrast !== null) {
      expect(textContrast, `${label} 文字与节点背景对比度不足`).toBeGreaterThanOrEqual(3);
    }

    if (item.edgeStroke) {
      expect(item.edgeStroke, `${label} 连线不可见`).not.toBe("none");
      if (item.dark) expect(item.edgeStroke, `${label} 深色连线回落到纯黑`).not.toBe("rgb(0, 0, 0)");
    }
    if (item.edgeMarkerEnd && item.edgeMarkerEnd !== "none") {
      expect(item.markerFill, `${label} 箭头 marker 缺失`).not.toBeNull();
      expect(item.markerFill!, `${label} 箭头不可见`).not.toMatch(transparent);
    }
  }
}

test("公开文章：浅色主题 Mermaid 实际可读", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "light" });
  const res = await page.goto(SHOWCASE);
  expect(res?.status()).toBe(200);
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expectReadable(page, 1);
  await page.screenshot({ path: `${SHOT_DIR}/public-light.png`, fullPage: true });
});

test("公开文章：初始加载即深色主题，随后切回浅色", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "dark" });
  const res = await page.goto(SHOWCASE);
  expect(res?.status()).toBe(200);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectReadable(page, 1);
  await page.screenshot({ path: `${SHOT_DIR}/public-dark.png`, fullPage: true });

  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expectReadable(page, 1);
});

test("公开文章：浅色→深色→浅色，快速切换期间不丢图、不重复、保持可读", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(SHOWCASE);
  await expectReadable(page, 1);

  await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectReadable(page, 1);
  await page.screenshot({ path: `${SHOT_DIR}/public-dark-toggle.png`, fullPage: true });

  // 异步渲染期间的第二次切换：最终必须收敛到浅色且只有一张 SVG。
  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expectReadable(page, 1);
  await expect(page.locator(`${CANVAS} svg`)).toHaveCount(1);
});

test("多图同时存在：四张 Mermaid 图在深色下全部可读", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.emulateMedia({ colorScheme: "dark" });
  const res = await page.goto(TYPES);
  expect(res?.status()).toBe(200);
  await expectReadable(page, 4);
  await page.screenshot({ path: `${SHOT_DIR}/multiple-dark.png`, fullPage: true });

  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await expectReadable(page, 4);
  await page.screenshot({ path: `${SHOT_DIR}/multiple-light.png`, fullPage: true });
});

test("编辑器实时预览：浅色与深色均实际可读，且不写入数据库", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "light" });
  await loginForMermaid(page);
  await page.goto("/admin/posts/new");
  await expect(page.getByRole("button", { name: "保存草稿" }).first()).toBeVisible();

  const content = [
    "## 深色 Mermaid 验收",
    "",
    "```mermaid",
    "flowchart LR",
    "  草稿 --> 预览",
    "```",
    "",
    "```mermaid",
    "sequenceDiagram",
    "  编辑->>预览: 渲染",
    "  预览-->>编辑: 可读",
    "```",
  ].join("\n");
  await page.fill('textarea[aria-label="Markdown 源码"]', content);
  await expectReadable(page, 2);

  await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectReadable(page, 2);
  await page.screenshot({ path: `${SHOT_DIR}/editor-dark.png`, fullPage: true });

  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expectReadable(page, 2);
  await page.screenshot({ path: `${SHOT_DIR}/editor-light.png`, fullPage: true });
});

test("移动端 390×844 深色首屏 Mermaid 可读", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(SHOWCASE);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectReadable(page, 1);
  await page.screenshot({ path: `${SHOT_DIR}/mobile-dark.png`, fullPage: true });
});
