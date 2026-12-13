"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  AccountDto,
  AlertItem,
  RecommendationItem,
} from "@/types/quota";
import { PilotLogo } from "./pilot-logo";
import {
  pickPilotCallouts,
  type DesktopBridgeStatus,
  type HudHostAdapter,
} from "./types";

interface PilotRibbonProps {
  accounts: AccountDto[];
  recommendations: RecommendationItem[];
  alerts: AlertItem[];
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  isDark: boolean;
  settingsOpen: boolean;
  onAddAccount: () => void;
  onToggleSettings: () => void;
  onCopyEmail: (email: string, account?: AccountDto) => void;
  onNotify: (kind: "info" | "error", text: string) => void;
}

/**
 * Top 2px cyan horizon edge + 42px Pilot Recommendation Ribbon + collapsible risk alert chip.
 */
export function PilotRibbon({
  accounts,
  recommendations,
  alerts,
  adapter,
  bridgeStatus,
  isDark,
  settingsOpen,
  onAddAccount,
  onToggleSettings,
  onCopyEmail,
  onNotify,
}: PilotRibbonProps) {
  const [alertsExpanded, setAlertsExpanded] = React.useState(false);
  const isWeb = adapter.mode === "web";
  const callouts = React.useMemo(
    () => pickPilotCallouts(recommendations, accounts),
    [recommendations, accounts],
  );

  const collectorBusy = Boolean(bridgeStatus?.collectorBusy);
  const pinned = Boolean(bridgeStatus?.pinned);
  const toolBtnClass = isWeb
    ? "min-h-[40px] min-w-[40px] sm:min-h-[28px] sm:min-w-[28px]"
    : "h-[28px] w-[28px]";

  const hasDangerAlert = alerts.some((a) => a.severity === "danger");

  const runSafe = (fn?: () => Promise<void> | void) => {
    if (!fn) return;
    void Promise.resolve(fn()).catch((err) =>
      onNotify("error", err instanceof Error ? err.message : "操作失败"),
    );
  };

  return (
    <header
      className="shrink-0 border-b"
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

      {/* 42px Pilot Ribbon */}
      <div
        className={cn(
          "flex items-center justify-between gap-2 px-3",
          isWeb ? "min-h-[46px] py-1 sm:min-h-[42px] sm:py-0" : "min-h-[42px] py-1",
        )}
      >
        {/* Left: Logo + 领航建议 + up to 2 copy-email pills */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-1.5">
            <PilotLogo
              size={18}
              className="text-[var(--qp-accent)]"
            />
            <span
              className={cn(
                "text-[12px] font-semibold tracking-tight text-[var(--qp-text)]",
                isWeb ? "hidden min-[440px]:inline" : "inline",
              )}
            >
              领航建议
            </span>
          </div>

          {callouts.length > 0 ? (
            <div
              className={cn(
                "flex min-w-0 items-center gap-1",
                isWeb ? "flex-wrap" : "flex-nowrap overflow-hidden",
              )}
            >
              {callouts.map((pill) => {
                const matched = accounts.find((a) => a.id === pill.accountId);
                const copyValue = pill.emailHint || pill.accountName;
                return (
                  <button
                    key={pill.sceneKey}
                    type="button"
                    onClick={() => onCopyEmail(copyValue, matched)}
                    title={
                      pill.emailHint
                        ? `点击复制 ${pill.emailHint}（余量 ${pill.percentage}%）`
                        : `${pill.accountName}（余量 ${pill.percentage}%）`
                    }
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 text-[12px] font-medium transition-colors cursor-pointer",
                      isWeb
                        ? "min-h-[40px] max-w-[148px] sm:min-h-[26px]"
                        : "h-[24px] min-w-0 max-w-[136px] shrink",
                      pill.expiringSoon
                        ? isDark
                          ? "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                          : "border-amber-500/50 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25"
                        : "border-[var(--qp-border-strong)] bg-[var(--qp-surface-2)] text-[var(--qp-text)] hover:border-[var(--qp-accent)]",
                    )}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: pill.colorTag || "#06B6D4" }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{pill.label}</span>
                    <Copy className="h-2.5 w-2.5 shrink-0 opacity-65" />
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="truncate text-[12px] text-[var(--qp-text-muted)]">
              {accounts.length === 0 ? "QuotaPilot 领航舱" : "当前暂无可用推荐"}
            </span>
          )}
        </div>

        {/* Right: Refresh / Connect / Pin (desktop only) / Settings */}
        <div className="flex shrink-0 items-center gap-1">
          {adapter.onRefreshAll ? (
            <button
              type="button"
              disabled={collectorBusy}
              onClick={() => runSafe(adapter.onRefreshAll)}
              aria-label={isWeb ? "刷新面板" : "刷新已连接账号"}
              title={
                collectorBusy
                  ? `正在刷新 ${bridgeStatus?.refreshProgressLabel ?? "..."}`
                  : isWeb ? "重新读取面板数据" : "刷新已独立登录的账号"
              }
              className={cn(
                "inline-flex items-center justify-center rounded-md border text-[var(--qp-text-secondary)] transition-colors hover:border-[var(--qp-accent)] hover:text-[var(--qp-text)] disabled:opacity-60 cursor-pointer",
                toolBtnClass,
              )}
              style={{
                backgroundColor: "var(--qp-surface)",
                borderColor: "var(--qp-border)",
              }}
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  collectorBusy && "animate-spin text-[var(--qp-accent)]",
                )}
              />
            </button>
          ) : null}

          {adapter.onAddEmails ? (
            <button
              type="button"
              onClick={onAddAccount}
              aria-label="添加 Google 账号"
              title="添加 Google 账号"
              className={cn(
                "inline-flex items-center justify-center rounded-md border text-[var(--qp-text-secondary)] transition-colors hover:border-[var(--qp-accent)] hover:text-[var(--qp-text)] disabled:opacity-60 cursor-pointer",
                toolBtnClass,
              )}
              style={{
                backgroundColor: "var(--qp-surface)",
                borderColor: "var(--qp-border)",
              }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {adapter.mode === "desktop" && adapter.onTogglePin ? (
            <button
              type="button"
              onClick={() => runSafe(adapter.onTogglePin)}
              aria-label={pinned ? "取消置顶" : "置顶窗口"}
              aria-pressed={pinned}
              title={pinned ? "已置顶（点击取消）" : "置顶常驻（Esc 可恢复）"}
              className={cn(
                "inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer",
                toolBtnClass,
                pinned
                  ? "border-[var(--qp-accent)] bg-[var(--qp-accent-soft)] text-[var(--qp-accent)]"
                  : "text-[var(--qp-text-secondary)] hover:border-[var(--qp-accent)] hover:text-[var(--qp-text)]",
              )}
              style={
                pinned
                  ? undefined
                  : {
                      backgroundColor: "var(--qp-surface)",
                      borderColor: "var(--qp-border)",
                    }
              }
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
              "inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer",
              toolBtnClass,
              settingsOpen
                ? "border-[var(--qp-accent)] bg-[var(--qp-accent-soft)] text-[var(--qp-accent)]"
                : "text-[var(--qp-text-secondary)] hover:border-[var(--qp-accent)] hover:text-[var(--qp-text)]",
            )}
            style={
              settingsOpen
                ? undefined
                : {
                    backgroundColor: "var(--qp-surface)",
                    borderColor: "var(--qp-border)",
                  }
            }
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible compact risk alert chip */}
      {alerts.length > 0 ? (
        <div
          className="border-t px-3 py-1"
          style={{ borderColor: "var(--qp-border)" }}
        >
          <button
            type="button"
            onClick={() => setAlertsExpanded((prev) => !prev)}
            aria-expanded={alertsExpanded}
            className={cn(
              "flex w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12px] font-medium transition-colors cursor-pointer",
              isWeb ? "min-h-[40px] sm:min-h-[26px]" : "min-h-[24px]",
              hasDangerAlert
                ? isDark
                  ? "bg-rose-500/12 text-rose-200 hover:bg-rose-500/20"
                  : "bg-rose-500/10 text-rose-800 hover:bg-rose-500/15"
                : isDark
                  ? "bg-amber-500/12 text-amber-200 hover:bg-amber-500/20"
                  : "bg-amber-500/10 text-amber-800 hover:bg-amber-500/15",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {alerts.length} 项提醒 · {alerts[0].title}
              </span>
            </span>
            {alertsExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {alertsExpanded ? (
            <div className="mt-1.5 max-h-[32vh] space-y-1 overflow-y-auto pb-1">
              {alerts.map((alert) => {
                const isDanger = alert.severity === "danger";
                return (
                  <div
                    key={alert.id}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-[12px]",
                      isDanger
                        ? isDark
                          ? "border-rose-500/35 bg-rose-500/10 text-rose-100"
                          : "border-rose-500/35 bg-rose-500/10 text-rose-900"
                        : isDark
                          ? "border-amber-500/35 bg-amber-500/10 text-amber-100"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-900",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{alert.title}</div>
                      <div className="truncate text-[11px] opacity-80">
                        {alert.detail}
                      </div>
                    </div>
                    {adapter.onDismissAlert ? (
                      <button
                        type="button"
                        onClick={() => runSafe(() => adapter.onDismissAlert?.(alert))}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded border border-current/25 px-2 text-[11px] font-medium hover:bg-white/10 cursor-pointer",
                          isWeb ? "min-h-[40px] sm:min-h-[26px]" : "h-[24px]",
                        )}
                      >
                        <Check className="h-3 w-3" />
                        <span>{alert.kind === "billing_due" ? "已处理" : "忽略"}</span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
