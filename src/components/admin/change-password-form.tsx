"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { changePasswordAction, type AuthActionState } from "@/server/auth/actions";

const initialState: AuthActionState = {};

export function ChangePasswordForm({ csrfToken }: { csrfToken: string }) {
  const [state, formAction, pending] = useActionState(changePasswordAction, initialState);

  const inputClass =
    "h-11 w-full rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] px-3 text-sm outline-none focus:border-sky-500";

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <div>
        <label htmlFor="currentPassword" className="mb-1.5 block text-sm font-medium">当前密码</label>
        <input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required className={inputClass} />
      </div>
      <div>
        <label htmlFor="newPassword" className="mb-1.5 block text-sm font-medium">新密码</label>
        <input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} className={inputClass} />
        <p className="mt-1 text-[11px] text-[color:var(--muted)]">至少 12 位，需同时包含字母与数字。</p>
      </div>
      <div>
        <label htmlFor="confirmPassword" className="mb-1.5 block text-sm font-medium">确认新密码</label>
        <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required className={inputClass} />
      </div>
      {state.error ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{state.error}</p> : null}
      <Button type="submit" disabled={pending}>{pending ? "提交中…" : "修改密码并退出其他设备"}</Button>
    </form>
  );
}
