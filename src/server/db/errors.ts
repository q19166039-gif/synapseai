/**
 * 数据库错误统一处理（P1-03）
 *
 * 原则：
 * - 对调用方只暴露稳定的语义错误码，不透出 SQL、表名细节、连接串或驱动堆栈
 * - 服务端日志记录错误类别（必要时记录 Prisma 错误码），但不记录连接串与完整查询参数
 */
export type DatabaseErrorCode =
  | "DB_NOT_CONFIGURED"
  | "DB_UNAVAILABLE"
  | "UNIQUE_CONFLICT"
  | "FOREIGN_KEY_CONFLICT"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "UNKNOWN";

export interface SafeDatabaseError {
  code: DatabaseErrorCode;
  /** 面向调用方的安全提示，不含内部细节 */
  message: string;
  /** HTTP 状态建议 */
  status: number;
}

interface PrismaLikeError {
  code?: string;
  name?: string;
}

function readCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = (error as PrismaLikeError).code;
  return typeof code === "string" ? code : undefined;
}

export function toSafeDatabaseError(error: unknown): SafeDatabaseError {
  const code = readCode(error);

  switch (code) {
    case "P2002":
      return { code: "UNIQUE_CONFLICT", message: "资源标识已存在", status: 409 };
    case "P2003":
      return { code: "FOREIGN_KEY_CONFLICT", message: "存在关联数据，操作被拒绝", status: 409 };
    case "P2025":
      return { code: "NOT_FOUND", message: "目标记录不存在", status: 404 };
    case "P1001":
    case "P1002":
    case "P1008":
    case "P1017":
      return { code: "DB_UNAVAILABLE", message: "数据库暂不可用", status: 503 };
    default:
      break;
  }

  if (error instanceof Error && error.name === "DatabaseNotConfiguredError") {
    return { code: "DB_NOT_CONFIGURED", message: "数据库未配置", status: 503 };
  }

  return { code: "UNKNOWN", message: "数据操作失败", status: 500 };
}
