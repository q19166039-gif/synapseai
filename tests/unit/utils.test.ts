import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("合并普通类名", () => {
    expect(cn("px-2", "text-sm")).toBe("px-2 text-sm");
  });

  it("按 tailwind 冲突规则后者覆盖前者", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("忽略假值", () => {
    expect(cn("px-2", false && "hidden", undefined, null)).toBe("px-2");
  });
});
