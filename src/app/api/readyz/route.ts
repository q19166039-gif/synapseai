import { NextResponse } from "next/server";
import { checkDatabase } from "@/server/db/health";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * 就绪检查（R04 + 业务 schema 就绪）
 * - 真实数据库查询（SELECT 1）+ 业务表可用性检查，带超时
 * - 正常 200；凭据错误 / 数据库不可达 / 查询失败 / 迁移未应用 503
 * - 只返回状态、耗时与 schema 是否就绪，不返回连接串、SQL、异常堆栈
 * - 该路径不对外暴露：Caddy 入口对 /api/readyz 直接返回 404
 */
export async function GET() {
  const health = await checkDatabase();

  return NextResponse.json(
    {
      status: health.ok ? "ready" : "degraded",
      database: { ok: health.ok, schemaReady: health.schemaReady, latencyMs: health.latencyMs },
    },
    {
      status: health.ok ? 200 : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    },
  );
}
