"use client";

import * as React from "react";
import { Check, Cloud, CloudOff, Plus, RefreshCw } from "lucide-react";
import {
  resolveAccountCloudPool,
  resolveAccountCreditsPool,
} from "@/lib/quota/hud-metrics";
import { computeRecommendations } from "@/lib/quota/recommender";
import { cn, formatSyncAgo } from "@/lib/utils";
import type { AccountDto, DashboardData, QuotaPoolDto } from "@/types/quota";
import { AccountPanel } from "./account-panel";
import { HudAccountRow } from "./hud-account-row";
import { HudSettingsDrawer } from "./hud-settings-drawer";
import { PilotRibbon } from "./pilot-ribbon";
import {
  filterAccountPoolsForHudTab,
  getHudThemeTokens,
  hasVerifiedSource,
  resolveClientAccounts,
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
  addRequest?: number;
  onSettingsOpenChange?: (open: boolean) => void;
  onDetailOpenChange?: (open: boolean) => void;
  className?: string;
}

const FILTER_TABS: Array<{ id: HudFilterMode; label: string }> = [
  { id: "all", label: "总览" },
  { id: "gemini", label: "Gemini" },
  { id: "agy", label: "Antigravity" },
  { id: "benefits", label: "权益账单" },
];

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
 * Shared Radar Telemetry HUD (Design ③ · 双环领航舱) for both Tauri desktop popover and Next.js web/mobile viewer.
 */
