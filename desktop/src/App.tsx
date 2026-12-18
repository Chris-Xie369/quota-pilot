import * as React from "react";
import { RadarTelemetryHud } from "@/components/hud/radar-telemetry-hud";
import type {
  AppUpdateInfo,
  AppUpdateProgress,
  HudHostAdapter,
  HudThemeMode,
  PoolCalibrationPatch,
} from "@/components/hud/types";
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
  DashboardData,
  QuotaPoolDto,
  QuotaStatus,
} from "@/types/quota";
import {
  addLocalAccounts,
  importGooglePage,
  addManualPool,
  cancelCollector,
  checkAppUpdate,
  listChromeEmails,
  openChromeSource,
  bindPendingAgyAccount,
  cancelAgyLogin,
  cleanupManualPools,
  connectGoogleAccount,
  deleteAccount,
  dismissAlert,
  exportBackupJson,
  getHudSnapshot,
  hidePopover,
  importBackupJson,
  installAgyHooks,
  installAppUpdate,
  listChromeProfiles,
  minimizeDesktopWindow,
  onAgyLoginUrl,
  onDesktopNotify,
  onStateUpdated,
  onUpdateAvailable,
  onUpdateProgress,
  pullCloudSnapshotNow,
  pushCloudSnapshotNow,
  refreshAccounts,
  reloginGoogleAccount,
  renameAccount,
  reorderAccounts,
  setAccountChromeProfile,
  setWindowPinned,
  startDesktopDragging,
  submitAgyLoginCode,
  triggerAgyLogin,
  uninstallAgyHooks,
  updateDesktopConfig,
  updatePoolManual,
  type DesktopNotifyPayload,
  type HudBridgeSnapshot,
} from "./tauri-bridge";

