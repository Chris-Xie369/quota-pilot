"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { computeAlerts } from "@/lib/quota/alerts";
import {
  clampPercentage,
  percentageToStatus,
  statusToPercentage,
} from "@/lib/quota/pace";
import { computeRecommendations } from "@/lib/quota/recommender";
import type {
  AccountDto,
  AlertItem,
  AppSettingDto,
  DashboardData,
  QuotaPoolDto,
  QuotaStatus,
} from "@/types/quota";
import { RadarTelemetryHud } from "./radar-telemetry-hud";
import type {
  AccountRenamePatch,
  HudHostAdapter,
  HudThemeMode,
  PoolCalibrationPatch,
  WebSettingsPatch,
} from "./types";

interface WebHudShellProps {
  initialData: DashboardData;
}

function buildOptimisticPool(
  pool: QuotaPoolDto,
  patch: PoolCalibrationPatch,
  nowMs: number,
): QuotaPoolDto {
  let nextStatus: QuotaStatus | null = pool.status;
  if (patch.status !== undefined) {
    nextStatus = patch.status;
  } else if (pool.mode === "status" && patch.percentage !== undefined) {
    nextStatus = percentageToStatus(patch.percentage);
  }

  let nextPercentage: number | null = pool.percentage;
  if (patch.percentage !== undefined) {
    nextPercentage = clampPercentage(patch.percentage);
  } else if (pool.mode === "status" && patch.status !== undefined) {
    nextPercentage = statusToPercentage(patch.status);
  }

  let nextRemaining = pool.remainingValue;
  if (patch.remainingValue !== undefined) {
    nextRemaining = Math.max(0, Number(patch.remainingValue.toFixed(4)));
  } else if (patch.delta !== undefined) {
    nextRemaining = Math.max(
      0,
      Number(((pool.remainingValue ?? 0) + patch.delta).toFixed(4)),
    );
  }

  if (
    pool.mode === "numeric" &&
    pool.totalValue &&
    pool.totalValue > 0 &&
    patch.percentage === undefined &&
    nextRemaining !== null &&
    nextRemaining !== undefined
  ) {
    nextPercentage = clampPercentage((nextRemaining / pool.totalValue) * 100);
  }

  let nextResetAt = pool.nextResetAt;
  if (patch.nextResetAt !== undefined) {
    nextResetAt = patch.nextResetAt;
  } else if (patch.adjustMinutes !== undefined) {
    const baseMs =
      pool.nextResetAt && new Date(pool.nextResetAt).getTime() > nowMs
        ? new Date(pool.nextResetAt).getTime()
        : nowMs;
    nextResetAt = new Date(baseMs + patch.adjustMinutes * 60_000).toISOString();
  } else if (
    nextStatus === "limited" &&
    pool.resetType === "rolling_cooldown"
  ) {
    const hours =
      pool.cooldownHours && pool.cooldownHours > 0 ? pool.cooldownHours : 5;
    nextResetAt = new Date(nowMs + hours * 3_600_000).toISOString();
  } else if (
    nextStatus === "full" &&
    (nextPercentage === null || nextPercentage === undefined || nextPercentage >= 100) &&
    pool.resetType === "rolling_cooldown"
  ) {
    nextResetAt = null;
  }

  return {
    ...pool,
    status: nextStatus,
    percentage: nextPercentage,
    remainingValue: nextRemaining,
    nextResetAt,
    lastUpdatedBy: "manual",
    updatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Responsive cloud/mobile web host wrapper for `<RadarTelemetryHud />`.
 * Bridges `HudHostAdapter` callbacks to authenticated Next.js REST APIs.
 */
export function WebHudShell({ initialData }: WebHudShellProps) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  const [data, setData] = React.useState<DashboardData>(initialData);
  const [now, setNow] = React.useState<Date>(
    () => new Date(initialData.serverTime),
  );
  const [refreshing, setRefreshing] = React.useState(false);

  const dataRef = React.useRef<DashboardData>(data);
  const nowRef = React.useRef<Date>(now);
  const isResettingRef = React.useRef(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    dataRef.current = data;
  }, [data]);

  React.useEffect(() => {
    nowRef.current = now;
  }, [now]);

  const hudTheme: HudThemeMode =
    mounted && (theme === "dark" || theme === "light" || theme === "system")
      ? theme
      : "system";

  const refreshDashboard = React.useCallback(async (throwOnError = false) => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errJson.error || "刷新云端数据失败");
      }
      const next: DashboardData = await res.json();
      setData(next);
      setNow(new Date(next.serverTime));
    } catch (err) {
      if (throwOnError) {
        throw err instanceof Error ? err : new Error("刷新云端数据失败");
      }
    }
  }, []);

  const triggerAutoReset = React.useCallback(async () => {
    if (isResettingRef.current) return;
    isResettingRef.current = true;
    try {
      const res = await fetch("/api/pools/auto-reset", { method: "POST" });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        resetCount?: number;
        dashboard?: DashboardData;
      };
      if (payload.dashboard) {
        setData(payload.dashboard);
        setNow(new Date(payload.dashboard.serverTime));
      }
    } catch {
      // Ignore transient background errors
    } finally {
      isResettingRef.current = false;
    }
  }, []);

  // Tick every 10s for responsive countdowns and immediate due auto-reset
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      const currentNow = new Date();
      setNow(currentNow);

      const hasDuePool = dataRef.current.accounts.some((acc) =>
        acc.pools.some(
          (p) =>
            p.nextResetAt &&
            new Date(p.nextResetAt).getTime() <= currentNow.getTime(),
        ),
      );
      if (hasDuePool) {
        void triggerAutoReset();
      }
    }, 10_000);

    return () => window.clearInterval(timer);
  }, [triggerAutoReset]);

  // Periodic 30s background auto-reset check
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      void triggerAutoReset();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [triggerAutoReset]);

  const replacePoolInState = React.useCallback((updatedPool: QuotaPoolDto) => {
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
  }, []);

  const replaceAccountInState = React.useCallback(
    (updatedAccount: AccountDto) => {
      setData((prev) => ({
        ...prev,
        accounts: prev.accounts.map((acc) =>
          acc.id === updatedAccount.id ? updatedAccount : acc,
        ),
      }));
    },
    [],
  );

  const liveRecommendations = React.useMemo(
    () => computeRecommendations(data.accounts, data.settings, now),
    [data.accounts, data.settings, now],
  );

  const liveAlerts = React.useMemo(
    () => computeAlerts(data.accounts, data.settings, now),
    [data.accounts, data.settings, now],
  );

  const hudData = React.useMemo<DashboardData>(
    () => ({
      ...data,
      recommendations: liveRecommendations,
      alerts: liveAlerts,
    }),
    [data, liveRecommendations, liveAlerts],
  );

  const adapter = React.useMemo<HudHostAdapter>(
    () => ({
      mode: "web",

      onAddEmails: async ([email]) => {
        const res = await fetch("/api/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: email!.split("@")[0]!.slice(0, 60), emailHint: email,
            planTier: "Custom", applyTemplate: false,
          }),
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.account) throw new Error(result.error || "添加失败，请检查登录状态");
        setData(prev => ({ ...prev, accounts: [...prev.accounts, result.account] }));
      },

      onAddPool: async (account, pool) => {
        const res = await fetch("/api/pools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...pool, accountId: account.id }),
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.pool) throw new Error(result.error || "添加额度失败");
        setData(prev => ({ ...prev, accounts: prev.accounts.map(a => a.id === account.id
          ? { ...a, pools: [...a.pools, result.pool] } : a) }));
      },

      onRefreshAll: async () => {
        setRefreshing(true);
        try {
          await refreshDashboard(true);
        } finally {
          setRefreshing(false);
        }
      },

      onUpdatePool: async (pool: QuotaPoolDto, patch: PoolCalibrationPatch) => {
        const optimisticPool = buildOptimisticPool(pool, patch, Date.now());
        replacePoolInState(optimisticPool);

        try {
          const res = await fetch(`/api/pools/${pool.id}`, {
            method: "PATCH",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
          });
          const json = (await res.json().catch(() => ({}))) as {
            pool?: QuotaPoolDto;
            error?: string;
          };
          if (!res.ok || !json.pool) {
            throw new Error(json.error || "更新额度池失败");
          }
          replacePoolInState(json.pool);
        } catch (err) {
          replacePoolInState(pool);
          throw err instanceof Error ? err : new Error("更新额度池失败");
        }
      },

      onRenameAccount: async (
        account: AccountDto,
        patch: AccountRenamePatch,
      ) => {
        const optimisticAccount: AccountDto = {
          ...account,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.colorTag !== undefined ? { colorTag: patch.colorTag } : {}),
          ...(patch.emailHint !== undefined
            ? { emailHint: patch.emailHint }
            : {}),
          ...(patch.planTier !== undefined ? { planTier: patch.planTier } : {}),
        };
        replaceAccountInState(optimisticAccount);

        try {
          const res = await fetch(`/api/accounts/${account.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
          });
          const json = (await res.json().catch(() => ({}))) as {
            account?: AccountDto;
            error?: string;
          };
          if (!res.ok || !json.account) {
            throw new Error(json.error || "更新账号失败");
          }
          replaceAccountInState(json.account);
        } catch (err) {
          replaceAccountInState(account);
          throw err instanceof Error ? err : new Error("更新账号失败");
        }
      },

      onDeleteAccount: async (account: AccountDto) => {
        const snapshot = dataRef.current;
        setData((prev) => ({
          ...prev,
          accounts: prev.accounts.filter((a) => a.id !== account.id),
        }));

        try {
          const res = await fetch(`/api/accounts/${account.id}`, {
            method: "DELETE",
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          if (!res.ok) {
            throw new Error(json.error || "删除账号失败");
          }
        } catch (err) {
          setData(snapshot);
          throw err instanceof Error ? err : new Error("删除账号失败");
        }
      },

      onReorderAccount: async (
        _account: AccountDto,
        _direction: "up" | "down",
        orderedIds: string[],
      ) => {
        const snapshot = dataRef.current;
        const byId = new Map(snapshot.accounts.map((acc) => [acc.id, acc]));
        const reordered: AccountDto[] = [];
        for (const id of orderedIds) {
          const found = byId.get(id);
          if (found) reordered.push(found);
        }
        for (const acc of snapshot.accounts) {
          if (!orderedIds.includes(acc.id)) reordered.push(acc);
        }

        setData((prev) => ({
          ...prev,
          accounts: reordered.map((acc, index) => ({
            ...acc,
            sortOrder: index,
          })),
        }));

        try {
          const res = await fetch("/api/accounts/reorder", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderedIds }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          if (!res.ok) {
            throw new Error(json.error || "排序保存失败");
          }
        } catch (err) {
          setData(snapshot);
          throw err instanceof Error ? err : new Error("排序保存失败");
        }
      },

      onCleanupManualPools: async () => {
        const manualPools = dataRef.current.accounts.flatMap((acc) =>
          acc.pools.filter((p) => p.lastUpdatedBy === "manual"),
        );
        if (manualPools.length === 0) {
          return { removedCount: 0 };
        }

        const settled = await Promise.allSettled(
          manualPools.map(async (pool) => {
            const res = await fetch(`/api/pools/${pool.id}`, {
              method: "DELETE",
            });
            if (!res.ok) {
              const errJson = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              throw new Error(
                errJson.error || `清理额度池「${pool.name}」失败`,
              );
            }
            return pool.id;
          }),
        );

        await refreshDashboard();

        const rejected = settled.find(
          (item): item is PromiseRejectedResult => item.status === "rejected",
        );
        if (rejected) {
          throw rejected.reason instanceof Error
            ? rejected.reason
            : new Error("部分手动预设池清理失败");
        }

        return { removedCount: settled.length };
      },

      onDismissAlert: async (alert: AlertItem) => {
        const snapshot = dataRef.current;
        const currentNow = nowRef.current;
        const currentMonthKey = `${currentNow.getFullYear()}-${String(
          currentNow.getMonth() + 1,
        ).padStart(2, "0")}`;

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
            const json = (await res.json().catch(() => ({}))) as {
              pool?: QuotaPoolDto;
              error?: string;
            };
            if (!res.ok || !json.pool) {
              throw new Error(json.error || "忽略预警失败");
            }
            replacePoolInState(json.pool);
          } catch (err) {
            setData(snapshot);
            throw err instanceof Error ? err : new Error("忽略预警失败");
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
            const json = (await res.json().catch(() => ({}))) as {
              account?: AccountDto;
              error?: string;
            };
            if (!res.ok || !json.account) {
              throw new Error(json.error || "忽略扣费提醒失败");
            }
            replaceAccountInState(json.account);
          } catch (err) {
            setData(snapshot);
            throw err instanceof Error ? err : new Error("忽略扣费提醒失败");
          }
        }
      },

      onChangeTheme: (nextTheme: HudThemeMode) => {
        setTheme(nextTheme);
      },

      onSaveWebSettings: async (patch: WebSettingsPatch) => {
        const res = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const json = (await res.json().catch(() => ({}))) as {
          settings?: AppSettingDto;
          error?: string;
        };
        if (!res.ok || !json.settings) {
          throw new Error(json.error || "保存设置失败");
        }
        setData((prev) => ({ ...prev, settings: json.settings! }));
      },

      onExportBackup: async () => {
        const res = await fetch("/api/backup/export", { cache: "no-store" });
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(errJson.error || "导出备份失败");
        }
        return await res.text();
      },

      onImportBackup: async (rawJson: string) => {
        try {
          JSON.parse(rawJson);
        } catch {
          throw new Error("无效的 JSON 备份文件内容");
        }

        const res = await fetch("/api/backup/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawJson,
        });
        const json = (await res.json().catch(() => ({}))) as {
          dashboard?: DashboardData;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || "导入还原失败");
        }
        if (json.dashboard) {
          setData(json.dashboard);
          setNow(new Date(json.dashboard.serverTime));
        } else {
          await refreshDashboard(true);
        }
      },

      onLock: async () => {
        try {
          await fetch("/api/auth/logout", { method: "POST" });
        } finally {
          window.location.href = "/unlock";
        }
      },
    }),
    [
      refreshDashboard,
      replaceAccountInState,
      replacePoolInState,
      setTheme,
    ],
  );

  return (
    <div
      className="min-h-screen w-full px-2 py-2 sm:px-4 sm:py-6"
      style={{ backgroundColor: "var(--qp-bg)" }}
    >
      <div className="mx-auto w-full max-w-[520px]">
        <RadarTelemetryHud
          data={hudData}
          adapter={adapter}
          bridgeStatus={refreshing ? { collectorBusy: true } : undefined}
          theme={hudTheme}
        />
      </div>
    </div>
  );
}
