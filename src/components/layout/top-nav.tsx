"use client";

import { Compass, Lock, Plus, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/layout/theme-toggle";

interface TopNavProps {
  onAddAccount: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
}

export function TopNav({ onAddAccount, onOpenSettings, onLock }: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <Compass className="h-5 w-5" />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-base font-bold tracking-tight sm:text-lg">
              QuotaPilot
            </span>
            <Badge variant="secondary" className="hidden sm:inline-flex">
              额度领航 · V1
            </Badge>
          </div>
        </div>

        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2">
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