function createFallbackSnapshot(): HudBridgeSnapshot {
  const nowIso = new Date().toISOString();
  return {
    accounts: [],
    settings: {
      id: "default",
      defaultResetAlertDays: 5,
      billingAlertDays: 3,
      expiringSoonHours: 3,
      updatedAt: nowIso,
    },
    config: {
      theme: "dark",
      hotkey: "Alt+Q",
      autostartEnabled: false,
      autoRefreshEnabled: true,
      intervalMinutes: 60,
      maxConcurrency: 3,
      includeCloudBilling: false,
      trayShowRemaining: true,
      agyBoundAccountId: null,
      selectedAccountId: null,
      cloudSyncUrl: "",
      cloudSyncApiKey: "",
      cloudSyncApiKeySet: false,
    },
    bridgeStatus: {
      appVersion: null,
      collectorBusy: false,
      collectorAvailable: false,
      refreshingAccountId: null,
      refreshProgressLabel: null,
      pinned: false,
      shortcut: "Alt+Q",
      autostartEnabled: false,
      autoRefreshEnabled: true,
      intervalMinutes: 60,
      maxConcurrency: 3,
      includeCloudBilling: false,
      trayShowRemaining: true,
      agyHooksInstalled: false,
      agyLoginBusy: false,
      agyLoginNoBrowser: false,
      agyLoginUrl: null,
      agyActiveEmail: null,
      agyBoundAccountId: null,
      chromeProfileBindings: {},
      hasPendingAgySnapshot: false,
      pendingAgySummary: null,
      agyConflictWarning: null,
      cloudSyncState: "disabled",
    },
    serverTime: nowIso,
  };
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
    (nextPercentage === null ||
      nextPercentage === undefined ||
      nextPercentage >= 100) &&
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

export function App() {
  const [snapshot, setSnapshot] = React.useState<HudBridgeSnapshot>(
    createFallbackSnapshot,
  );
  const [now, setNow] = React.useState<Date>(() => new Date());
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [addRequest, setAddRequest] = React.useState(0);
  const [nativeToast, setNativeToast] =
    React.useState<DesktopNotifyPayload | null>(null);
  const [appUpdate, setAppUpdate] = React.useState<AppUpdateInfo | null>(null);
  const [appUpdateProgress, setAppUpdateProgress] =
    React.useState<AppUpdateProgress | null>(null);

  const snapshotRef = React.useRef(snapshot);
  const pinnedRef = React.useRef(Boolean(snapshot.bridgeStatus.pinned));

  React.useEffect(() => {
    snapshotRef.current = snapshot;
    pinnedRef.current = Boolean(snapshot.bridgeStatus.pinned);
  }, [snapshot]);

  const applySnapshot = React.useCallback((next: HudBridgeSnapshot) => {
    setSnapshot(next);
    const parsedTime = new Date(next.serverTime);
    if (!Number.isNaN(parsedTime.getTime())) {
      setNow(parsedTime);
    }
  }, []);

  React.useEffect(() => {
    let mounted = true;
    let unlistenState: (() => void) | undefined;
    let unlistenNotify: (() => void) | undefined;
    let unlistenLoginUrl: (() => void) | undefined;
    let unlistenUpdateAvailable: (() => void) | undefined;
    let unlistenUpdateProgress: (() => void) | undefined;

    void getHudSnapshot()
      .then((initial) => {
        if (mounted) applySnapshot(initial);
      })
      .catch(() => {
        if (mounted) setNativeToast({ kind: "error", text: "读取本地数据失败，请重新打开面板" });
      });

    void onStateUpdated((next) => {
      if (mounted) applySnapshot(next);
    }).then((unlisten) => {
      if (mounted) {
        unlistenState = unlisten;
      } else {
        unlisten();
      }
    });

    void onDesktopNotify((payload) => {
      if (!mounted) return;
      if (payload.kind === "open-add") {
        setAddRequest(n => n + 1);
        return;
      }
      setNativeToast(payload);
    }).then((unlisten) => {
      if (mounted) {
        unlistenNotify = unlisten;
      } else {
        unlisten();
      }
    });

    void onAgyLoginUrl(({ url }) => {
      if (!mounted || !url) return;
      void navigator.clipboard?.writeText(url).catch(() => {});
      setNativeToast({
        kind: "info",
        text: "已复制官方登录链接，请粘贴到目标 Chrome 窗口完成授权并填回授权码",
      });
    }).then((unlisten) => {
      if (mounted) {
        unlistenLoginUrl = unlisten;
      } else {
        unlisten();
      }
    });

    void onUpdateAvailable((info) => {
      if (mounted && info.available) {
        setAppUpdate(info);
      }
    }).then((unlisten) => {
      if (mounted) {
        unlistenUpdateAvailable = unlisten;
      } else {
        unlisten();
      }
    });

    void onUpdateProgress((progress) => {
      if (mounted) {
        setAppUpdateProgress(progress);
      }
    }).then((unlisten) => {
      if (mounted) {
        unlistenUpdateProgress = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      mounted = false;
      unlistenState?.();
      unlistenNotify?.();
      unlistenLoginUrl?.();
      unlistenUpdateAvailable?.();
      unlistenUpdateProgress?.();
    };
  }, [applySnapshot]);

  React.useEffect(() => {
    if (!nativeToast) return;
    const timer = window.setTimeout(() => setNativeToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [nativeToast]);

  // Tick every 10s for countdown updates and trigger store due-reset check when needed
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      const currentNow = new Date();
      setNow(currentNow);

      const hasDuePool = snapshotRef.current.accounts.some((acc) =>
        acc.pools.some(
          (p) =>
            p.nextResetAt &&
            new Date(p.nextResetAt).getTime() <= currentNow.getTime(),
        ),
      );
      if (hasDuePool) {
        void getHudSnapshot()
          .then(applySnapshot)
          .catch(() => {});
      }
    }, 10_000);

    return () => window.clearInterval(timer);
  }, [applySnapshot]);

  const recommendations = React.useMemo(
    () => computeRecommendations(snapshot.accounts, snapshot.settings, now),
    [snapshot.accounts, snapshot.settings, now],
  );

  const alerts = React.useMemo(
    () => computeAlerts(snapshot.accounts, snapshot.settings, now),
    [snapshot.accounts, snapshot.settings, now],
  );

  const hudData = React.useMemo<DashboardData>(
    () => ({
      accounts: snapshot.accounts,
      recommendations,
      alerts,
      settings: snapshot.settings,
      serverTime: snapshot.serverTime,
    }),
    [snapshot.accounts, snapshot.settings, snapshot.serverTime, recommendations, alerts],
  );

  const adapter = React.useMemo<HudHostAdapter>(
    () => ({
      mode: "desktop",

      onRefreshAll: async () => {
        const next = await refreshAccounts(null);
        applySnapshot(next);
      },

      onRefreshAccount: async (account: AccountDto) => {
        const next = await refreshAccounts(account.id);
        applySnapshot(next);
      },

      onImportPage: async batch => applySnapshot(await importGooglePage(batch)),
      onOpenSource: openChromeSource,
      onListChromeEmails: listChromeEmails,
      onAddEmails: async (emails) => applySnapshot(await addLocalAccounts(emails)),
      onAddPool: async (account, pool) => applySnapshot(await addManualPool(account.id, pool)),
      onCancelCollector: async () => applySnapshot(await cancelCollector()),

      onConnectGoogle: async () => {
        const next = await connectGoogleAccount();
        applySnapshot(next);
      },

      onReloginAccount: async (account: AccountDto) => {
        const next = await reloginGoogleAccount(account.id);
        applySnapshot(next);
      },

      onUpdatePool: async (pool: QuotaPoolDto, patch: PoolCalibrationPatch) => {
        const previous = snapshotRef.current;
        const optimisticPool = buildOptimisticPool(pool, patch, Date.now());
        setSnapshot((prev) => ({
          ...prev,
          accounts: prev.accounts.map((acc) =>
            acc.id !== pool.accountId
              ? acc
              : {
                  ...acc,
                  pools: acc.pools.map((p) =>
                    p.id === pool.id ? optimisticPool : p,
                  ),
                },
          ),
        }));

        try {
          const next = await updatePoolManual(pool.id, patch);
          applySnapshot(next);
        } catch (err) {
          setSnapshot(previous);
          throw err instanceof Error ? err : new Error("更新额度池失败");
        }
      },

      onRenameAccount: async (account: AccountDto, patch) => {
        const previous = snapshotRef.current;
        setSnapshot((prev) => ({
          ...prev,
          accounts: prev.accounts.map((acc) =>
            acc.id !== account.id ? acc : { ...acc, ...patch },
          ),
        }));

        try {
          const next = await renameAccount(account.id, patch);
          applySnapshot(next);
        } catch (err) {
          setSnapshot(previous);
          throw err instanceof Error ? err : new Error("更新账号失败");
        }
      },

      onDeleteAccount: async (account: AccountDto) => {
        const previous = snapshotRef.current;
        setSnapshot((prev) => ({
          ...prev,
          accounts: prev.accounts.filter((acc) => acc.id !== account.id),
        }));

        try {
          const next = await deleteAccount(account.id);
          applySnapshot(next);
        } catch (err) {
          setSnapshot(previous);
          throw err instanceof Error ? err : new Error("删除账号失败");
        }
      },

      onReorderAccount: async (_account, _direction, orderedIds) => {
        const previous = snapshotRef.current;
        const byId = new Map(previous.accounts.map((a) => [a.id, a]));
        const reordered: AccountDto[] = [];
        for (const id of orderedIds) {
          const match = byId.get(id);
          if (match) reordered.push(match);
        }
        for (const acc of previous.accounts) {
          if (!orderedIds.includes(acc.id)) reordered.push(acc);
        }
        setSnapshot((prev) => ({
          ...prev,
          accounts: reordered.map((acc, index) => ({
            ...acc,
            sortOrder: index,
          })),
        }));

        try {
          const next = await reorderAccounts(orderedIds);
          applySnapshot(next);
        } catch (err) {
          setSnapshot(previous);
          throw err instanceof Error ? err : new Error("排序保存失败");
        }
      },

      onCleanupManualPools: async () => {
        const result = await cleanupManualPools();
        applySnapshot(result.snapshot);
        return { removedCount: result.removedCount };
      },

      onDismissAlert: async (alert: AlertItem) => {
        const previous = snapshotRef.current;
        try {
          const next = await dismissAlert({
            kind: alert.kind,
            accountId: alert.accountId,
            poolId: alert.poolId,
          });
          applySnapshot(next);
        } catch (err) {
          setSnapshot(previous);
          throw err instanceof Error ? err : new Error("忽略提醒失败");
        }
      },

      onTogglePin: async () => {
        const nextPinned = !snapshotRef.current.bridgeStatus.pinned;
        const next = await setWindowPinned(nextPinned);
        applySnapshot(next);
      },

      onMinimizeWindow: async () => {
        await minimizeDesktopWindow();
      },

      onCloseToTray: async () => {
        await hidePopover();
      },

      onStartWindowDrag: async () => {
        await startDesktopDragging();
      },

      onSelectAccount: async (accountId: string) => {
        const next = await updateDesktopConfig({ selectedAccountId: accountId });
        applySnapshot(next);
      },

      onTriggerAgyLogin: async (
        targetEmail?: string | null,
        accountId?: string | null,
      ) => {
        await triggerAgyLogin(targetEmail, accountId);
      },

      onSubmitAgyLoginCode: async (code: string) => {
        await submitAgyLoginCode(code);
      },

      onCancelAgyLogin: async () => {
        await cancelAgyLogin();
      },

      onListChromeProfiles: async () => {
        return await listChromeProfiles();
      },

      onSetAccountChromeProfile: async (
        accountId: string,
        profileDir: string | null,
      ) => {
        const next = await setAccountChromeProfile(accountId, profileDir);
        applySnapshot(next);
      },

      onChangeTheme: (theme: HudThemeMode) => {
        setSnapshot((prev) => ({
          ...prev,
          config: { ...prev.config, theme },
        }));
      },

      onInstallAgyHooks: async (forceReplace?: boolean) => {
        const next = await installAgyHooks(Boolean(forceReplace));
        applySnapshot(next);
      },

      onUninstallAgyHooks: async () => {
        const next = await uninstallAgyHooks();
        applySnapshot(next);
      },

      onBindPendingAgy: async (accountId: string) => {
        const next = await bindPendingAgyAccount(accountId);
        applySnapshot(next);
      },

      onSaveDesktopConfig: async (patch) => {
        const next = await updateDesktopConfig(patch);
        applySnapshot(next);
      },

      onPushCloudNow: async () => {
        const next = await pushCloudSnapshotNow(true);
        applySnapshot(next);
      },

      onPullCloudNow: async () => {
        const next = await pullCloudSnapshotNow();
        applySnapshot(next);
      },

      onExportBackup: async () => {
        return await exportBackupJson();
      },

      onImportBackup: async (rawJson: string) => {
        const next = await importBackupJson(rawJson);
        applySnapshot(next);
      },

      appUpdate,
      appUpdateProgress,

      onCheckAppUpdate: async () => {
        const info = await checkAppUpdate();
        setAppUpdate(info?.available ? info : null);
        return info;
      },

      onInstallAppUpdate: async () => {
        try {
          await installAppUpdate();
        } catch (err) {
          setAppUpdateProgress(null);
          throw err;
        }
      },

      onDismissAppUpdate: () => {
        setAppUpdate(null);
      },
    }),
    [applySnapshot, appUpdate, appUpdateProgress],
  );

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      <RadarTelemetryHud
        data={hudData}
        adapter={adapter}
        bridgeStatus={snapshot.bridgeStatus}
        theme={snapshot.config.theme}
        initialSelectedAccountId={snapshot.config.selectedAccountId ?? null}
        addRequest={addRequest}
        onSettingsOpenChange={setSettingsOpen}
      />

      {nativeToast ? (
        <div
          role="status"
          aria-live="polite"
          className={
            nativeToast.kind === "error"
              ? "pointer-events-none absolute bottom-9 left-1/2 z-50 -translate-x-1/2 rounded-full border border-rose-500/50 bg-rose-950/95 px-3 py-1 text-[12px] font-medium text-rose-200 shadow-lg"
              : "pointer-events-none absolute bottom-9 left-1/2 z-50 -translate-x-1/2 rounded-full border border-cyan-500/45 bg-slate-900/95 px-3 py-1 text-[12px] font-medium text-cyan-200 shadow-lg"
          }
        >
          {nativeToast.text}
        </div>
      ) : null}
    </div>
  );
}
