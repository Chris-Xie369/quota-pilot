"use client";

import * as React from "react";
import { Check, Cloud, CloudOff, Plus, RefreshCw } from "lucide-react";
import { computeRecommendations } from "@/lib/quota/recommender";
import { cn, formatSyncAgo } from "@/lib/utils";
import type { AccountDto, DashboardData, QuotaPoolDto } from "@/types/quota";
import { AccountPanel } from "./account-panel";
import { HudSettingsDrawer } from "./hud-settings-drawer";
import { HudTitlebar } from "./hud-titlebar";
import { SingleAccountView } from "./single-account-view";
import {
  getHudThemeTokens,
  resolveActiveAccountId,
  sortAccountsForSwitcher,
  type DesktopBridgeStatus,
  type HudFilterMode,
  type HudHostAdapter,
  type HudThemeMode,
} from "./types";

export interface RadarTelemetryHudProps {
  data: DashboardData;
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  theme?: HudThemeMode;
  initialFilter?: HudFilterMode;
  initialSelectedAccountId?: string | null;
  addRequest?: number;
  onSettingsOpenChange?: (open: boolean) => void;
  onDetailOpenChange?: (open: boolean) => void;
  className?: string;
}

function useResolvedHudTheme(theme: HudThemeMode): "dark" | "light" {
  const [systemDark, setSystemDark] = React.useState(true);

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  if (theme === "dark") return "dark";
  if (theme === "light") return "light";
  return systemDark ? "dark" : "light";
}

/**
 * Shared Radar Telemetry HUD (Single-Account Focused View) for both Tauri desktop window and Next.js web/mobile viewer.
 */
