"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Compass, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

interface UnlockFormProps {
  unconfigured?: boolean;
}

export function UnlockForm({ unconfigured = false }: UnlockFormProps) {
  const router = useRouter();
  const [passcode, setPasscode] = React.useState("");
  const [showPasscode, setShowPasscode] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(
    unconfigured
      ? "服务端尚未配置 APP_PASSCODE 环境变量，请先配置后重启服务。"
      : null,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setErrorMsg("请输入访问口令");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "解锁失败");
      }

      router.replace("/");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "解锁失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md shadow-xl">
      <CardHeader className="space-y-3 pb-2 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
          <Compass className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--foreground)]">
            QuotaPilot · 额度领航
          </h1>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            请输入访问口令解锁个人多账号额度面板（保持 30 天免登录）
          </p>
        </div>
      </CardHeader>

      <CardContent className="pt-4">
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          ) : null}

          <div>
            <label
              htmlFor="qp-passcode"
              className="mb-1.5 block text-xs font-medium text-[var(--foreground)]"
            >
              访问口令（APP_PASSCODE）
            </label>
            <div className="relative">
              <input
                id="qp-passcode"
                type={showPasscode ? "text" : "password"}
                autoFocus
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="输入口令..."
                className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 pr-10 text-sm text-[var(--foreground)] focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                aria-label={showPasscode ? "隐藏口令" : "显示口令"}
                className="absolute inset-y-0 right-1 flex items-center px-2 text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
              >
                {showPasscode ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            disabled={submitting || unconfigured}
            className="min-h-[42px] w-full"
          >
            <LockKeyhole className="h-4 w-4" />
            <span>{submitting ? "验证中..." : "解锁面板"}</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
