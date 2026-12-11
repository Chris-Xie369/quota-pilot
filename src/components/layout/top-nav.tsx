"use client";

import { Compass, Lock, Plus, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { cn, formatSyncAgo } from "@/lib/utils";

export type DashboardViewMode = "accounts" | "benefits";

interface TopNavProps {
  viewMode: DashboardViewMode;
  onViewModeChange: (mode: DashboardViewMode) => void;
  lastSyncedAt: string | null;
  now: Date;
  onAddAccount: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
}

export function TopNav({
  viewMode,
  onViewModeChange,
  lastSyncedAt,
  now,
  onAddAccount,
  onOpenSettings,
  onLock,
}: TopNavProps) {
  const syncText = lastSyncedAt
    ? `自动同步 ${formatSyncAgo(lastSyncedAt, now)}`
    : "手动模式";

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <Compass className="h-5 w-5" />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-base font-bold tracking-tight sm:text-lg">
              QuotaPilot
            </span>
            <Badge variant="secondary" className="hidden sm:inline-flex">
              额度领航 · V2
            </Badge>
          </div>
          <span
            className={cn(
              "hidden items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[11px] font-medium lg:inline-flex",
              lastSyncedAt
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-[var(--muted-foreground)]",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                lastSyncedAt ? "bg-emerald-500" : "bg-zinc-400",
              )}
            />
            {syncText}
          </span>
        </div>

        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            role="tablist"
            aria-label="视图切换"
            className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--muted)]/50 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "accounts"}
              onClick={() => onViewModeChange("accounts")}
              className={cn(
                "min-h-[40px] sm:min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors sm:px-3",
                viewMode === "accounts"
                  ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
            >
              按账号
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "benefits"}
              onClick={() => onViewModeChange("benefits")}
              className={cn(
                "min-h-[40px] sm:min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors sm:px-3",
                viewMode === "benefits"
                  ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
            >
              按权益
            </button>
          </div>

          <Button
            type="button"
            variant="default"
            size="touch"
            onClick={onAddAccount}
            className="px-2.5 sm:px-3.5"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">添加账号</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={onOpenSettings}
            title="设置与备份"
            className="px-2.5 sm:px-3"
          >
            <Settings className="h-4 w-4" />
            <span className="hidden md:inline">设置与备份</span>
          </Button>
          <ThemeToggle />
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={onLock}
            title="锁定面板"
            className="px-2.5 sm:px-3"
          >
            <Lock className="h-4 w-4" />
            <span className="hidden md:inline">锁定</span>
          </Button>
        </nav>
      </div>
    </header>
  );
}
