"use client";

import * as React from "react";
import { Info, Loader2, Zap } from "lucide-react";
import { TopNav, type DashboardViewMode } from "@/components/layout/top-nav";
import { CompactSummaryBar } from "@/components/dashboard/compact-summary-bar";
import { AccountGrid } from "@/components/dashboard/account-grid";
import { BenefitGroupView } from "@/components/dashboard/benefit-group-view";
import { AccountDialog } from "@/components/modals/account-dialog";
import { SettingsSheet } from "@/components/modals/settings-sheet";
import type { PoolUpdatePayload } from "@/components/pools/compact-pool-row";
import { computeAlerts } from "@/lib/quota/alerts";
import { percentageToStatus, statusToPercentage } from "@/lib/quota/pace";
import { computeRecommendations } from "@/lib/quota/recommender";
import type {
  AccountDto,
  AlertItem,
  AppSettingDto,
  CollectorStatusResponse,
  DashboardData,
  QuotaPoolDto,
  QuotaStatus,
} from "@/types/quota";

interface DashboardShellProps {
  initialData: DashboardData;
}

export function DashboardShell({ initialData }: DashboardShellProps) {
  const [data, setData] = React.useState<DashboardData>(initialData);
  const [now, setNow] = React.useState<Date>(() => new Date(initialData.serverTime));
  const [notice, setNotice] = React.useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const [dialogState, setDialogState] = React.useState<{
    open: boolean;
    mode: "create" | "edit";
    accountId: string | null;
  }>({
    open: false,
    mode: "create",
    accountId: null,
  });

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [viewMode, setViewMode] = React.useState<DashboardViewMode>("accounts");
  const [realOnly, setRealOnly] = React.useState(false);
  const [agyTargetId, setAgyTargetId] = React.useState<string>("");
  const [agyPromptOpen, setAgyPromptOpen] = React.useState(false);
  const [agyBindMode, setAgyBindMode] = React.useState<"existing" | "new_email">("existing");
  const [agyNewEmail, setAgyNewEmail] = React.useState("");
  const [agySyncing, setAgySyncing] = React.useState(false);
  const [collectorStatus, setCollectorStatus] =
    React.useState<CollectorStatusResponse | null>(null);
  const prevBusyRef = React.useRef(false);
  const isResettingRef = React.useRef(false);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem("qp_view_mode");
      if (saved === "accounts" || saved === "benefits") {
        setViewMode(saved);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleViewModeChange = React.useCallback((nextMode: DashboardViewMode) => {
    setViewMode(nextMode);
    try {
      window.localStorage.setItem("qp_view_mode", nextMode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const latestSyncedAt = React.useMemo(() => {
    let latestMs = -1;
    let latestIso: string | null = null;
    for (const acc of data.accounts) {
      if (!acc.lastSyncedAt) continue;
      const ms = new Date(acc.lastSyncedAt).getTime();
      if (!Number.isNaN(ms) && ms > latestMs) {
        latestMs = ms;
        latestIso = acc.lastSyncedAt;
      }
    }
    return latestIso;
  }, [data.accounts]);

  const editingAccount = React.useMemo(
    () => data.accounts.find((a) => a.id === dialogState.accountId) ?? null,
    [data.accounts, dialogState.accountId],
  );

  React.useEffect(() => {
    const bound = collectorStatus?.config.agyBoundAccountId;
    if (bound && data.accounts.some((a) => a.id === bound)) {
      setAgyTargetId(bound);
    } else if (!agyTargetId && data.accounts[0]) {
      setAgyTargetId(data.accounts[0].id);
    }
  }, [collectorStatus?.config.agyBoundAccountId, data.accounts, agyTargetId]);

  const displayedAccounts = React.useMemo(() => {
    if (!realOnly) return data.accounts;
    return data.accounts.map((acc) => ({
      ...acc,
      pools: acc.pools.filter((p) => p.lastUpdatedBy === "api"),
    }));
  }, [data.accounts, realOnly]);

  // Derive live recommendations & alerts immediately from displayed accounts + settings
  const liveRecommendations = React.useMemo(
    () => computeRecommendations(displayedAccounts, data.settings, now),
    [displayedAccounts, data.settings, now],
  );

  const liveAlerts = React.useMemo(
    () => computeAlerts(displayedAccounts, data.settings, now),
    [displayedAccounts, data.settings, now],
  );

  const refreshDashboard = React.useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (!res.ok) return;
      const next: DashboardData = await res.json();
      setData(next);
      setNow(new Date(next.serverTime));
    } catch {
      // Ignore transient background refresh failures
    }
  }, []);

  const fetchCollectorStatus = React.useCallback(async () => {
    try {
      const res = await fetch("/api/collector/status", { cache: "no-store" });
      if (!res.ok) return;
      const statusData: CollectorStatusResponse = await res.json();
      setCollectorStatus(statusData);

      const wasBusy = prevBusyRef.current;
      prevBusyRef.current = statusData.job.busy;

      if (wasBusy && !statusData.job.busy) {
        await refreshDashboard();
        if (statusData.job.phase === "done") {
          setNotice({
            kind: "info",
            text: statusData.job.message,
          });
        } else if (
          statusData.job.phase === "needs_login" ||
          statusData.job.phase === "error"
        ) {
          setNotice({
            kind: "error",
            text: statusData.job.message,
          });
        }
      }
    } catch {
      // Ignore transient collector status errors
    }
  }, [refreshDashboard]);

  React.useEffect(() => {
    void fetchCollectorStatus();
  }, [fetchCollectorStatus]);

  React.useEffect(() => {
    if (!collectorStatus?.job.busy) return;
    const timer = window.setInterval(() => {
      void fetchCollectorStatus();
    }, 1200);
    return () => window.clearInterval(timer);
  }, [collectorStatus?.job.busy, fetchCollectorStatus]);

  const handleConnectGoogleAccount = async (reloginAccountId?: string) => {
    try {
      const res = await fetch("/api/collector/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          reloginAccountId ? { accountId: reloginAccountId } : {},
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          kind: "error",
          text: json.error || "无法启动本机 Google 登录窗口",
        });
        return;
      }
      prevBusyRef.current = true;
      await fetchCollectorStatus();
    } catch {
      setNotice({ kind: "error", text: "启动本机登录失败，请确认服务正常运行" });
    }
  };

  const handleRefreshCollector = async (accountId?: string) => {
    try {
      const res = await fetch("/api/collector/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountId ? { accountId } : {}),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          kind: "error",
          text: json.error || "无法启动静默刷新任务",
        });
        return;
      }
      prevBusyRef.current = true;
      await fetchCollectorStatus();
    } catch {
      setNotice({ kind: "error", text: "发起刷新请求失败" });
    }
  };

  const handleCancelCollector = async () => {
    try {
      await fetch("/api/collector/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel: true }),
      });
      prevBusyRef.current = false;
      await fetchCollectorStatus();
    } catch {
      // Ignore cancel errors
    }
  };

  const boundAgyAccount = React.useMemo(() => {
    const boundId = collectorStatus?.config.agyBoundAccountId;
    if (!boundId) return null;
    return data.accounts.find((a) => a.id === boundId) ?? null;
  }, [collectorStatus?.config.agyBoundAccountId, data.accounts]);

  const executeAgySync = async (payload: {
    accountId?: string;
    accountEmail?: string;
    label: string;
  }) => {
    setAgySyncing(true);
    setNotice({
      kind: "info",
      text: `正在读取本机 Antigravity 真实额度并写入「${payload.label}」...`,
    });
    try {
      const res = await fetch("/api/collector/agy-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(payload.accountId ? { accountId: payload.accountId } : {}),
          ...(payload.accountEmail ? { accountEmail: payload.accountEmail } : {}),
          bindAsActive: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          kind: "error",
          text: json.error || "读取本机 Antigravity 配额失败",
        });
        return;
      }
      setAgyPromptOpen(false);
      setAgyNewEmail("");
      await Promise.all([refreshDashboard(), fetchCollectorStatus()]);
      setNotice({
        kind: "info",
        text: `已将本机 Antigravity 真实额度同步到「${json.account?.name || payload.label}」：${json.summary}`,
      });
    } catch {
      setNotice({ kind: "error", text: "调用本机 Antigravity 同步失败" });
    } finally {
      setAgySyncing(false);
    }
  };

  const handleOpenAgyPromptForAccount = (account: AccountDto) => {
    setAgyBindMode("existing");
    setAgyTargetId(account.id);
    setAgyPromptOpen(true);
  };

  const triggerAutoReset = React.useCallback(async () => {
    if (isResettingRef.current) return;
    isResettingRef.current = true;
    try {
      const res = await fetch("/api/pools/auto-reset", { method: "POST" });
      if (!res.ok) return;
      const payload = await res.json();
      if (payload.dashboard) {
        setData(payload.dashboard);
        setNow(new Date(payload.dashboard.serverTime));
      }
      if (typeof payload.resetCount === "number" && payload.resetCount > 0) {
        setNotice({
          kind: "info",
          text: `自动复位引擎已将 ${payload.resetCount} 个到期额度池恢复至满血。`,
        });
      }
    } catch {
      // Ignore transient network errors
    } finally {
      isResettingRef.current = false;
    }
  }, []);

  // Tick every 10s for responsive countdowns and immediate due auto-reset
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      const currentNow = new Date();
      setNow(currentNow);

      const hasDuePool = data.accounts.some((acc) =>
        acc.pools.some(
          (p) => p.nextResetAt && new Date(p.nextResetAt).getTime() <= currentNow.getTime(),
        ),
      );
      if (hasDuePool) {
        void triggerAutoReset();
      }
    }, 10_000);

    return () => window.clearInterval(timer);
  }, [data.accounts, triggerAutoReset]);

  // Periodic 30s background check as specified in PRD §5.4
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      void triggerAutoReset();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [triggerAutoReset]);

  const replacePoolInState = (updatedPool: QuotaPoolDto) => {
    setData((prev) => ({
      ...prev,
      accounts: prev.accounts.map((acc) =>
        acc.id !== updatedPool.accountId
          ? acc
          : {
              ...acc,
              pools: acc.pools.map((p) =>
                p.id === updatedPool.id ? updatedPool : p,
              ),
            },
      ),
    }));
  };

  const patchPoolRequest = async (
    pool: QuotaPoolDto,
    optimisticPool: QuotaPoolDto,
    body: Record<string, unknown>,
  ) => {
    const snapshot = data;
    replacePoolInState(optimisticPool);

    try {
      const res = await fetch(`/api/pools/${pool.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "更新失败");
      }
      replacePoolInState(json.pool);
    } catch (err) {
      setData(snapshot);
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "操作失败，已回滚",
      });
    }
  };

  const handleStatusChange = (pool: QuotaPoolDto, nextStatus: QuotaStatus) => {
    const nowIso = new Date().toISOString();
    let optimisticResetAt = pool.nextResetAt;

    if (nextStatus === "limited" && pool.resetType === "rolling_cooldown") {
      const hours = pool.cooldownHours && pool.cooldownHours > 0 ? pool.cooldownHours : 5;
      optimisticResetAt = new Date(Date.now() + hours * 3_600_000).toISOString();
    } else if (nextStatus === "full" && pool.resetType === "rolling_cooldown") {
      optimisticResetAt = null;
    }

    const optimisticPool: QuotaPoolDto = {
      ...pool,
      status: nextStatus,
      percentage: statusToPercentage(nextStatus),
      nextResetAt: optimisticResetAt,
      lastUpdatedBy: "manual",
      updatedAt: nowIso,
    };

    void patchPoolRequest(pool, optimisticPool, { status: nextStatus });
  };

  const handleSetPercentage = (pool: QuotaPoolDto, percentage: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
    const nowIso = new Date().toISOString();
    let optimisticResetAt = pool.nextResetAt;

    const derivedStatus = percentageToStatus(clamped);
    if (derivedStatus === "limited" && pool.resetType === "rolling_cooldown") {
      const hours = pool.cooldownHours && pool.cooldownHours > 0 ? pool.cooldownHours : 5;
      optimisticResetAt = new Date(Date.now() + hours * 3_600_000).toISOString();
    } else if (derivedStatus === "full" && pool.resetType === "rolling_cooldown") {
      optimisticResetAt = null;
    }

    const optimisticPool: QuotaPoolDto = {
      ...pool,
      percentage: clamped,
      status: pool.mode === "status" ? derivedStatus : pool.status,
      nextResetAt: optimisticResetAt,
      lastUpdatedBy: "manual",
      updatedAt: nowIso,
    };

    void patchPoolRequest(pool, optimisticPool, { percentage: clamped });
  };

  const handleUpdatePool = async (
    pool: QuotaPoolDto,
    patch: PoolUpdatePayload,
  ) => {
    const nowMs = Date.now();
    let optimisticResetAt = pool.nextResetAt;

    if (patch.nextResetAt !== undefined) {
      optimisticResetAt = patch.nextResetAt;
    } else if (patch.adjustMinutes !== undefined) {
      const baseMs =
        pool.nextResetAt && new Date(pool.nextResetAt).getTime() > nowMs
          ? new Date(pool.nextResetAt).getTime()
          : nowMs;
      optimisticResetAt = new Date(
        baseMs + patch.adjustMinutes * 60_000,
      ).toISOString();
    }

    const optimisticPool: QuotaPoolDto = {
      ...pool,
      ...(patch.status !== undefined
        ? {
            status: patch.status,
            percentage: statusToPercentage(patch.status),
          }
        : {}),
      ...(patch.percentage !== undefined
        ? {
            percentage: patch.percentage,
            status:
              pool.mode === "status"
                ? percentageToStatus(patch.percentage)
                : pool.status,
          }
        : {}),
      nextResetAt: optimisticResetAt,
      lastUpdatedBy: "manual",
      updatedAt: new Date(nowMs).toISOString(),
    };

    await patchPoolRequest(pool, optimisticPool, { ...patch });
  };

  const handleQuickDecrement = (pool: QuotaPoolDto, step: number) => {
    const current = pool.remainingValue ?? 0;
    const nextValue = Math.max(0, Number((current - step).toFixed(4)));
    const nextPercentage =
      pool.totalValue && pool.totalValue > 0
        ? Math.max(0, Math.min(100, Math.round((nextValue / pool.totalValue) * 100)))
        : pool.percentage;
    const optimisticPool: QuotaPoolDto = {
      ...pool,
      remainingValue: nextValue,
      percentage: nextPercentage,
      lastUpdatedBy: "manual",
      updatedAt: new Date().toISOString(),
    };

    void patchPoolRequest(pool, optimisticPool, { delta: -step });
  };

  const handleSetRemaining = (pool: QuotaPoolDto, remainingValue: number) => {
    const clamped = Math.max(0, Number(remainingValue.toFixed(4)));
    const nextPercentage =
      pool.totalValue && pool.totalValue > 0
        ? Math.max(0, Math.min(100, Math.round((clamped / pool.totalValue) * 100)))
        : pool.percentage;
    const optimisticPool: QuotaPoolDto = {
      ...pool,
      remainingValue: clamped,
      percentage: nextPercentage,
      lastUpdatedBy: "manual",
      updatedAt: new Date().toISOString(),
    };

    void patchPoolRequest(pool, optimisticPool, { remainingValue: clamped });
  };

  const handleDismissAlert = async (alert: AlertItem) => {
    const snapshot = data;
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

    if (alert.kind === "reset_expiring" && alert.poolId) {
      setData((prev) => ({
        ...prev,
        accounts: prev.accounts.map((acc) =>
          acc.id !== alert.accountId
            ? acc
            : {
                ...acc,
                pools: acc.pools.map((p) =>
                  p.id === alert.poolId
                    ? { ...p, alertDismissedCycle: currentMonthKey }
                    : p,
                ),
              },
        ),
      }));

      try {
        const res = await fetch(`/api/pools/${alert.poolId}/dismiss-alert`, {
          method: "PATCH",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "忽略失败");
        replacePoolInState(json.pool);
      } catch (err) {
        setData(snapshot);
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "忽略预警失败",
        });
      }
      return;
    }

    if (alert.kind === "billing_due") {
      setData((prev) => ({
        ...prev,
        accounts: prev.accounts.map((acc) =>
          acc.id === alert.accountId
            ? { ...acc, billingAlertDismissedCycle: currentMonthKey }
            : acc,
        ),
      }));

      try {
        const res = await fetch(
          `/api/accounts/${alert.accountId}/dismiss-billing-alert`,
          { method: "PATCH" },
        );
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "处理失败");
        setData((prev) => ({
          ...prev,
          accounts: prev.accounts.map((acc) =>
            acc.id === json.account.id ? json.account : acc,
          ),
        }));
      } catch (err) {
        setData(snapshot);
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "忽略扣费提醒失败",
        });
      }
    }
  };

  const handleMoveAccount = async (
    accountId: string,
    direction: "prev" | "next",
  ) => {
    const idx = data.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return;
    const targetIdx = direction === "prev" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= data.accounts.length) return;

    const snapshot = data;
    const reordered = [...data.accounts];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    setData((prev) => ({
      ...prev,
      accounts: reordered.map((acc, i) => ({ ...acc, sortOrder: i })),
    }));

    try {
      const res = await fetch("/api/accounts/reorder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: reordered.map((a) => a.id) }),
      });
      if (!res.ok) {
        throw new Error("排序保存失败");
      }
    } catch (err) {
      setData(snapshot);
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "排序保存失败",
      });
    }
  };

  const handleAccountSaved = (
    savedAccount: AccountDto,
    action: "create" | "edit",
  ) => {
    setData((prev) => {
      if (action === "create") {
        return {
          ...prev,
          accounts: [...prev.accounts, savedAccount],
        };
      }
      return {
        ...prev,
        accounts: prev.accounts.map((acc) =>
          acc.id === savedAccount.id ? savedAccount : acc,
        ),
      };
    });
    setNotice({
      kind: "info",
      text:
        action === "create"
          ? `已创建账号「${savedAccount.name}」并生成套餐额度池。`
          : `已保存账号「${savedAccount.name}」的配置更新。`,
    });
  };

  const handleAccountDeleted = (accountId: string) => {
    setData((prev) => ({
      ...prev,
      accounts: prev.accounts.filter((a) => a.id !== accountId),
    }));
    setNotice({ kind: "info", text: "账号已删除。" });
  };

  const handleSettingsSaved = (nextSettings: AppSettingDto) => {
    setData((prev) => ({ ...prev, settings: nextSettings }));
    setNotice({ kind: "info", text: "全局预警与推荐阈值已保存。" });
  };

  const handleBackupImported = (
    nextDashboard: DashboardData,
    summary: string,
  ) => {
    setData(nextDashboard);
    setNow(new Date(nextDashboard.serverTime));
    setNotice({ kind: "info", text: summary });
  };

  const handleLock = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/unlock";
    }
  };

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <TopNav
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        lastSyncedAt={latestSyncedAt}
        now={now}
        collectorStatus={collectorStatus}
        onConnectGoogleAccount={() => void handleConnectGoogleAccount()}
        onRefreshAll={() => void handleRefreshCollector()}
        onAddManualAccount={() =>
          setDialogState({ open: true, mode: "create", accountId: null })
        }
        onOpenSettings={() => setSettingsOpen(true)}
        onLock={() => void handleLock()}
      />

      <main className="mx-auto max-w-6xl space-y-3.5 px-4 py-4 sm:px-6">
        {collectorStatus?.job.busy ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-2.5 text-xs text-blue-900 dark:text-blue-100">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-500" />
              <span className="font-medium">{collectorStatus.job.message}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCancelCollector()}
              className="min-h-[32px] rounded-md border border-blue-500/40 px-2.5 text-[11px] font-medium hover:bg-blue-500/15 cursor-pointer"
            >
              取消
            </button>
          </div>
        ) : null}

        {notice ? (
          <div
            className={
              notice.kind === "error"
                ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
                : "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200"
            }
          >
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0" />
              <span>{notice.text}</span>
            </div>
            <div className="flex items-center gap-3">
              {notice.kind === "error" && collectorStatus?.availability.available ? (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
                >
                  查看采集诊断
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        ) : null}

        {/* 紧凑摘要条：仅存在风险或需决策时轻量展示 */}
        <CompactSummaryBar
          alerts={liveAlerts}
          recommendations={liveRecommendations}
          now={now}
          onDismissAlert={handleDismissAlert}
        />

        {/* 主视图：CC Switch 风格极简进度条矩阵 */}
        <section aria-label="额度主视图" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="视图切换"
                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--muted)]/50 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "accounts"}
                  onClick={() => handleViewModeChange("accounts")}
                  className={
                    viewMode === "accounts"
                      ? "min-h-[40px] sm:min-h-[30px] rounded-md bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--foreground)] shadow-sm cursor-pointer"
                      : "min-h-[40px] sm:min-h-[30px] rounded-md px-2.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                  }
                >
                  按账号
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "benefits"}
                  onClick={() => handleViewModeChange("benefits")}
                  className={
                    viewMode === "benefits"
                      ? "min-h-[40px] sm:min-h-[30px] rounded-md bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--foreground)] shadow-sm cursor-pointer"
                      : "min-h-[40px] sm:min-h-[30px] rounded-md px-2.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                  }
                >
                  按权益
                </button>
              </div>

              <div
                role="group"
                aria-label="数据来源筛选"
                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--muted)]/50 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setRealOnly(false)}
                  className={
                    !realOnly
                      ? "min-h-[40px] sm:min-h-[30px] rounded-md bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--foreground)] shadow-sm cursor-pointer"
                      : "min-h-[40px] sm:min-h-[30px] rounded-md px-2.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                  }
                >
                  全部项
                </button>
                <button
                  type="button"
                  onClick={() => setRealOnly(true)}
                  className={
                    realOnly
                      ? "min-h-[40px] sm:min-h-[30px] rounded-md bg-[var(--card)] px-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 shadow-sm cursor-pointer"
                      : "min-h-[40px] sm:min-h-[30px] rounded-md px-2.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                  }
                >
                  仅实时采集
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {collectorStatus?.agyAvailability?.available ? (
                boundAgyAccount ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 px-2.5 py-0.5">
                    <button
                      type="button"
                      disabled={agySyncing}
                      onClick={() =>
                        void executeAgySync({
                          accountId: boundAgyAccount.id,
                          label: boundAgyAccount.name,
                        })
                      }
                      className="inline-flex min-h-[36px] sm:min-h-[28px] items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>同步 Antigravity（{boundAgyAccount.name}）</span>
                    </button>
                    <button
                      type="button"
                      disabled={agySyncing}
                      onClick={() => {
                        setAgyBindMode("existing");
                        setAgyTargetId(boundAgyAccount.id);
                        setAgyPromptOpen((prev) => !prev);
                      }}
                      className="text-[11px] text-[var(--muted-foreground)] underline underline-offset-2 hover:text-[var(--foreground)] cursor-pointer"
                    >
                      换绑
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={agySyncing}
                    onClick={() => {
                      setAgyBindMode(
                        data.accounts.length > 0 ? "existing" : "new_email",
                      );
                      setAgyPromptOpen((prev) => !prev);
                    }}
                    className="inline-flex min-h-[36px] sm:min-h-[30px] items-center gap-1 rounded-lg border border-violet-500/35 bg-violet-500/10 px-2.5 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>同步本机 Antigravity</span>
                  </button>
                )
              ) : null}
              <span className="hidden text-[11px] text-[var(--muted-foreground)] md:inline">
                点击行内快速校准
              </span>
            </div>
          </div>

          {agyPromptOpen ? (
            <div className="space-y-3 rounded-xl border border-violet-500/40 bg-violet-500/10 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-violet-900 dark:text-violet-100">
                  请确认本机 Antigravity 当前登录的是哪个账号（防止串号写入）
                </div>
                <button
                  type="button"
                  onClick={() => setAgyPromptOpen(false)}
                  className="text-[11px] text-[var(--muted-foreground)] underline cursor-pointer"
                >
                  取消
                </button>
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                官方 <code>agy</code> CLI 输出不包含当前登录邮箱。请对照 Antigravity / CC Switch 中的「Antigravity 在用」邮箱选择或新建对应账号：
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {data.accounts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setAgyBindMode("existing")}
                    className={
                      agyBindMode === "existing"
                        ? "min-h-[32px] rounded-md border border-violet-500 bg-violet-500/20 px-2.5 text-xs font-medium text-violet-800 dark:text-violet-100 cursor-pointer"
                        : "min-h-[32px] rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs text-[var(--muted-foreground)] cursor-pointer"
                    }
                  >
                    绑定到已有账号
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setAgyBindMode("new_email")}
                  className={
                    agyBindMode === "new_email"
                      ? "min-h-[32px] rounded-md border border-violet-500 bg-violet-500/20 px-2.5 text-xs font-medium text-violet-800 dark:text-violet-100 cursor-pointer"
                      : "min-h-[32px] rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs text-[var(--muted-foreground)] cursor-pointer"
                  }
                >
                  + 按 Google 邮箱新建并绑定
                </button>
              </div>

              {agyBindMode === "existing" && data.accounts.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="选择目标账号"
                    value={agyTargetId}
                    onChange={(e) => setAgyTargetId(e.target.value)}
                    className="min-h-[38px] min-w-[240px] rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--foreground)]"
                  >
                    {data.accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                        {acc.emailHint ? ` (${acc.emailHint})` : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={agySyncing || !agyTargetId}
                    onClick={() => {
                      const target = data.accounts.find((a) => a.id === agyTargetId);
                      if (target) {
                        void executeAgySync({
                          accountId: target.id,
                          label: target.name,
                        });
                      }
                    }}
                    className="min-h-[38px] rounded-lg bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                  >
                    {agySyncing ? "同步中..." : "确认同步并绑定此号"}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="email"
                    value={agyNewEmail}
                    onChange={(e) => setAgyNewEmail(e.target.value)}
                    placeholder="输入 Antigravity 在用 Google 邮箱，如 work@gmail.com"
                    className="min-h-[38px] min-w-[260px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--foreground)]"
                  />
                  <button
                    type="button"
                    disabled={agySyncing || !agyNewEmail.trim()}
                    onClick={() =>
                      void executeAgySync({
                        accountEmail: agyNewEmail.trim(),
                        label: agyNewEmail.trim(),
                      })
                    }
                    className="min-h-[38px] rounded-lg bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                  >
                    {agySyncing ? "同步中..." : "新建并同步此号"}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {viewMode === "accounts" ? (
            <AccountGrid
              accounts={displayedAccounts}
              now={now}
              recommendations={liveRecommendations}
              collectorStatus={collectorStatus}
              onConnectGoogleAccount={() => void handleConnectGoogleAccount()}
              onSyncAgyAccount={handleOpenAgyPromptForAccount}
              onRefreshAccount={(acc) => void handleRefreshCollector(acc.id)}
              onReloginAccount={(acc) => void handleConnectGoogleAccount(acc.id)}
              onMoveAccount={handleMoveAccount}
              onEditAccount={(acc) =>
                setDialogState({ open: true, mode: "edit", accountId: acc.id })
              }
              onStatusChange={handleStatusChange}
              onSetPercentage={handleSetPercentage}
              onUpdatePool={handleUpdatePool}
              onQuickDecrement={handleQuickDecrement}
              onSetRemaining={handleSetRemaining}
            />
          ) : (
            <BenefitGroupView
              accounts={displayedAccounts}
              recommendations={liveRecommendations}
              now={now}
              onStatusChange={handleStatusChange}
              onSetPercentage={handleSetPercentage}
              onUpdatePool={handleUpdatePool}
              onQuickDecrement={handleQuickDecrement}
              onSetRemaining={handleSetRemaining}
            />
          )}
        </section>
      </main>

      <AccountDialog
        open={dialogState.open}
        mode={dialogState.mode}
        account={editingAccount}
        onClose={() =>
          setDialogState((prev) => ({ ...prev, open: false }))
        }
        onSuccess={handleAccountSaved}
        onDeleted={handleAccountDeleted}
        onPoolMutated={async () => {
          await refreshDashboard();
        }}
      />

      <SettingsSheet
        open={settingsOpen}
        settings={data.settings}
        collectorStatus={collectorStatus}
        onCollectorConfigChanged={() => void fetchCollectorStatus()}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
        onImported={handleBackupImported}
      />
    </div>
  );
}
