"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string };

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
    const handler = () => {
      const guard = activeGuard;

      // 恢复阶段：回到编辑器历史条目后 reload；恢复标志保留到新页面加载，
      // 让编辑器 beforeunload 在卸载阶段跳过重复确认。
      if (restoring) {
        const target = currentHistoryIndex();
        if (target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
          window.history.go(editorHistoryIndex - target);
          return;
        }
        window.location.reload();
        return;
      }

      if (!guard?.dirty) return;
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;

      const target = currentHistoryIndex();
      if (target !== null && editorHistoryIndex !== null && target !== editorHistoryIndex) {
        restoring = true;
        window.history.go(editorHistoryIndex - target);
        window.setTimeout(() => {
          if (!restoring) return;
          window.location.assign(guard.url);
        }, 800);
        return;
      }

      // 无法读取 Navigation API 时退回重新打开编辑器 URL。
      window.location.assign(guard.url);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return null;
}
