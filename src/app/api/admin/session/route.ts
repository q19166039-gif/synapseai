import { NextResponse } from "next/server";
import { AuthError } from "@/server/auth/errors";
import { requireAdminApi } from "@/server/auth/guard";

export const dynamic = "force-dynamic";

/** 后台 API 同样走服务端守卫；只返回必要的身份字段，不含密码哈希 / 会话令牌 */
export async function GET() {
  try {
    const session = await requireAdminApi();
    return NextResponse.json(
      {
        user: {
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
          role: session.user.role,
        },
        session: { expiresAt: session.expires.toISOString() },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    }
    // 数据库异常等一律拒绝，不默认放行
    return NextResponse.json({ error: "服务暂时不可用" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