export function RadarTelemetryHud({
  data,
  adapter,
  bridgeStatus,
  theme = "dark",
  initialSelectedAccountId = null,
  addRequest,
  onSettingsOpenChange,
  onDetailOpenChange,
  className,
}: RadarTelemetryHudProps) {
  const isWeb = adapter.mode === "web";
  const resolvedTheme = useResolvedHudTheme(theme);
  const isDark = resolvedTheme === "dark";
  const tokens = React.useMemo(
    () => getHudThemeTokens(resolvedTheme),
    [resolvedTheme],
  );

  const [now, setNow] = React.useState<Date>(() => new Date(data.serverTime));
  const [selectedAccountId, setSelectedAccountId] = React.useState<string | null>(
    initialSelectedAccountId,
  );
  const [selectedDetail, setSelectedDetail] = React.useState<{
    accountId: string;
    poolId: string;
  } | null>(null);
  const [panel, setPanel] = React.useState<string | null>(null);
  const [dismissedError, setDismissedError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [bindPickerOpen, setBindPickerOpen] = React.useState(false);
  const [bindingAgyId, setBindingAgyId] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const prevAgyVerifiedIdRef = React.useRef<string | null>(
    bridgeStatus?.agyVerifiedId ?? null,
  );
  const userSwitchedRef = React.useRef(false);
  const pendingFocusEmailRef = React.useRef<string | null>(null);

  const collectorError = bridgeStatus?.collectorError;

  React.useEffect(() => {
    if (addRequest) {
      setSettingsOpen(false);
      setPanel("add");
    }
  }, [addRequest]);

  React.useEffect(() => {
    if (!collectorError) setDismissedError("");
  }, [collectorError]);

  React.useEffect(() => {
    setNow(new Date(data.serverTime));
  }, [data.serverTime]);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  React.useEffect(() => {
    onSettingsOpenChange?.(settingsOpen || !!panel);
  }, [settingsOpen, panel, onSettingsOpenChange]);

  React.useEffect(() => {
    onDetailOpenChange?.(selectedDetail !== null);
  }, [selectedDetail, onDetailOpenChange]);

  // Hydrate initial selection from desktop config or web localStorage
  React.useEffect(() => {
    if (isWeb) {
      try {
        const saved = localStorage.getItem("qp.selectedAccountId");
        if (saved && !userSwitchedRef.current) {
          setSelectedAccountId(saved);
        }
      } catch {
        // Ignore storage restrictions
      }
    } else if (initialSelectedAccountId && !userSwitchedRef.current) {
      setSelectedAccountId(initialSelectedAccountId);
    }
  }, [isWeb, initialSelectedAccountId]);

  const allAccounts = React.useMemo(
    () => sortAccountsForSwitcher(data.accounts, bridgeStatus),
    [data.accounts, bridgeStatus],
  );

  // Resolve active account ID + edge-triggered auto-follow on CLI switch + focus newly added email
  React.useEffect(() => {
    const pendingEmail = pendingFocusEmailRef.current;
    if (pendingEmail) {
      const matched = allAccounts.find((acc) => {
        const key = (acc.accountKey ?? "").trim().toLowerCase();
        const hint = (acc.emailHint ?? "").trim().toLowerCase();
        return key === pendingEmail || hint === pendingEmail;
      });
      if (matched) {
        pendingFocusEmailRef.current = null;
        userSwitchedRef.current = true;
        setSelectedAccountId(matched.id);
        setSelectedDetail(null);
        if (isWeb) {
          try {
            localStorage.setItem("qp.selectedAccountId", matched.id);
          } catch {
            // Ignore
          }
        } else {
          void adapter.onSelectAccount?.(matched.id);
        }
        prevAgyVerifiedIdRef.current = bridgeStatus?.agyVerifiedId ?? null;
        return;
      }
    }

    const resolvedId = resolveActiveAccountId({
      accounts: allAccounts,
      selectedId: selectedAccountId,
      prevAgyVerifiedId: prevAgyVerifiedIdRef.current,
      bridge: bridgeStatus,
    });
    prevAgyVerifiedIdRef.current = bridgeStatus?.agyVerifiedId ?? null;

    if (resolvedId !== selectedAccountId) {
      setSelectedAccountId(resolvedId);
      setSelectedDetail(null);
      if (resolvedId && isWeb) {
        try {
          localStorage.setItem("qp.selectedAccountId", resolvedId);
        } catch {
          // Ignore
        }
      }
    }
  }, [allAccounts, selectedAccountId, bridgeStatus, isWeb, adapter]);

  const activeAccount = React.useMemo(
    () =>
      allAccounts.find((a) => a.id === selectedAccountId) ??
      allAccounts[0] ??
      null,
    [allAccounts, selectedAccountId],
  );

  React.useEffect(() => {
    if (!selectedDetail) return;
    const acc = allAccounts.find((a) => a.id === selectedDetail.accountId);
    if (!acc || acc.id !== activeAccount?.id) {
      setSelectedDetail(null);
      return;
    }
    const pool = acc.pools.find(
      (p) => p.id === selectedDetail.poolId && p.enabled,
    );
    if (!pool) {
      setSelectedDetail(null);
    }
  }, [allAccounts, activeAccount?.id, selectedDetail]);

  const isBindPickerVisible = Boolean(
    bindPickerOpen &&
      bridgeStatus?.hasPendingAgySnapshot &&
      adapter.onBindPendingAgy,
  );

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || panel) return;
      if (settingsOpen) {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(false);
      } else if (isBindPickerVisible) {
        e.preventDefault();
        e.stopPropagation();
        setBindPickerOpen(false);
      } else if (selectedDetail) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedDetail(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [settingsOpen, isBindPickerVisible, selectedDetail, panel]);

  const showToast = React.useCallback((kind: "info" | "error", text: string) => {
    setToast({ kind, text });
  }, []);

  const copyTextWithFallback = React.useCallback(
    async (value: string): Promise<boolean> => {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(value);
          return true;
        } catch {
          // Fall through to legacy textarea copy
        }
      }
      if (typeof document === "undefined") {
        return false;
      }
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      try {
        textarea.focus();
        textarea.select();
        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        document.body.removeChild(textarea);
      }
    },
    [],
  );

  const handleCopyEmail = React.useCallback(
    async (
      value: string,
      account?: AccountDto,
      options?: { silent?: boolean },
    ) => {
      try {
        const copied = await copyTextWithFallback(value);
        if (!copied) {
          if (!options?.silent) showToast("error", "复制失败，请手动复制");
          return;
        }
        if (account && adapter.onCopyEmail) {
          await adapter.onCopyEmail(value, account);
        }
        if (!options?.silent) {
          showToast("info", `已复制 ${value}`);
        }
      } catch {
        if (!options?.silent) showToast("error", "复制失败，请手动复制");
      }
    },
    [adapter, copyTextWithFallback, showToast],
  );

  const handleSelectAccount = React.useCallback(
    (accountId: string) => {
      userSwitchedRef.current = true;
      setSelectedAccountId(accountId);
      setSelectedDetail(null);
      if (isWeb) {
        try {
          localStorage.setItem("qp.selectedAccountId", accountId);
        } catch {
          // Ignore
        }
      } else {
        void Promise.resolve(adapter.onSelectAccount?.(accountId)).catch(() => {
          // Non-fatal config persistence error
        });
      }
    },
    [adapter, isWeb],
  );

  const handleSelectPool = React.useCallback(
    (accountId: string, pool: QuotaPoolDto) => {
      setSelectedDetail((prev) =>
        prev?.accountId === accountId && prev.poolId === pool.id
          ? null
          : { accountId, poolId: pool.id },
      );
    },
    [],
  );

  const recommendations = React.useMemo(
    () =>
      computeRecommendations(
        allAccounts.map((a) =>
          !isWeb && bridgeStatus?.agyVerifiedId !== a.id
            ? {
                ...a,
                pools: a.pools.filter((p) => p.category !== "antigravity"),
              }
            : a,
        ),
        data.settings,
        now,
      ),
    [allAccounts, isWeb, bridgeStatus?.agyVerifiedId, data.settings, now],
  );

  const cssVars = {
    "--qp-bg": tokens.bg,
    "--qp-surface": tokens.surface,
    "--qp-surface-2": tokens.surface2,
    "--qp-chrome": tokens.chrome,
    "--qp-accent": tokens.accent,
    "--qp-accent-soft": tokens.accentSoft,
    "--qp-border": tokens.border,
    "--qp-border-strong": tokens.borderStrong,
    "--qp-text": tokens.text,
    "--qp-text-secondary": tokens.textSecondary,
    "--qp-text-muted": tokens.textMuted,
    "--qp-track": tokens.track,
    "--qp-tick": tokens.tick,
  } as React.CSSProperties;

  const cloudSyncState = bridgeStatus?.cloudSyncState ?? "idle";
  const cloudSyncText = React.useMemo(() => {
    if (adapter.mode === "web") {
      return `面板更新 · ${formatSyncAgo(data.serverTime, now) ?? "刚刚"}`;
    }
    switch (cloudSyncState) {
      case "syncing":
        return "云端同步中...";
      case "offline":
        return "云端离线";
      case "disabled":
        return "仅本机";
      case "synced": {
        const ago = formatSyncAgo(bridgeStatus?.lastCloudSyncAt, now);
        return ago ? `云端 · ${ago}` : "云端已同步";
      }
      default:
        return bridgeStatus?.cloudSyncUrl ? "云端待命" : "仅本机";
    }
  }, [
    adapter.mode,
    cloudSyncState,
    bridgeStatus?.lastCloudSyncAt,
    bridgeStatus?.cloudSyncUrl,
    data.serverTime,
    now,
  ]);

  return (
    <div
      data-hud-theme={resolvedTheme}
      style={{
        ...cssVars,
        backgroundColor: "var(--qp-bg)",
        color: "var(--qp-text)",
        borderColor: "var(--qp-border)",
      }}
      className={cn(
        "relative flex flex-col overflow-hidden border font-sans antialiased",
        isWeb
          ? "min-h-[460px] w-full rounded-2xl shadow-xl"
          : "h-full w-full rounded-none",
        className,
      )}
    >
      {/* 44px Integrated Draggable Titlebar with Account Switcher */}
      <HudTitlebar
        accounts={allAccounts}
        activeAccount={activeAccount}
        adapter={adapter}
        bridgeStatus={bridgeStatus}
        now={now}
        isDark={isDark}
        settingsOpen={settingsOpen}
        onSelectAccount={handleSelectAccount}
        onAddAccount={() => setPanel("add")}
        onManageAccount={(id) => setPanel(id)}
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
        onNotify={showToast}
      />

      {!isWeb && (adapter.appUpdate?.available || adapter.appUpdateProgress) ? (
        <div
          role="status"
          className={cn(
            "shrink-0 border-b px-3 py-1.5 text-[11px]",
            isDark
              ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
              : "border-cyan-600/25 bg-cyan-500/10 text-cyan-900",
          )}
        >
          {adapter.appUpdateProgress ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>
                  {adapter.appUpdateProgress.stage === "downloading"
                    ? `正在下载更新${adapter.appUpdateProgress.percent != null ? ` ${adapter.appUpdateProgress.percent}%` : ""}…`
                    : adapter.appUpdateProgress.stage === "installing"
                      ? "正在校验并安装更新…"
                      : "正在重启应用…"}
                </span>
                {adapter.appUpdateProgress.percent != null ? (
                  <span className="tabular-nums opacity-80">
                    {adapter.appUpdateProgress.percent}%
                  </span>
                ) : null}
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-current/15">
                <div
                  className="h-full rounded-full bg-[var(--qp-accent)] transition-all duration-150"
                  style={{
                    width: `${adapter.appUpdateProgress.percent ?? 35}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">
                发现新版本 v{adapter.appUpdate?.latestVersion}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {adapter.onInstallAppUpdate ? (
                  <button
                    type="button"
                    onClick={() =>
                      void Promise.resolve(adapter.onInstallAppUpdate?.()).catch(
                        (err) =>
                          showToast(
                            "error",
                            err instanceof Error ? err.message : "在线更新失败",
                          ),
                      )
                    }
                    className="cursor-pointer rounded-md bg-[var(--qp-accent)] px-2 py-0.5 text-[11px] font-semibold text-slate-950 hover:opacity-90"
                  >
                    一键更新
                  </button>
                ) : null}
                {adapter.onDismissAppUpdate ? (
                  <button
                    type="button"
                    onClick={() => adapter.onDismissAppUpdate?.()}
                    className="cursor-pointer rounded-md border border-current/25 px-2 py-0.5 text-[11px] opacity-85 hover:bg-white/10"
                  >
                    稍后
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Focused Single-Account Body */}
      <main className="min-h-0 flex-1 overflow-y-auto">
        {!activeAccount ? (
          <div className="p-4">
            <div
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-5 py-10 text-center"
              style={{
                backgroundColor: "var(--qp-surface)",
                borderColor: "var(--qp-border-strong)",
              }}
            >
              <p className="text-[14px] font-semibold text-[var(--qp-text)]">
                暂无账号
              </p>
              <p className="max-w-[300px] text-[12px] leading-relaxed text-[var(--qp-text-muted)]">
                {isWeb
                  ? "添加 Google 账号，或通过 Chrome 扩展 / 桌面端自动同步权益与用量。"
                  : "连接日常 Chrome 或添加邮箱即可开始记录 Antigravity 与 Google AI 用量。"}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {adapter.onAddEmails ? (
                  <button
                    type="button"
                    onClick={() => setPanel("add")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg bg-[var(--qp-accent)] px-3.5 text-[12px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer",
                      isWeb ? "min-h-[40px] sm:min-h-[32px]" : "h-[32px]",
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加 Google 账号</span>
                  </button>
                ) : null}
                {adapter.onPullCloudNow &&
                bridgeStatus?.cloudSyncState !== "disabled" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void Promise.resolve(adapter.onPullCloudNow?.()).catch(
                        (err) =>
                          showToast(
                            "error",
                            err instanceof Error ? err.message : "云端拉取失败",
                          ),
                      )
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3.5 text-[12px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer",
                      isWeb ? "min-h-[40px] sm:min-h-[32px]" : "h-[32px]",
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface-2)",
                      borderColor: "var(--qp-border)",
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>从云端拉取</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <SingleAccountView
            account={activeAccount}
            alerts={data.alerts}
            recommendations={recommendations}
            now={now}
            isDark={isDark}
            adapter={adapter}
            bridgeStatus={bridgeStatus}
            selectedDetail={selectedDetail}
            dismissedError={dismissedError}
            onDismissError={setDismissedError}
            onSelectPool={handleSelectPool}
            onCloseDetail={() => setSelectedDetail(null)}
            onManage={() => setPanel(activeAccount.id)}
            onCopyEmail={(email, acc, opts) =>
              handleCopyEmail(email, acc, opts)
            }
            onNotify={showToast}
          />
        )}
      </main>

      {/* Inline Pending AGY Snapshot Quick-Bind Picker */}
      {isBindPickerVisible ? (
        <div
          className="shrink-0 border-t px-3.5 py-2.5 text-[12px]"
          style={{
            backgroundColor: "var(--qp-surface-2)",
            borderColor: "var(--qp-border-strong)",
          }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--qp-text)]">
              选择接收本次 Antigravity 快照的账号
              {bridgeStatus?.pendingAgySummary
                ? `（${bridgeStatus.pendingAgySummary}）`
                : ""}
            </span>
            <button
              type="button"
              onClick={() => setBindPickerOpen(false)}
              className={cn(
                "rounded px-2 text-[11px] text-[var(--qp-text-muted)] hover:text-[var(--qp-text)] cursor-pointer",
                isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[24px]",
              )}
            >
              取消
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allAccounts.map((acc) => (
              <button
                key={acc.id}
                type="button"
                disabled={bindingAgyId !== null}
                onClick={() => {
                  setBindingAgyId(acc.id);
                  void Promise.resolve(adapter.onBindPendingAgy?.(acc.id))
                    .then(() => {
                      setBindPickerOpen(false);
                      showToast("info", `已绑定 AGY 快照至 ${acc.name}`);
                    })
                    .catch((err) =>
                      showToast(
                        "error",
                        err instanceof Error ? err.message : "AGY 绑定失败",
                      ),
                    )
                    .finally(() => setBindingAgyId(null));
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                  isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[26px]",
                )}
                style={{
                  backgroundColor: "var(--qp-surface)",
                  borderColor: "var(--qp-border)",
                }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: acc.colorTag || "#06B6D4" }}
                />
                <span>{acc.name}</span>
                <Check className="h-3 w-3 text-[var(--qp-accent)]" />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* 2s Floating Toast Banner */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "pointer-events-none absolute bottom-9 left-1/2 z-40 -translate-x-1/2 rounded-full border px-3 py-1 text-[12px] font-medium shadow-lg",
            toast.kind === "error"
              ? isDark
                ? "border-rose-500/50 bg-rose-950/95 text-rose-200"
                : "border-rose-500/50 bg-rose-50 text-rose-800"
              : isDark
                ? "border-cyan-500/45 bg-slate-900/95 text-cyan-200"
                : "border-cyan-600/40 bg-white/95 text-cyan-900",
          )}
        >
          {toast.text}
        </div>
      ) : null}

      {/* 30px Footer Rail */}
      <footer
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-t px-3.5 text-[11px]",
          isWeb ? "min-h-[44px] py-1 sm:min-h-[30px] sm:py-0" : "h-[30px]",
        )}
        style={{
          backgroundColor: "var(--qp-chrome)",
          borderColor: "var(--qp-border)",
        }}
      >
        {/* Left: AGY Hook status / 1-click enable / 1-click bind */}
        <div className="flex min-w-0 items-center gap-2">
          {bridgeStatus?.hasPendingAgySnapshot && adapter.onBindPendingAgy ? (
            <button
              type="button"
              onClick={() => setBindPickerOpen((prev) => !prev)}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 font-semibold cursor-pointer",
                isWeb ? "min-h-[40px] sm:min-h-[24px]" : "h-[22px]",
                isDark
                  ? "bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                  : "bg-amber-500/20 text-amber-800 hover:bg-amber-500/30",
              )}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <span className="truncate">确认 Antigravity 归属</span>
            </button>
          ) : bridgeStatus?.agyHooksInstalled ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--qp-text-secondary)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              <span className="truncate">
                Antigravity ·{" "}
                {bridgeStatus.agyActiveEmail ? "已收到上报" : "监听中"}
              </span>
            </span>
          ) : adapter.onInstallAgyHooks ? (
            <button
              type="button"
              onClick={() =>
                void Promise.resolve(adapter.onInstallAgyHooks?.(false))
                  .then(() => showToast("info", "已开启 AGY 自动上报"))
                  .catch((err) =>
                    showToast(
                      "error",
                      err instanceof Error ? err.message : "AGY Hook 配置失败",
                    ),
                  )
              }
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 font-medium text-[var(--qp-accent)] hover:bg-[var(--qp-accent-soft)] cursor-pointer",
                isWeb ? "min-h-[40px] sm:min-h-[24px]" : "h-[22px]",
              )}
            >
              <span>开启 Antigravity 自动上报</span>
            </button>
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--qp-text-muted)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--qp-accent)]" />
              <span className="truncate">
                {bridgeStatus?.agyActiveEmail
                  ? `AGY · ${bridgeStatus.agyActiveEmail}`
                  : `${allAccounts.length} 个账号`}
              </span>
            </span>
          )}
        </div>

        {/* Right: Chrome link + Cloud sync status + desktop shortcut badge */}
        <div className="flex shrink-0 items-center gap-2.5 text-[var(--qp-text-muted)] tabular-nums">
          {adapter.onOpenSource ? (
            <button
              type="button"
              onClick={() => setPanel("add")}
              className="cursor-pointer font-medium text-[var(--qp-accent)] hover:underline"
            >
              {bridgeStatus?.chromeConnected ? "Chrome 已连接" : "连接 Chrome"}
            </button>
          ) : null}

          <span className="inline-flex items-center gap-1">
            {cloudSyncState === "offline" ? (
              <CloudOff className="h-3 w-3 text-rose-400" />
            ) : (
              <Cloud
                className={cn(
                  "h-3 w-3",
                  cloudSyncState === "syncing" &&
                    "animate-pulse text-[var(--qp-accent)]",
                )}
              />
            )}
            <span>{cloudSyncText}</span>
          </span>

          {adapter.mode === "desktop" && bridgeStatus?.shortcut ? (
            <kbd
              className="rounded border px-1.5 py-[1px] text-[10px] font-medium text-[var(--qp-text-secondary)]"
              style={{
                backgroundColor: "var(--qp-surface)",
                borderColor: "var(--qp-border)",
              }}
            >
              {bridgeStatus.shortcut}
            </kbd>
          ) : null}
        </div>
      </footer>

      {panel ? (
        <AccountPanel
          key={panel}
          accounts={allAccounts}
          onManage={setPanel}
          account={allAccounts.find((a) => a.id === panel)}
          adapter={adapter}
          bridgeStatus={bridgeStatus}
          onClose={(message, focusEmail) => {
            if (focusEmail) {
              pendingFocusEmailRef.current = focusEmail.trim().toLowerCase();
            }
            setPanel(null);
            if (message) showToast("info", message);
          }}
        />
      ) : null}

      {/* Settings Drawer Overlay */}
      <HudSettingsDrawer
        open={settingsOpen}
        accounts={allAccounts}
        settings={data.settings}
        theme={theme}
        isDark={isDark}
        adapter={adapter}
        bridgeStatus={bridgeStatus}
        onClose={() => setSettingsOpen(false)}
        onNotify={showToast}
      />
    </div>
  );
}
