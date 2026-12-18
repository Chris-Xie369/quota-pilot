"use client";

import * as React from "react";
import {
  Minus,
  Pin,
  PinOff,
  RefreshCw,
  Settings,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AccountDto } from "@/types/quota";
import { AccountSwitcher } from "./account-switcher";
import { PilotLogo } from "./pilot-logo";
import type { DesktopBridgeStatus, HudHostAdapter } from "./types";

interface HudTitlebarProps {
  accounts: AccountDto[];
  activeAccount: AccountDto | null;
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  now: Date;
  isDark: boolean;
  settingsOpen: boolean;
  onSelectAccount: (accountId: string) => void;
  onAddAccount: () => void;
  onManageAccount: (accountId: string) => void;
  onToggleSettings: () => void;
  onNotify: (kind: "info" | "error", text: string) => void;
}

/**
 * 44px custom integrated drag titlebar with embedded AccountSwitcher and window controls.
 */
export function HudTitlebar({
  accounts,
  activeAccount,
  adapter,
  bridgeStatus,
  now,
  isDark,
  settingsOpen,
  onSelectAccount,
  onAddAccount,
  onManageAccount,
  onToggleSettings,
  onNotify,
}: HudTitlebarProps) {
  const isWeb = adapter.mode === "web";
  const isDesktop = adapter.mode === "desktop";
  const collectorBusy = Boolean(bridgeStatus?.collectorBusy);
  const pinned = Boolean(bridgeStatus?.pinned);

  const toolBtnClass = isWeb
    ? "min-h-[40px] min-w-[40px] sm:min-h-[30px] sm:min-w-[30px]"
    : "h-[28px] w-[28px]";

  const runSafe = (fn?: () => Promise<void> | void) => {
    if (!fn) return;
    void Promise.resolve(fn()).catch((err) =>
      onNotify("error", err instanceof Error ? err.message : "操作失败"),
    );
  };

  const handleDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDesktop || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, [role='listbox']")) {
      return;
    }
    void adapter.onStartWindowDrag?.();
  };

  return (
    <header
      className="shrink-0 border-b select-none"
      style={{
        backgroundColor: "var(--qp-chrome)",
        borderColor: "var(--qp-border)",
      }}
    >
      {/* 2px Cyan Horizon Edge */}
      <div
        className="h-[2px] w-full"
        style={{
          background:
            "linear-gradient(90deg, #06B6D4 0%, #22D3EE 50%, #10B981 100%)",
        }}
      />

      <div
        data-tauri-drag-region={isDesktop ? "" : undefined}
        onMouseDown={handleDragMouseDown}
        className={cn(
          "flex items-center justify-between gap-2 px-3",
          isWeb ? "min-h-[48px] py-1 sm:min-h-[44px] sm:py-0" : "h-[44px]",
          isDesktop && "cursor-grab active:cursor-grabbing",
        )}
      >
        {/* Left: Brand Logo + Account Switcher Pill */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <PilotLogo
            size={18}
            className="shrink-0 text-[var(--qp-accent)] pointer-events-none"
          />

          <AccountSwitcher
            accounts={accounts}
            activeAccount={activeAccount}
            bridgeStatus={bridgeStatus}
            now={now}
            isWeb={isWeb}
            isDark={isDark}
            onSelectAccount={onSelectAccount}
            onAddAccount={onAddAccount}
            onManageAccount={onManageAccount}
          />
        </div>

        {/* Right: Refresh / Pin / Settings / Window Minimize & Hide to Tray */}
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="flex shrink-0 items-center gap-1"
        >
          {(activeAccount && adapter.onRefreshAccount) || adapter.onRefreshAll ? (
            <button
              type="button"
              disabled={collectorBusy}
              onClick={() =>
                activeAccount && adapter.onRefreshAccount
                  ? runSafe(() => adapter.onRefreshAccount?.(activeAccount))
                  : runSafe(adapter.onRefreshAll)
              }
              aria-label={
                isWeb
                  ? "刷新面板"
                  : activeAccount && adapter.onRefreshAccount
                    ? "刷新当前账号"
                    : "刷新账号额度"
              }
              title={
                collectorBusy
                  ? `正在刷新 ${bridgeStatus?.refreshProgressLabel ?? "..."}`
                  : isWeb
                    ? "重新读取云端数据"
                    : activeAccount && adapter.onRefreshAccount
                      ? "刷新当前选中账号"
                      : "刷新已连接账号与本机 Antigravity"
              }
              className={cn(
                "inline-flex items-center justify-center rounded-lg text-[var(--qp-text-secondary)] transition-colors hover:bg-[var(--qp-surface)] hover:text-[var(--qp-text)] disabled:opacity-50 cursor-pointer",
                toolBtnClass,
              )}
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  collectorBusy && "animate-spin text-[var(--qp-accent)]",
                )}
              />
            </button>
          ) : null}

          {isDesktop && adapter.onTogglePin ? (
            <button
              type="button"
              onClick={() => runSafe(adapter.onTogglePin)}
              aria-label={pinned ? "取消置顶" : "置顶窗口"}
              aria-pressed={pinned}
              title={pinned ? "已置顶（点击取消）" : "置顶在最前"}
              className={cn(
                "inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer",
                toolBtnClass,
                pinned
                  ? "bg-[var(--qp-accent-soft)] text-[var(--qp-accent)]"
                  : "text-[var(--qp-text-secondary)] hover:bg-[var(--qp-surface)] hover:text-[var(--qp-text)]",
              )}
            >
              {pinned ? (
                <Pin className="h-3.5 w-3.5" />
              ) : (
                <PinOff className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={onToggleSettings}
            aria-label="打开设置"
            aria-expanded={settingsOpen}
            title="设置与同步配置"
            className={cn(
              "inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer",
              toolBtnClass,
              settingsOpen
                ? "bg-[var(--qp-accent-soft)] text-[var(--qp-accent)]"
                : "text-[var(--qp-text-secondary)] hover:bg-[var(--qp-surface)] hover:text-[var(--qp-text)]",
            )}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          {isDesktop && (adapter.onMinimizeWindow || adapter.onCloseToTray) ? (
            <span
              className="mx-0.5 h-4 w-[1px] bg-[var(--qp-border-strong)]"
              aria-hidden="true"
            />
          ) : null}

          {isDesktop && adapter.onMinimizeWindow ? (
            <button
              type="button"
              onClick={() => runSafe(adapter.onMinimizeWindow)}
              aria-label="最小化窗口"
              title="最小化"
              className={cn(
                "inline-flex items-center justify-center rounded-lg text-[var(--qp-text-secondary)] transition-colors hover:bg-[var(--qp-surface)] hover:text-[var(--qp-text)] cursor-pointer",
                toolBtnClass,
              )}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {isDesktop && adapter.onCloseToTray ? (
            <button
              type="button"
              onClick={() => runSafe(adapter.onCloseToTray)}
              aria-label="隐藏到托盘"
              title="隐藏到托盘（右键托盘图标退出）"
              className={cn(
                "inline-flex items-center justify-center rounded-lg text-[var(--qp-text-secondary)] transition-colors hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer",
                toolBtnClass,
              )}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
