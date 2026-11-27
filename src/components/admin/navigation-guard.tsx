"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string; persisted: boolean };

let activeGuard: LeaveGuard | null = null;
let editorHistoryIndex: number | null = null;
let restoring = false;

export function setAdminLeaveGuard(guard: LeaveGuard | null): void {
  activeGuard = guard;
}

export function isAdminNavigationRestoring(): boolean {
  return restoring;
}

function currentHistoryIndex(): number | null {
  const navigation = (window as unknown as { navigation?: { currentEntry?: { index?: number } } }).navigation;
  return typeof navigation?.currentEntry?.index === "number" ? navigation.currentEntry.index : null;
}

export function setAdminEditorHistoryIndex(): void {
  editorHistoryIndex = currentHistoryIndex();
}

export function AdminNavigationGuard(): null {
  useEffect(() => {
    const handler = (event: PopStateEvent) => {
      const guard = activeGuard;

      if (restoring) {
        // 捕获阶段拦下 Next 的路由处理，回到编辑器后再完整刷新。
        event.stopImmediatePropagation();
        const target = currentHistoryIndex();
        if (target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
          window.history.go(editorHistoryIndex - target);
          return;
        }
        const editorPath = new URL(guard?.url ?? "/admin", window.location.origin).pathname;
        if (window.location.pathname !== editorPath) return;
        window.location.reload();
        return;
      }

      if (!guard?.dirty) return;

      // 先确认；用户选择离开才放行给 Next 路由。取消时在捕获阶段
      // 立即阻断 Next 的 popstate 处理，避免编辑器在恢复前被卸载。
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;
      event.stopImmediatePropagation();

      if (!guard.persisted) {
        // 双存储都失败时不做任何 reload/assign，仅把 URL 写回编辑器，
        // 当前 React 文档和内存中的编辑状态保持不变。
        window.history.replaceState(window.history.state, "", guard.url);
        return;
      }

      const target = currentHistoryIndex();
      if (target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
        restoring = true;
        window.history.go(editorHistoryIndex - target);
        return;
      }

      restoring = true;
      window.location.reload();
    };
    window.addEventListener("popstate", handler, true);
    return () => window.removeEventListener("popstate", handler, true);
  }, []);
  return null;
}
