"use client";

import * as React from "react";
import {
  Check,
  CloudUpload,
  Download,
  Lock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { cn, formatSyncAgo } from "@/lib/utils";
import type { AccountDto, AppSettingDto } from "@/types/quota";
import {
  parseFiniteNumberInput,
  type DesktopBridgeStatus,
  type HudHostAdapter,
  type HudThemeMode,
} from "./types";

interface HudSettingsDrawerProps {
  open: boolean;
  accounts: AccountDto[];
  settings: AppSettingDto;
  theme: HudThemeMode;
  isDark: boolean;
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  onClose: () => void;
  onNotify: (kind: "info" | "error", text: string) => void;
}

const THEME_OPTIONS: Array<{ value: HudThemeMode; label: string }> = [
  { value: "dark", label: "暗夜驾驶舱" },
  { value: "light", label: "极简浅色" },
  { value: "system", label: "跟随系统" },
];

/**
 * Inline overlay drawer inside the HUD for theme switching, desktop collector & hotkey config,
 * Antigravity Hook 1-click setup/bind, Cloud Sync push/pull, manual pool cleanup, and JSON backup.
 */
export function HudSettingsDrawer({
  open,
  accounts,
  settings,
  theme,
  isDark,
  adapter,
  bridgeStatus,
  onClose,
  onNotify,
}: HudSettingsDrawerProps) {
  const isWeb = adapter.mode === "web";
  const isDesktop = adapter.mode === "desktop";

  // Desktop config drafts
  const [hotkey, setHotkey] = React.useState(bridgeStatus?.shortcut ?? "Alt+Q");
  const [autostartEnabled, setAutostartEnabled] = React.useState(
    Boolean(bridgeStatus?.autostartEnabled),
  );
  const [autoRefreshEnabled, setAutoRefreshEnabled] = React.useState(
    bridgeStatus?.autoRefreshEnabled ?? true,
  );
  const [intervalMinutes, setIntervalMinutes] = React.useState(
    String(bridgeStatus?.intervalMinutes ?? 60),
  );
  const [maxConcurrency, setMaxConcurrency] = React.useState(
    String(bridgeStatus?.maxConcurrency ?? 3),
  );
  const [includeCloudBilling, setIncludeCloudBilling] = React.useState(
    Boolean(bridgeStatus?.includeCloudBilling),
  );
  const [trayShowRemaining, setTrayShowRemaining] = React.useState(
    bridgeStatus?.trayShowRemaining ?? true,
  );
  const [agyLoginNoBrowser, setAgyLoginNoBrowser] = React.useState(
    Boolean(bridgeStatus?.agyLoginNoBrowser),
  );

  // AGY bind & Cloud Sync drafts
  const [selectedAgyAccountId, setSelectedAgyAccountId] = React.useState(
    bridgeStatus?.agyBoundAccountId ?? "",
  );
  const [cloudSyncUrl, setCloudSyncUrl] = React.useState(
    bridgeStatus?.cloudSyncUrl ?? "",
  );
  const [cloudSyncApiKey, setCloudSyncApiKey] = React.useState(
    bridgeStatus?.cloudSyncApiKey ?? "",
  );

  // Web alert settings drafts
  const [defaultResetAlertDays, setDefaultResetAlertDays] = React.useState(
    String(settings.defaultResetAlertDays),
  );
  const [billingAlertDays, setBillingAlertDays] = React.useState(
    String(settings.billingAlertDays),
  );
  const [expiringSoonHours, setExpiringSoonHours] = React.useState(
    String(settings.expiringSoonHours),
  );

  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [replace, setReplace] = React.useState<"push" | "pull" | "import" | null>(null);
  const importDraft = React.useRef("");
  const [confirmCleanup, setConfirmCleanup] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    const opening = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!opening) return;

    setHotkey(bridgeStatus?.shortcut ?? "Alt+Q");
    setAutostartEnabled(Boolean(bridgeStatus?.autostartEnabled));
    setAutoRefreshEnabled(bridgeStatus?.autoRefreshEnabled ?? true);
    setIntervalMinutes(String(bridgeStatus?.intervalMinutes ?? 60));
    setMaxConcurrency(String(bridgeStatus?.maxConcurrency ?? 3));
    setIncludeCloudBilling(Boolean(bridgeStatus?.includeCloudBilling));
    setTrayShowRemaining(bridgeStatus?.trayShowRemaining ?? true);
    setAgyLoginNoBrowser(Boolean(bridgeStatus?.agyLoginNoBrowser));
    setSelectedAgyAccountId(bridgeStatus?.agyBindingConfirmed ? bridgeStatus.agyBoundAccountId ?? "" : "");
    setCloudSyncUrl(bridgeStatus?.cloudSyncUrl ?? "");
    setCloudSyncApiKey(bridgeStatus?.cloudSyncApiKey ?? "");
    setDefaultResetAlertDays(String(settings.defaultResetAlertDays));
    setBillingAlertDays(String(settings.billingAlertDays));
    setExpiringSoonHours(String(settings.expiringSoonHours));
    setConfirmCleanup(false);
    setReplace(null);
    importDraft.current = "";
  }, [open, bridgeStatus, settings]);

  if (!open) return null;

  const btnHeight = isWeb ? "min-h-[40px] sm:min-h-[30px]" : "min-h-[28px]";
  const inputHeight = isWeb ? "min-h-[40px] sm:min-h-[30px]" : "h-[28px]";

  const runAction = async (
    key: string,
    fn: () => Promise<void> | void,
    successText?: string,
  ) => {
    setBusyAction(key);
    try {
      await fn();
      if (successText) onNotify("info", successText);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "操作失败，请稍后重试",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDesktopConfig = () => {
    if (!adapter.onSaveDesktopConfig) return;
    const parsedInterval =
      parseFiniteNumberInput(intervalMinutes, {
        min: 5,
        max: 1440,
        round: true,
      }) ?? 60;
    const parsedConcurrency =
      parseFiniteNumberInput(maxConcurrency, { min: 1, max: 5, round: true }) ??
      3;
    void runAction(
      "saveDesktop",
      () =>
        adapter.onSaveDesktopConfig?.({
          hotkey: hotkey.trim(),
          autostartEnabled,
          autoRefreshEnabled,
          intervalMinutes: parsedInterval,
          maxConcurrency: parsedConcurrency,
          includeCloudBilling,
          trayShowRemaining,
          agyLoginNoBrowser,
          cloudSyncUrl: cloudSyncUrl.trim(),
          ...(cloudSyncApiKey.trim() || !cloudSyncUrl.trim()
            ? { cloudSyncApiKey: cloudSyncApiKey.trim() } : {}),
        }),
      "桌面与同步配置已保存",
    );
  };

  const handleExport = () => {
    if (!adapter.onExportBackup) return;
    void runAction("export", async () => {
      const result = await adapter.onExportBackup?.();
      if (typeof result === "string" && result.trim().length > 0) {
        const blob = new Blob([result], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `quotapilot-backup-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        onNotify("info", "备份文件已导出");
      }
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !adapter.onImportBackup) return;
    importDraft.current = await file.text();
    setReplace("import");
  };

  return (
    <div
      role="dialog"
      aria-label="领航舱设置"
      className="absolute inset-0 z-30 flex flex-col"
      style={{ backgroundColor: "var(--qp-bg)" }}
    >
      {replace && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/45 p-4">
          <div role="alertdialog" aria-label="确认替换数据" className="max-w-sm space-y-3 rounded-xl bg-[var(--qp-surface)] p-4 text-[13px]">
            <strong>{replace === "push" ? "用本机数据覆盖云端？" : replace === "pull" ? "用云端数据覆盖本机？" : "用备份覆盖当前数据？"}</strong>
            <p>{replace === "push" ? `将按本机 ${accounts.length} 个账号替换云端记录，云端独有的账号和额度将被删除。`
              : "当前面板的账号和额度会被替换。请先确认已备份。"}</p>
            <div className="flex justify-end gap-3">
              <button type="button" disabled={!!busyAction} className={cn("cursor-pointer px-3", btnHeight)} onClick={() => setReplace(null)}>取消</button>
              <button type="button" disabled={!!busyAction} className={cn("cursor-pointer rounded-lg bg-rose-700 px-3 text-white", btnHeight)}
                onClick={() => void runAction(replace, async () => {
                  if (replace === "push") await adapter.onPushCloudNow?.();
                  else if (replace === "pull") await adapter.onPullCloudNow?.();
                  else await adapter.onImportBackup?.(importDraft.current);
                  importDraft.current = "";
                  setReplace(null);
                }, "已替换数据")}>确认覆盖</button>
            </div>
          </div>
        </div>
      )}
      {/* Drawer header */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-between border-b px-3",
          isWeb ? "min-h-[46px]" : "h-[40px]",
        )}
        style={{
          backgroundColor: "var(--qp-chrome)",
          borderColor: "var(--qp-border)",
        }}
      >
        <span className="text-[13px] font-semibold text-[var(--qp-text)]">
          领航舱设置
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭设置"
          className={cn(
            "inline-flex items-center justify-center rounded-md border text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] cursor-pointer",
            isWeb
              ? "min-h-[40px] min-w-[40px] sm:min-h-[28px] sm:min-w-[28px]"
              : "h-[28px] w-[28px]",
          )}
          style={{
            backgroundColor: "var(--qp-surface)",
            borderColor: "var(--qp-border)",
          }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-[12px]">
        {/* Theme */}
        <section
          className="space-y-2 rounded-xl border p-2.5"
          style={{
            backgroundColor: "var(--qp-surface)",
            borderColor: "var(--qp-border)",
          }}
        >
          <div className="font-semibold text-[var(--qp-text)]">界面主题</div>
          <div className="grid grid-cols-3 gap-1.5">
            {THEME_OPTIONS.map((opt) => {
              const active = theme === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    void runAction("theme", async () => {
                      await adapter.onChangeTheme?.(opt.value);
                      if (isDesktop && adapter.onSaveDesktopConfig) {
                        await adapter.onSaveDesktopConfig({ theme: opt.value });
                      }
                    });
                  }}
                  className={cn(
                    "rounded-md border px-2 text-[12px] font-medium transition-colors cursor-pointer",
                    btnHeight,
                    active
                      ? "border-[var(--qp-accent)] bg-[var(--qp-accent-soft)] text-[var(--qp-accent)] font-semibold"
                      : "border-[var(--qp-border)] bg-[var(--qp-surface-2)] text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)]",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Desktop Hotkey, Autostart & Collector */}
        {isDesktop ? (
          <section
            className="space-y-2.5 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border)",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--qp-text)]">
                桌面唤醒与并行采集
              </span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleSaveDesktopConfig}
                className={cn(
                  "rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                  isWeb ? "min-h-[40px] sm:min-h-[26px]" : "h-[24px]",
                )}
              >
                保存配置
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  全局快捷键（留空禁用）
                </span>
                <input
                  type="text"
                  value={hotkey}
                  onChange={(e) => setHotkey(e.target.value)}
                  placeholder="Alt+Q"
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
              </label>

              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  自动刷新间隔（分钟）
                </span>
                <select
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(e.target.value)}
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                >
                  <option value="15">每 15 分钟</option>
                  <option value="30">每 30 分钟</option>
                  <option value="60">每 60 分钟</option>
                  <option value="120">每 120 分钟</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  并行采集账号数
                </span>
                <select
                  value={maxConcurrency}
                  onChange={(e) => setMaxConcurrency(e.target.value)}
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                >
                  <option value="1">1 并发（最省内存）</option>
                  <option value="2">2 并发</option>
                  <option value="3">3 并发（默认推荐）</option>
                  <option value="4">4 并发</option>
                  <option value="5">5 并发</option>
                </select>
              </label>

              <div className="flex flex-col justify-end gap-1.5 pb-0.5">
                <label className="flex items-center gap-2 text-[12px] text-[var(--qp-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autostartEnabled}
                    onChange={(e) => setAutostartEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 accent-cyan-500"
                  />
                  <span>开机自启</span>
                </label>
                <label className="flex items-center gap-2 text-[12px] text-[var(--qp-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRefreshEnabled}
                    onChange={(e) => setAutoRefreshEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 accent-cyan-500"
                  />
                  <span>后台定时刷新</span>
                </label>
              </div>
              <p className="col-span-full text-[11px] text-[var(--qp-text-muted)]">
                打开面板时自动核对 Antigravity 账号，收起后约每 5 分钟检查一次。检测到切号时更新新账号，其余时间按设定间隔刷新。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-0.5">
              <label className="flex items-center gap-2 text-[12px] text-[var(--qp-text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCloudBilling}
                  onChange={(e) => setIncludeCloudBilling(e.target.checked)}
                  className="h-3.5 w-3.5 accent-cyan-500"
                />
                <span>采集 Cloud Billing</span>
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[var(--qp-text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={trayShowRemaining}
                  onChange={(e) => setTrayShowRemaining(e.target.checked)}
                  className="h-3.5 w-3.5 accent-cyan-500"
                />
                <span>状态栏显示余量</span>
              </label>
              <label className="col-span-full flex items-center gap-2 text-[12px] text-[var(--qp-text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={agyLoginNoBrowser}
                  onChange={(e) => setAgyLoginNoBrowser(e.target.checked)}
                  className="h-3.5 w-3.5 accent-cyan-500"
                />
                <span>官方 CLI 登录时仅复制链接（--no-browser），不自动打开浏览器</span>
              </label>
            </div>
            {agyLoginNoBrowser ? (
              <p className="text-[11px] text-[var(--qp-text-muted)]">
                开启后点击「切换 CLI」将自动复制官方登录链接，可粘贴到任意浏览器资料中确认并填回授权码。
              </p>
            ) : null}
          </section>
        ) : null}

        {/* AGY Hook Bridge */}
        {(adapter.onInstallAgyHooks ||
          adapter.onUninstallAgyHooks ||
          adapter.onBindPendingAgy) ? (
          <section
            className="space-y-2 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--qp-accent)]" />
                <span className="font-semibold text-[var(--qp-text)]">
                  Antigravity 无感上报
                </span>
              </div>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                  bridgeStatus?.agyHooksInstalled
                    ? isDark
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-emerald-500/12 text-emerald-700"
                    : "bg-[var(--qp-surface-2)] text-[var(--qp-text-muted)]",
                )}
              >
                {bridgeStatus?.agyHooksInstalled ? "已安装 Hook" : "未安装"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {adapter.onInstallAgyHooks ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      "installAgy",
                      () => adapter.onInstallAgyHooks?.(false),
                      "Antigravity statusLine & Stop Hook 已配置",
                    )
                  }
                  className={cn(
                    "rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                >
                  {bridgeStatus?.agyHooksInstalled
                    ? "重新校验/修复 Hook"
                    : "一键开启 AGY 自动上报"}
                </button>
              ) : null}

              {bridgeStatus?.agyHooksInstalled && adapter.onUninstallAgyHooks ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      "uninstallAgy",
                      () => adapter.onUninstallAgyHooks?.(),
                      "已卸载 QuotaPilot AGY Hook",
                    )
                  }
                  className={cn(
                    "rounded-md border px-2.5 text-[11px] text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  卸载 Hook
                </button>
              ) : null}
            </div>

            {bridgeStatus?.agyConflictWarning ? (
              <div
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-[11px]",
                  isDark
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                    : "border-amber-500/45 bg-amber-500/10 text-amber-800",
                )}
              >
                <span className="flex items-center gap-1">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>{bridgeStatus.agyConflictWarning}</span>
                </span>
                {adapter.onInstallAgyHooks ? (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        "forceInstallAgy",
                        () => adapter.onInstallAgyHooks?.(true),
                        "已备份原配置并切换至 QuotaPilot Hook",
                      )
                    }
                    className={cn(
                      "shrink-0 rounded bg-amber-500 px-2 text-[11px] font-semibold text-slate-950 cursor-pointer disabled:opacity-50",
                      btnHeight,
                    )}
                  >
                    覆盖安装
                  </button>
                ) : null}
              </div>
            ) : null}

            {accounts.length > 0 ? (
              <div className="flex items-center gap-1.5 pt-0.5">
                <select
                  value={selectedAgyAccountId}
                  onChange={(e) => setSelectedAgyAccountId(e.target.value)}
                  aria-label="当前 AGY 绑定账号"
                  className={cn(
                    "min-w-0 flex-1 rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                >
                  <option value="">无邮箱时先确认归属</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                      {acc.emailHint ? ` (${acc.emailHint})` : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => {
                    if (!selectedAgyAccountId) {
                      void runAction("unbindAgy", () => adapter.onSaveDesktopConfig?.({ agyBoundAccountId: null }), "已取消指定");
                      return;
                    }
                    void runAction(
                      "bindAgy",
                      () =>
                        adapter.onBindPendingAgy
                          ? adapter.onBindPendingAgy(selectedAgyAccountId)
                          : adapter.onSaveDesktopConfig?.({
                              agyBoundAccountId: selectedAgyAccountId,
                            }),
                      "已绑定当前 Antigravity 账号",
                    );
                  }}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <Check className="h-3 w-3" />
                  <span>{selectedAgyAccountId ? "指定归属" : "取消指定"}</span>
                </button>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Cloud Async Sync (Desktop) */}
        {(isDesktop || adapter.onPushCloudNow || adapter.onPullCloudNow) ? (
          <section
            className="space-y-2 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CloudUpload className="h-3.5 w-3.5 text-[var(--qp-accent)]" />
                <span className="font-semibold text-[var(--qp-text)]">
                  云端异步同步（Vercel / Supabase）
                </span>
              </div>
              {bridgeStatus?.lastCloudSyncAt ? (
                <span className="text-[11px] text-[var(--qp-text-muted)]">
                  {formatSyncAgo(bridgeStatus.lastCloudSyncAt)}
                </span>
              ) : null}
            </div>

            {isDesktop ? (
              <div className="space-y-1.5">
                <input
                  type="url"
                  value={cloudSyncUrl}
                  onChange={(e) => setCloudSyncUrl(e.target.value)}
                  placeholder="https://your-quotapilot.vercel.app"
                  aria-label="云端同步地址"
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
                <input
                  type="password"
                  value={cloudSyncApiKey}
                  onChange={(e) => setCloudSyncApiKey(e.target.value)}
                  placeholder={bridgeStatus?.cloudSyncApiKeySet ? "已保存 · 留空保留，更换地址需重新填写" : "SYNC_API_KEY (X-API-Key)"}
                  aria-label="云端同步密钥"
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              {isDesktop && adapter.onSaveDesktopConfig ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSaveDesktopConfig}
                  className={cn(
                    "rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  保存云端密钥
                </button>
              ) : null}

              {adapter.onPushCloudNow ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setReplace("push")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                >
                  <CloudUpload className="h-3 w-3" />
                  <span>用本机覆盖云端</span>
                </button>
              ) : null}

              {adapter.onPullCloudNow ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setReplace("pull")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>从云端拉取</span>
                </button>
              ) : null}
            </div>

            {bridgeStatus?.lastCloudSyncError ? (
              <p className="text-[11px] text-rose-400">
                上次同步失败：{bridgeStatus.lastCloudSyncError}
              </p>
            ) : null}
          </section>
        ) : null}

        {/* Web alert thresholds */}
        {adapter.onSaveWebSettings ? (
          <section
            className="space-y-2 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border)",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--qp-text)]">
                提醒与推荐阈值
              </span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction(
                    "webSettings",
                    () =>
                      adapter.onSaveWebSettings?.({
                        defaultResetAlertDays:
                          parseFiniteNumberInput(defaultResetAlertDays, {
                            min: 0,
                            max: 30,
                            round: true,
                          }) ?? settings.defaultResetAlertDays,
                        billingAlertDays:
                          parseFiniteNumberInput(billingAlertDays, {
                            min: 0,
                            max: 30,
                            round: true,
                          }) ?? settings.billingAlertDays,
                        expiringSoonHours:
                          parseFiniteNumberInput(expiringSoonHours, {
                            min: 1,
                            max: 24,
                            round: true,
                          }) ?? settings.expiringSoonHours,
                      }),
                    "阈值设置已更新",
                  )
                }
                className={cn(
                  "rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                  btnHeight,
                )}
              >
                保存阈值
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  清零预警(天)
                </span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={defaultResetAlertDays}
                  onChange={(e) => setDefaultResetAlertDays(e.target.value)}
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] tabular-nums text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  扣费提醒(天)
                </span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={billingAlertDays}
                  onChange={(e) => setBillingAlertDays(e.target.value)}
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] tabular-nums text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-[var(--qp-text-muted)]">
                  临期优先(小时)
                </span>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={expiringSoonHours}
                  onChange={(e) => setExpiringSoonHours(e.target.value)}
                  className={cn(
                    "w-full rounded-md border px-2 text-[12px] tabular-nums text-[var(--qp-text)]",
                    inputHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
              </label>
            </div>
          </section>
        ) : null}

        {/* App Version & Online Update (Desktop) */}
        {isDesktop && adapter.onCheckAppUpdate ? (
          <section
            className="space-y-2 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--qp-surface)",
              borderColor: "var(--qp-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-[var(--qp-text)]">
                  版本与在线更新
                </div>
                <div className="text-[11px] text-[var(--qp-text-muted)]">
                  当前版本 {bridgeStatus?.appVersion ? `v${bridgeStatus.appVersion}` : "桌面端"}
                  {adapter.appUpdate?.available && adapter.appUpdate.latestVersion
                    ? ` · 可更新至 v${adapter.appUpdate.latestVersion}`
                    : ""}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyAction !== null || Boolean(adapter.appUpdateProgress)}
                  onClick={() =>
                    void runAction("checkUpdate", async () => {
                      const res = await adapter.onCheckAppUpdate?.();
                      if (res?.available && res.latestVersion) {
                        onNotify("info", `发现新版本 v${res.latestVersion}`);
                      } else {
                        onNotify("info", "当前已是最新版本");
                      }
                    })
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <RefreshCw className={cn("h-3 w-3", busyAction === "checkUpdate" && "animate-spin")} />
                  <span>检查更新</span>
                </button>

                {adapter.appUpdate?.available && adapter.onInstallAppUpdate ? (
                  <button
                    type="button"
                    disabled={busyAction !== null || Boolean(adapter.appUpdateProgress)}
                    onClick={() =>
                      void runAction("installUpdate", async () => {
                        await adapter.onInstallAppUpdate?.();
                      })
                    }
                    className={cn(
                      "rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                      btnHeight,
                    )}
                  >
                    立即更新至 v{adapter.appUpdate.latestVersion}
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {/* Data Cleanup, JSON Backup & Lock */}
        <section
          className="space-y-2 rounded-xl border p-2.5"
          style={{
            backgroundColor: "var(--qp-surface)",
            borderColor: "var(--qp-border)",
          }}
        >
          <div className="font-semibold text-[var(--qp-text)]">
            数据维护与备份
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {adapter.onCleanupManualPools ? (
              confirmCleanup ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction("cleanup", async () => {
                        const res = await adapter.onCleanupManualPools?.();
                        setConfirmCleanup(false);
                        const removed = res?.removedCount;
                        onNotify(
                          "info",
                          removed !== undefined
                            ? `已清理 ${removed} 个手动预设池`
                            : "已清理历史手动预设池",
                        );
                      })
                    }
                    className={cn(
                      "rounded-md bg-amber-500 px-2.5 text-[11px] font-semibold text-slate-950 cursor-pointer disabled:opacity-50",
                      btnHeight,
                    )}
                  >
                    确认仅保留真实/自动复位池
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCleanup(false)}
                    className={cn(
                      "rounded-md border px-2 text-[11px] text-[var(--qp-text-secondary)] cursor-pointer",
                      btnHeight,
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface-2)",
                      borderColor: "var(--qp-border)",
                    }}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmCleanup(true)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text-secondary)] hover:border-amber-500/50 hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                  <span>清理历史手动预设池</span>
                </button>
              )
            ) : null}

            {adapter.onExportBackup ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleExport}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                  btnHeight,
                )}
                style={{
                  backgroundColor: "var(--qp-surface-2)",
                  borderColor: "var(--qp-border)",
                }}
              >
                <Download className="h-3 w-3" />
                <span>导出 JSON</span>
              </button>
            ) : null}

            {adapter.onImportBackup ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleImportFile(e)}
                />
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => fileInputRef.current?.click()}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface-2)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <Upload className="h-3 w-3" />
                  <span>导入 JSON</span>
                </button>
              </>
            ) : null}

            {adapter.onLock ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction("lock", () => adapter.onLock?.())}
                className={cn(
                  "ml-auto inline-flex items-center gap-1 rounded-md border border-rose-500/35 px-2.5 text-[11px] font-medium text-rose-400 hover:bg-rose-500/15 cursor-pointer disabled:opacity-50",
                  btnHeight,
                )}
              >
                <Lock className="h-3 w-3" />
                <span>锁定面板</span>
              </button>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
