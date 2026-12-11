"use client";

import * as React from "react";
import {
  Check,
  Compass,
  LayoutGrid,
  Lock,
  Moon,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  UserPlus,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { cn, formatSyncAgo } from "@/lib/utils";
import type { CollectorStatusResponse } from "@/types/quota";

export type DashboardViewMode = "accounts" | "benefits";

interface TopNavProps {
  viewMode: DashboardViewMode;
  onViewModeChange: (mode: DashboardViewMode) => void;
  lastSyncedAt: string | null;
  now: Date;
  collectorStatus: CollectorStatusResponse | null;
  onConnectGoogleAccount: () => void;
  onRefreshAll: () => void;
  onAddManualAccount: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
}

export function TopNav({
  viewMode,
  onViewModeChange,
  lastSyncedAt,
  now,
  collectorStatus,
  onConnectGoogleAccount,
  onRefreshAll,
  onAddManualAccount,
  onOpenSettings,
  onLock,
}: TopNavProps) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const collectorAvailable = Boolean(collectorStatus?.availability.available);
  const jobBusy = Boolean(collectorStatus?.job.busy);
  const autoRefresh = Boolean(collectorStatus?.config.autoRefreshEnabled);
  const intervalMin = collectorStatus?.config.intervalMinutes ?? 60;

  let statusLabel = "本机初始化中";
  let statusDotClass = "bg-zinc-400";
  if (collectorStatus) {
    if (collectorAvailable) {
      if (jobBusy) {
        statusLabel = "正在同步";
        statusDotClass = "bg-blue-500 animate-pulse";
      } else if (autoRefresh) {
        statusLabel = lastSyncedAt
          ? `自动刷新 ${intervalMin}m · ${formatSyncAgo(lastSyncedAt, now)}`
          : `自动刷新 · 每${intervalMin}m`;
        statusDotClass = "bg-emerald-500";
      } else {
        statusLabel = lastSyncedAt
          ? `已同步 ${formatSyncAgo(lastSyncedAt, now)}`
          : "本机就绪";
        statusDotClass = lastSyncedAt ? "bg-emerald-500" : "bg-zinc-400";
      }
    } else {
      statusLabel = lastSyncedAt
        ? `云端查看 · ${formatSyncAgo(lastSyncedAt, now)}`
        : "云端查看";
      statusDotClass = lastSyncedAt ? "bg-emerald-500" : "bg-zinc-400";
    }
  }

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <Compass className="h-4.5 w-4.5" />
          </div>
          <span className="truncate text-base font-bold tracking-tight">
            QuotaPilot
          </span>
          <span className="hidden items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)] sm:inline-flex">
            <span className={cn("h-1.5 w-1.5 rounded-full", statusDotClass)} />
            {statusLabel}
          </span>
        </div>

        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {collectorAvailable ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="touch"
                disabled={jobBusy}
                onClick={onRefreshAll}
                title="静默刷新全部已登录账号的真实额度"
                className="px-2.5 sm:px-3"
              >
                <RefreshCw className={cn("h-4 w-4", jobBusy && "animate-spin")} />
                <span className="hidden sm:inline">全部刷新</span>
              </Button>
              <Button
                type="button"
                variant="default"
                size="touch"
                disabled={jobBusy}
                onClick={onConnectGoogleAccount}
                className="px-3 sm:px-3.5"
              >
                <Plus className="h-4 w-4" />
                <span>添加 Google 账号</span>
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              size="touch"
              onClick={onAddManualAccount}
              className="px-3 sm:px-3.5"
            >
              <Plus className="h-4 w-4" />
              <span>添加账号</span>
            </Button>
          )}

          <div className="relative" ref={menuRef}>
            <Button
              type="button"
              variant="outline"
              size="touch"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label="更多操作与设置"
              title="更多操作与设置"
              className="w-10 px-0"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>

            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-52 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onViewModeChange(
                      viewMode === "accounts" ? "benefits" : "accounts",
                    );
                    setMenuOpen(false);
                  }}
                  className="flex min-h-[40px] w-full items-center justify-between rounded-lg px-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <LayoutGrid className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                    <span>
                      {viewMode === "accounts" ? "切换到按权益对比" : "切换到按账号列表"}
                    </span>
                  </span>
                  {viewMode === "benefits" ? (
                    <Check className="h-3.5 w-3.5 text-blue-500" />
                  ) : null}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onAddManualAccount();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                  <span>手动创建账号 / 模板</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                  <span>采集设置、诊断与备份</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTheme(isDark ? "light" : "dark");
                    setMenuOpen(false);
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                >
                  {isDark ? (
                    <Sun className="h-3.5 w-3.5 text-amber-400" />
                  ) : (
                    <Moon className="h-3.5 w-3.5 text-slate-600" />
                  )}
                  <span>{isDark ? "切换浅色主题" : "切换深色主题"}</span>
                </button>

                <div className="my-1 border-t border-[var(--border)]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onLock();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>锁定面板</span>
                </button>
              </div>
            ) : null}
          </div>
        </nav>
      </div>
    </header>
  );
}
