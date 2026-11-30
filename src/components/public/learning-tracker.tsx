"use client";

import { useEffect } from "react";

/** 登录用户的最近阅读记录；匿名访客不发送请求，也不产生任何学习数据。 */
export function LearningTracker({
  authenticated,
  courseSlug,
  lessonSlug,
}: {
  authenticated: boolean;
  courseSlug: string;
  lessonSlug: string;
}) {
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void fetch("/api/learning/lesson-view", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ courseSlug, lessonSlug }),
        keepalive: true,
      }).catch(() => {
        // 阅读追踪失败不阻断正文；下次访问会再次更新最近学习时间。
      });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authenticated, courseSlug, lessonSlug]);

  return null;
}
