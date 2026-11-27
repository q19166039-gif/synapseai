"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string; persisted: boolean };

let activeGuard: LeaveGuard | null = null;
let editorHistoryIndex: number | null = null;
let restoring = false;
let inPlaceRestore = false;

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
    const handler = () => {
      const guard = activeGuard;

      if (inPlaceRestore) {
        inPlaceRestore = false;
        return;
      }

      // 恢复阶段：回到编辑器历史条目后 reload；恢复标志保留到新页面加载，
      // 让编辑器 beforeunload 在卸载阶段跳过重复确认。
      if (restoring) {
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
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;

      const target = currentHistoryIndex();
      if (!guard.persisted && target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
        // 双存储都不可用时不做会卸载页面的 reload，只回到原历史条目，
        // 由浏览器保留当前文档的内存状态。
        inPlaceRestore = true;
        window.history.go(editorHistoryIndex - target);
        return;
      }
      if (target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
        restoring = true;
        window.history.go(editorHistoryIndex - target);
        const editorPath = new URL(guard.url, window.location.origin).pathname;
        window.setTimeout(() => {
          // go 回到编辑器但未触发 popstate 时，补一次完整刷新；绝不导航到别的页面。
          if (restoring && window.location.pathname === editorPath) window.location.reload();
        }, 250);
        return;
      }

      // 无法读取 Navigation API 或历史索引已回到编辑器时，直接重开编辑器。
      // 用户已经确认“取消离开”，恢复期跳过 beforeunload 的二次确认。
      restoring = true;
      window.location.assign(guard.url);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return null;
}
