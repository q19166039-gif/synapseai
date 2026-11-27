"use client";

import { useEffect } from "react";

type LeaveGuard = { dirty: boolean; url: string };

let activeGuard: LeaveGuard | null = null;

export function setAdminLeaveGuard(guard: LeaveGuard | null): void {
  activeGuard = guard;
}

export function AdminNavigationGuard(): null {
  useEffect(() => {
    let allowNext = false;
    const handler = () => {
      if (allowNext) {
        allowNext = false;
        return;
      }
      const guard = activeGuard;
      if (!guard?.dirty) return;
      if (window.confirm("有未保存的更改，离开会丢失。确定离开？")) return;

      // 浏览器历史导航已经发生，而 Next 的 popstate 监听可能先执行。
      // 取消离开时前进回编辑器；真正的草稿内容由 sessionStorage 恢复。
      allowNext = true;
      window.history.forward();
      window.setTimeout(() => {
        if (guard.url && window.location.pathname !== new URL(guard.url).pathname) {
          window.location.assign(guard.url);
        }
      }, 300);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return null;
}