export function RadarTelemetryHud({
  data,
  adapter,
  bridgeStatus,
  theme = "dark",
  initialFilter = "all",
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
  const [filter, setFilter] = React.useState<HudFilterMode>(initialFilter);
  const [selectedDetail, setSelectedDetail] = React.useState<{
    accountId: string;
    poolId: string;
  } | null>(null);
  const [panel, setPanel] = React.useState<string | null>(null);
  const [dismissedError, setDismissedError] = React.useState("");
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
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [bindPickerOpen, setBindPickerOpen] = React.useState(false);
  const [bindingAgyId, setBindingAgyId] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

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

  React.useEffect(() => {
    if (!selectedDetail) return;
    const acc = data.accounts.find((a) => a.id === selectedDetail.accountId);
    if (!acc) {
      setSelectedDetail(null);
      return;
    }
    const pool = acc.pools.find(
      (p) => p.id === selectedDetail.poolId && p.enabled,
    );
    if (!pool) {
      setSelectedDetail(null);
      return;
    }
    const inActiveTab = filterAccountPoolsForHudTab(acc.pools, filter).some(
      (p) => p.id === pool.id,
    );
    const isBenefitSideTarget =
      pool.id === resolveAccountCreditsPool(acc.pools)?.id ||
      pool.id === resolveAccountCloudPool(acc.pools)?.id;
    const overviewBenefit = filter === "all" && filterAccountPoolsForHudTab(acc.pools,"benefits").some(p => p.id === pool.id);
    if (!inActiveTab && !isBenefitSideTarget && !overviewBenefit) {
      setSelectedDetail(null);
    }
  }, [data.accounts, filter, selectedDetail]);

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

  const copyTextWithFallback = React.useCallback(async (value: string): Promise<boolean> => {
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
  }, []);

  const handleCopyEmail = React.useCallback(
    async (value: string, account?: AccountDto) => {
      try {
        const copied = await copyTextWithFallback(value);
        if (!copied) {
          showToast("error", "复制失败，请手动复制");
          return;
        }
        if (account && adapter.onCopyEmail) {
          await adapter.onCopyEmail(value, account);
        }
        showToast("info", `已复制 ${value}`);
      } catch {
        showToast("error", "复制失败，请手动复制");
      }
    },
    [adapter, copyTextWithFallback, showToast],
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

  const allAccounts = React.useMemo(
    () => [...data.accounts].sort((a, b) => a.sortOrder - b.sortOrder),
    [data.accounts],
  );
  const sortedAccounts = React.useMemo(
    () => allAccounts.filter(a => hasVerifiedSource(a,bridgeStatus)),
    [allAccounts,bridgeStatus],
  );
  const recommendations = React.useMemo(() => computeRecommendations(
    sortedAccounts.map(a => !isWeb && bridgeStatus?.agyVerifiedId !== a.id
      ? {...a, pools:a.pools.filter(p=>p.category !== "antigravity")} : a),
    data.settings, now), [sortedAccounts,isWeb,bridgeStatus?.agyVerifiedId,data.settings,now]);
  const alerts = data.alerts.filter(alert => sortedAccounts.some(a => a.id === alert.accountId));
  // Client selections are local to this device. They never switch a Google session.
  const [marked, setMarked] = React.useState({ gemini: "", agy: "" });
  const [savingClient, setSavingClient] = React.useState(false);
  React.useEffect(() => {
    try {
      setMarked({ gemini: localStorage.getItem("qp.gemini") ?? "", agy: localStorage.getItem("qp.agy") ?? "" });
    } catch { /* Temporary selections still work when local storage is disabled. */ }
  }, []);
  const clients = resolveClientAccounts(sortedAccounts, marked.gemini, isWeb
    ? { agyBoundAccountId: marked.agy, agyBindingConfirmed: !!marked.agy }
    : bridgeStatus ?? {});
  const markClient = async (product: "gemini" | "agy", id: string) => {
    setSavingClient(true);
    try {
      if (product === "agy" && !isWeb) {
        if (id && bridgeStatus?.hasPendingAgySnapshot) {
          await adapter.onBindPendingAgy?.(id);
        } else {
          await adapter.onSaveDesktopConfig?.({ agyBoundAccountId: id || null });
        }
        showToast("info", id ? "无邮箱的 Antigravity 上报将归入此账号" : "已取消指定，无邮箱时将询问归属");
      } else {
        setMarked(prev => ({ ...prev, [product]: id }));
        localStorage.setItem("qp." + product, id);
        showToast("info", id ? "仅在本机标记，客户端登录不变" : "已取消标记");
      }
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "无法保存账号选择");
    } finally {
      setSavingClient(false);
    }
  };

  const orderedAccountIds = React.useMemo(
    () => sortedAccounts.map((a) => a.id),
    [sortedAccounts],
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
          ? "min-h-[420px] w-full rounded-2xl shadow-xl"
          : "h-full w-full rounded-none sm:rounded-xl",
        className,
      )}
    >
      {/* Top 2px Cyan Edge + 42px Pilot Ribbon + Collapsible Alert Chip */}
      <PilotRibbon
        accounts={sortedAccounts}
        recommendations={recommendations}
        alerts={alerts}
        adapter={adapter}
        bridgeStatus={bridgeStatus}
        isDark={isDark}
        settingsOpen={settingsOpen}
        onAddAccount={() => setPanel("add")}
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
        onCopyEmail={(email, acc) => void handleCopyEmail(email, acc)}
        onNotify={showToast}
      />

      {sortedAccounts.length > 0 && (
        <div aria-label="各客户端账号" className="grid shrink-0 grid-cols-2 gap-2 border-b border-[var(--qp-border)] bg-[var(--qp-surface)] px-3 py-1.5">
          {(["gemini", "agy"] as const).map(product => {
            const agy = product === "agy";
            const name = agy ? "Antigravity" : "Gemini";
            const source = agy && !isWeb ? bridgeStatus?.agyVerifiedId === clients.agy ? "本机 CLI" : clients.agySource
              : !agy && !marked.gemini && clients.gemini ? "最近网页" : "手选标记";
            const current = sortedAccounts.find(a => a.id === clients[product]);
            const email = current?.emailHint || current?.name;
            const reported = source === "上报";
            return <label key={product} className="min-w-0 text-[11px]">
              <span className="flex items-center gap-1 font-semibold">
                <span className={cn("h-1.5 w-1.5 rounded-full", agy ? "bg-violet-400" : "bg-cyan-500")}/>
                {name}
                <span className="truncate font-normal text-[var(--qp-text-muted)]">· {source}</span>
              </span>
              <select aria-label={name + " 客户端账号"} disabled={savingClient}
                title={agy && !isWeb ? "带邮箱时按上报邮箱记录。手动指定仅用于无邮箱的上报。" : "默认显示最近使用的 Gemini 网页账号，可手动标记客户端，登录不变。"}
                className={cn("w-full min-w-0 cursor-pointer truncate rounded-md border border-[var(--qp-border)] bg-[var(--qp-surface-2)] px-1 text-xs font-medium", isWeb ? "min-h-10" : "h-6")}
                value={reported ? "reported" : clients[product]}
                onChange={e => void markClient(product, e.target.value)}>
                {reported && <option value="reported" disabled>{email}</option>}
                <option value="">{agy && !isWeb ? (bridgeStatus?.hasPendingAgySnapshot ? "选择本次归属" : "不指定默认账号") : "标记正在使用的账号"}</option>
                {sortedAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.emailHint || a.name}</option>
                ))}
              </select>
            </label>;
          })}
        </div>
      )}

      {/* 30px Dimension Filter Bar */}
      <nav
        aria-label="维度筛选"
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-b px-3",
          isWeb ? "min-h-[44px] py-1 sm:min-h-[32px] sm:py-0" : "h-[30px]",
        )}
        style={{
          backgroundColor: "var(--qp-bg)",
          borderColor: "var(--qp-border)",
        }}
      >
        <div className="flex items-center gap-1 overflow-x-auto">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter(tab.id);
                  setSelectedDetail(null);
                }}
                className={cn(
                  "shrink-0 rounded-md px-2 text-[12px] font-medium transition-colors cursor-pointer",
                  isWeb ? "min-h-[40px] sm:min-h-[24px]" : "h-[22px]",
                  active
                    ? "bg-[var(--qp-accent-soft)] text-[var(--qp-accent)] font-semibold"
                    : "text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)]",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          className={cn(
            "shrink-0 items-center gap-1.5 text-[11px] text-[var(--qp-text-muted)]",
            isWeb ? "hidden sm:flex" : "flex",
          )}
        >
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>外环7d</span>
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#06B6D4]" />
            <span>内环5h</span>
          </span>
        </div>
      </nav>

      {bridgeStatus?.collectorBusy && !isWeb ? (
        <div role="status" className="flex shrink-0 items-center justify-between gap-2 bg-[var(--qp-accent-soft)] px-3 py-1 text-xs">
          <span>{bridgeStatus.refreshProgressLabel || "正在同步…"}</span>
          {adapter.onCancelCollector && <button type="button" className="cursor-pointer px-1 py-1 font-medium" onClick={() => void adapter.onCancelCollector!().catch(err => showToast("error", err.message))}>取消</button>}
        </div>
      ) : collectorError && collectorError !== dismissedError ? (
        <div role="alert" className="flex max-h-20 shrink-0 items-center justify-between gap-2 overflow-y-auto bg-amber-500/15 px-3 py-2 text-xs">
          <span className="break-words">{collectorError}</span>
          <button className="shrink-0 cursor-pointer" type="button" onClick={() => setDismissedError(collectorError)}>知道了</button>
        </div>
      ) : null}

      {!isWeb && (filter === "agy" || filter === "all") && (bridgeStatus?.agyPolling || bridgeStatus?.agyPollError) && (
        <div role="status" className="shrink-0 border-b border-[var(--qp-border)] bg-[var(--qp-surface)] px-3 py-1 text-[11px] text-[var(--qp-text-secondary)]">
          {bridgeStatus.agyPolling ? "正在查询 Antigravity 当前登录账号…" : bridgeStatus.agyPollError}
        </div>
      )}
      {/* Account Telemetry Rows */}
      <main className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2.5 py-2">
        {sortedAccounts.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed px-4 py-8 text-center"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border-strong)",
            }}
          >
            <p className="text-[13px] font-semibold text-[var(--qp-text)]">
              暂无已认证的账号
            </p>
            <p className="max-w-[300px] text-[12px] text-[var(--qp-text-muted)]">
              {isWeb ? "请通过扩展或桌面端完成认证同步，单独添加邮箱不会显示。" : "连接日常 Chrome 后即可自动识别账号和用量，无需填写余额。"}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {adapter.onAddEmails ? (
                <button
                  type="button"
                  onClick={() => setPanel("add")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg bg-[var(--qp-accent)] px-3 text-[12px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer",
                    isWeb ? "min-h-[40px] sm:min-h-[30px]" : "h-[30px]",
                  )}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添加 Google 账号</span>
                </button>
              ) : null}
              {allAccounts.length === 0 && adapter.onPullCloudNow && bridgeStatus?.cloudSyncState !== "disabled" ? (
                <button
                  type="button"
                  onClick={() =>
                    void Promise.resolve(adapter.onPullCloudNow?.()).catch((err) =>
                      showToast(
                        "error",
                        err instanceof Error ? err.message : "云端拉取失败",
                      ),
                    )
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer",
                    isWeb ? "min-h-[40px] sm:min-h-[30px]" : "h-[30px]",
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
        ) : (
          sortedAccounts.map((account, index) => (
            <HudAccountRow
              key={account.id}
              account={account}
              marked={filter === "gemini" ? clients.gemini === account.id : filter === "agy" ? clients.agy === account.id : false}
              now={now}
              filter={filter}
              isDark={isDark}
              adapter={adapter}
              bridgeStatus={bridgeStatus}
              recommendations={recommendations}
              selectedPoolId={
                selectedDetail?.accountId === account.id
                  ? selectedDetail.poolId
                  : null
              }
              orderedAccountIds={orderedAccountIds}
              accountIndex={index}
              onManage={() => setPanel(account.id)}
              onSelectPool={handleSelectPool}
              onCloseDetail={() => setSelectedDetail(null)}
              onCopyEmail={(email, acc) => void handleCopyEmail(email, acc)}
              onNotify={showToast}
            />
          ))
        )}
      </main>

      {/* Inline Pending AGY Snapshot Quick-Bind Picker */}
      {isBindPickerVisible ? (
        <div
          className="shrink-0 border-t px-3 py-2 text-[12px]"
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
            {sortedAccounts.map((acc) => (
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

      {/* 28px Footer Rail */}
      <footer
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-t px-3 text-[11px]",
          isWeb ? "min-h-[44px] py-1 sm:min-h-[28px] sm:py-0" : "h-[28px]",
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
                Antigravity · {bridgeStatus.agyActiveEmail ? "已收到上报" : "监听中"}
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
                  : `${sortedAccounts.length} 个账号`}
              </span>
            </span>
          )}
        </div>

        {/* Right: Cloud sync status + desktop shortcut badge */}
        <div className="flex shrink-0 items-center gap-2 text-[var(--qp-text-muted)] tabular-nums">
          {adapter.onOpenSource && <button type="button" onClick={() => setPanel("add")}
            className="cursor-pointer font-medium text-[var(--qp-accent)]">
            {bridgeStatus?.chromeConnected ? "Chrome 已连接" : "连接 Chrome"}
          </button>}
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

      {panel && <AccountPanel key={panel} accounts={allAccounts} onManage={setPanel}
        account={allAccounts.find(a => a.id === panel)}
        adapter={adapter} bridgeStatus={bridgeStatus}
        onClose={message => {
          setPanel(null);
          if (message) showToast("info", message);
        }}
      />}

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
