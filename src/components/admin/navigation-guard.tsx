"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string };

let activeGuard: LeaveGuard | null = null;
let restoring = false;

export function setAdminLeaveGuard(guard: LeaveGuard | null): void {
  activeGuard = guard;
}

export function isAdminNavigationRestoring(): boolean {
  return restoring;
}

export function AdminNavigationGuard(): null {
  useEffect(() => {
    const handler = () => {
      // 取消后退后先 forward 回原编辑器条目，再 reload 该条目；
      // 避免 location.assign 追加同 URL 历史，后续后退 bfcache 复活旧文档。
      if (restoring) {
        restoring = false;
        window.location.reload();
        return;
      }
      const guard = activeGuard;
      if (!guard?.dirty) return;
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;
      restoring = true;
      window.history.forward();
      window.setTimeout(() => {
        if (!restoring) return;
        restoring = false;
        window.location.assign(guard.url);
      }, 500);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return null;
}
