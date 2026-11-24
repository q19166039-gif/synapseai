import { connect } from "node:net";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function tcpProbe(host: string, port: number, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function databaseTarget(): { host: string; port: number } {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    return { host: url.hostname, port: Number(url.port || 5432) };
  } catch {
    return { host: "", port: 0 };
  }
}

export async function GET() {
  const target = databaseTarget();
  const reachable = target.host ? await tcpProbe(target.host, target.port) : false;
  return NextResponse.json(
    { status: reachable ? "ready" : "degraded", database: { reachable } },
    { status: reachable ? 200 : 503, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
