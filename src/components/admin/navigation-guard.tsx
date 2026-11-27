"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string };

let activeGuard: LeaveGuard | null = null;

export function setAdminLeaveGuard(guard: LeaveGuard | null): void {
  activeGuard = guard;
}

export function AdminNavigationGuard(): null {
  useEffect(() => {
    const handler = () => {
      const guard = activeGuard;
      if (!guard?.dirty) return;
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;

      // 历史导航已经发生，方向可能是后退或前进。取消时不做方向判断，
      // 直接重新打开编辑器 URL，由 sessionStorage 草稿恢复正文。
      window.location.assign(guard.url);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return null;
}
