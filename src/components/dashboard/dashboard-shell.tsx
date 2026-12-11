"use client";

import * as React from "react";
import { Info } from "lucide-react";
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

  // Derive live recommendations & alerts immediately from current accounts + settings
  const liveRecommendations = React.useMemo(
    () => computeRecommendations(data.accounts, data.settings, now),
    [data.accounts, data.settings, now],
  );

  const liveAlerts = React.useMemo(
    () => computeAlerts(data.accounts, data.settings, now),
    [data.accounts, data.settings, now],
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
        onAddAccount={() =>
          setDialogState({ open: true, mode: "create", accountId: null })
        }
        onOpenSettings={() => setSettingsOpen(true)}
        onLock={() => void handleLock()}
      />

      <main className="mx-auto max-w-7xl space-y-3.5 px-4 py-4 sm:px-6">
        {notice ? (
          <div
            className={
              notice.kind === "error"
                ? "flex items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
                : "flex items-center justify-between gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200"
            }
          >
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0" />
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
            >
              关闭
            </button>
          </div>
        ) : null}

        {/* 紧凑摘要条：防浪费预警 + 当前最优用号建议 */}
        <CompactSummaryBar
          alerts={liveAlerts}
          recommendations={liveRecommendations}
          now={now}
          onDismissAlert={handleDismissAlert}
        />

        {/* 主视图：按账号矩阵 / 按权益聚合对比 */}
        <section aria-label="额度主视图" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xs font-semibold text-[var(--muted-foreground)] sm:text-sm">
              {viewMode === "accounts"
                ? `账号矩阵（共 ${data.accounts.length} 个账号）`
                : `按权益对比（共 ${data.accounts.length} 个账号）`}
            </h1>
            <span className="text-[11px] text-[var(--muted-foreground)]">
              百分比均代表剩余比例 · 悬停刻度线查看按时均摊参考值 · 点击行内快速校准
            </span>
          </div>
          {viewMode === "accounts" ? (
            <AccountGrid
              accounts={data.accounts}
              now={now}
              recommendations={liveRecommendations}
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
              accounts={data.accounts}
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
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
        onImported={handleBackupImported}
      />
    </div>
  );
}
