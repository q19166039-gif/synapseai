"use client";

import { useEffect } from "react";

type HistoryState = Record<string, unknown> | null;
type LeaveGuard = { dirty: boolean; url: string; state: HistoryState };

let activeGuard: LeaveGuard | null = null;
let leaveAuthorized = false;
let leaveAuthorizationTimer: number | null = null;

export function setAdminLeaveGuard(guard: LeaveGuard | null): void {
  activeGuard = guard;
}

export function authorizeAdminLeave(): void {
  leaveAuthorized = true;
  if (leaveAuthorizationTimer !== null) window.clearTimeout(leaveAuthorizationTimer);
  // 一次性授权只覆盖紧随其后的导航；没有发生卸载时自动失效。
  leaveAuthorizationTimer = window.setTimeout(() => {
    leaveAuthorized = false;
    leaveAuthorizationTimer = null;
  }, 1500);
}

export function consumeAdminLeaveAuthorization(): boolean {
  if (!leaveAuthorized) return false;
  clearAdminLeaveAuthorization();
  return true;
}

export function clearAdminLeaveAuthorization(): void {
  leaveAuthorized = false;
  if (leaveAuthorizationTimer !== null) {
    window.clearTimeout(leaveAuthorizationTimer);
    leaveAuthorizationTimer = null;
  }
}

function isNextHistoryState(state: HistoryState): boolean {
  return !!state && typeof state === "object" && (state as { __NA?: unknown }).__NA === true;
}

function warnRestoreFailure(): void {
  // 不 reload、不 assign，保留当前编辑器实例和内存正文。
  window.alert("无法恢复编辑器历史位置。当前正文仍在页面中，请立即复制正文或保存，不要继续离开。");
}

export function AdminNavigationGuard(): null {
  useEffect(() => {
    const handler = (event: PopStateEvent) => {
      const guard = activeGuard;
      if (!guard?.dirty) return;

      // 历史遍历已经提交；只有在用户确认离开后才能放行给 Next。
      // 取消时必须在捕获阶段阻断 Next 的 popstate 处理。
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) {
        authorizeAdminLeave();
        return;
      }

      event.stopImmediatePropagation();

      if (!isNextHistoryState(guard.state)) {
        warnRestoreFailure();
        return;
      }

      try {
        // 使用编辑器挂载时捕获的完整 state 新建历史条目，而不是改写
        // 已经到达的目标条目。Next 对 __NA state 直接调用原生 pushState，
        // 不会触发 ACTION_RESTORE；当前 React 文档仍是编辑器。
        window.history.pushState(guard.state, "", guard.url);
      } catch {
        warnRestoreFailure();
      }
    };
    window.addEventListener("popstate", handler, true);
    return () => window.removeEventListener("popstate", handler, true);
  }, []);
  return null;
}
