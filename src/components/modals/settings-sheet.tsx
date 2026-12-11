"use client";

import * as React from "react";
import {
  Check,
  Chrome,
  Copy,
  DatabaseBackup,
  Download,
  KeyRound,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  AppSettingDto,
  CollectorStatusResponse,
  DashboardData,
} from "@/types/quota";

interface SettingsSheetProps {
  open: boolean;
  settings: AppSettingDto;
  collectorStatus?: CollectorStatusResponse | null;
  onCollectorConfigChanged?: () => void;
  onClose: () => void;
  onSaved: (settings: AppSettingDto) => void;
  onImported: (dashboard: DashboardData, summary: string) => void;
}

interface PendingImportPreview {
  fileName: string;
  rawText: string;
  accountCount: number;
  poolCount: number;
}

export function SettingsSheet({
  open,
  settings,
  collectorStatus,
  onCollectorConfigChanged,
  onClose,
  onSaved,
  onImported,
}: SettingsSheetProps) {
  const [defaultResetAlertDays, setDefaultResetAlertDays] = React.useState(
    String(settings.defaultResetAlertDays),
  );
  const [billingAlertDays, setBillingAlertDays] = React.useState(
    String(settings.billingAlertDays),
  );
  const [expiringSoonHours, setExpiringSoonHours] = React.useState(
    String(settings.expiringSoonHours),
  );
  const [saving, setSaving] = React.useState(false);
  const [savingCollector, setSavingCollector] = React.useState(false);
  const [copiedDiag, setCopiedDiag] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const [exporting, setExporting] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [backupError, setBackupError] = React.useState<string | null>(null);
  const [pendingImport, setPendingImport] =
    React.useState<PendingImportPreview | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [copiedCurl, setCopiedCurl] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setDefaultResetAlertDays(String(settings.defaultResetAlertDays));
    setBillingAlertDays(String(settings.billingAlertDays));
    setExpiringSoonHours(String(settings.expiringSoonHours));
    setErrorMsg(null);
    setBackupError(null);
    setPendingImport(null);
    setCopiedCurl(false);
  }, [open, settings]);

  if (!open) return null;

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const curlSnippet = `# V2 批量自动同步（扩展 / 脚本推荐）
curl -X POST "${origin}/api/v1/quota/sync" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: <YOUR_SYNC_API_KEY>" \\
  -d '{"mode":"batch","accountKey":"work@gmail.com","account":{"defaultName":"主号-工作","emailHint":"work@gmail.com","planTier":"AI Pro"},"pools":[{"poolKey":"flow_credits","remainingValue":850,"totalValue":1000}]}'

# 连通性测试：GET ${origin}/api/v1/quota/sync/status`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultResetAlertDays: Number(defaultResetAlertDays),
          billingAlertDays: Number(billingAlertDays),
          expiringSoonHours: Number(expiringSoonHours),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "保存设置失败");
      }
      onSaved(json.settings);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存设置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setBackupError(null);
    try {
      const res = await fetch("/api/backup/export", { cache: "no-store" });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "导出备份失败");
      }
      const blob = await res.blob();
      const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `quotapilot-backup-${yyyymmdd}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : "导出备份失败");
    } finally {
      setExporting(false);
    }
  };

  const handleFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    setBackupError(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const version = (parsed as { schemaVersion?: unknown }).schemaVersion;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        (version !== 1 && version !== 2) ||
        !Array.isArray((parsed as { accounts?: unknown }).accounts)
      ) {
        throw new Error("无效的 QuotaPilot 备份文件（需包含 schemaVersion: 1 或 2 与 accounts 数组）");
      }

      const accountsArr = (
        parsed as { accounts: Array<{ pools?: unknown[] }> }
      ).accounts;
      const poolCount = accountsArr.reduce(
        (sum, acc) => sum + (Array.isArray(acc.pools) ? acc.pools.length : 0),
        0,
      );

      setPendingImport({
        fileName: file.name,
        rawText: text,
        accountCount: accountsArr.length,
        poolCount,
      });
    } catch (err) {
      setPendingImport(null);
      setBackupError(
        err instanceof Error ? err.message : "无法读取该 JSON 文件",
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport) return;
    setImporting(true);
    setBackupError(null);

    try {
      const res = await fetch("/api/backup/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pendingImport.rawText,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "导入还原失败");
      }

      onImported(
        json.dashboard,
        `已从「${pendingImport.fileName}」成功还原 ${json.accountsImported} 个账号、${json.poolsImported} 个额度池。`,
      );
      setPendingImport(null);
      onClose();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : "导入还原失败");
    } finally {
      setImporting(false);
    }
  };

  const handlePatchCollectorConfig = async (
    patch: Partial<CollectorStatusResponse["config"]>,
  ) => {
    setSavingCollector(true);
    try {
      const res = await fetch("/api/collector/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        onCollectorConfigChanged?.();
      }
    } finally {
      setSavingCollector(false);
    }
  };

  const handleCopyDiag = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(collectorStatus?.job.lastDiagnostics ?? [], null, 2),
      );
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2000);
    } catch {
      // Ignore clipboard fallback
    }
  };

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      window.setTimeout(() => setCopiedCurl(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-md flex-col border-l border-[var(--border)] bg-[var(--card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-500" />
            <h2 className="text-base font-bold text-[var(--foreground)]">
              设置与备份
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置抽屉"
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {collectorStatus?.availability.available ? (
            <div className="space-y-3 border-b border-[var(--border)] pb-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                  <Chrome className="h-4 w-4 text-blue-500" />
                  <span>本机自动采集与定时刷新</span>
                </div>
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  已检测到本机 Chrome
                </span>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 px-3 py-2.5 text-xs cursor-pointer">
                <span>开启本机后台静默定时刷新（零弹窗）</span>
                <input
                  type="checkbox"
                  disabled={savingCollector}
                  checked={collectorStatus.config.autoRefreshEnabled}
                  onChange={(e) =>
                    void handlePatchCollectorConfig({
                      autoRefreshEnabled: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-blue-600"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--muted-foreground)]">定时刷新频率</span>
                <div className="flex items-center gap-1.5">
                  {[30, 60, 120].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={savingCollector}
                      onClick={() =>
                        void handlePatchCollectorConfig({ intervalMinutes: mins })
                      }
                      className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-medium cursor-pointer ${
                        collectorStatus.config.intervalMinutes === mins
                          ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300"
                          : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                      }`}
                    >
                      {mins} 分钟
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-xs cursor-pointer">
                <span className="text-[var(--muted-foreground)]">
                  同时扫描 Google Cloud Billing 赠金页（可选）
                </span>
                <input
                  type="checkbox"
                  disabled={savingCollector}
                  checked={collectorStatus.config.includeCloudBilling}
                  onChange={(e) =>
                    void handlePatchCollectorConfig({
                      includeCloudBilling: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-blue-600"
                />
              </label>

              <details className="rounded-lg border border-[var(--border)] p-2.5 text-xs">
                <summary className="flex cursor-pointer items-center justify-between font-medium text-[var(--foreground)]">
                  <span>最近一次采集诊断（{collectorStatus.job.lastDiagnostics.length} 条）</span>
                  <span className="text-[11px] text-[var(--muted-foreground)]">展开查看</span>
                </summary>
                <div className="mt-2 space-y-2">
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopyDiag}
                    >
                      {copiedDiag ? "已复制诊断" : "复制诊断 JSON"}
                    </Button>
                  </div>
                  <pre className="max-h-44 overflow-auto rounded bg-slate-950 p-2 text-[10px] leading-relaxed text-slate-100">
                    {collectorStatus.job.lastDiagnostics.length > 0
                      ? JSON.stringify(collectorStatus.job.lastDiagnostics, null, 2)
                      : "暂无本机采集诊断记录，点击顶部「+ 添加 Google 账号」或「全部刷新」后生成。"}
                  </pre>
                </div>
              </details>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                预警与智能推荐阈值
              </h3>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                修改后将实时生效于顶部预警条与「现在该用哪个号」推荐排序
              </p>
            </div>

            {errorMsg ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {errorMsg}
              </div>
            ) : null}

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium">
                  月度清零提前预警天数（默认 5 天）
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={defaultResetAlertDays}
                  onChange={(e) => setDefaultResetAlertDays(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  Flow Credits / Cloud 赠金余额大于 0 且距清零不超过该天数时触发提醒（设为 0 关闭）。
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">
                  订阅扣费提前预警天数（默认 3 天）
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={billingAlertDays}
                  onChange={(e) => setBillingAlertDays(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  距离每月扣费日不超过该天数时，带出月费与生态标签提醒续费决策（设为 0 关闭）。
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">
                  「即将重置 · 优先用」时间窗（小时，默认 3 小时）
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={expiringSoonHours}
                  onChange={(e) => setExpiringSoonHours(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  满血或半血状态池距重置不超过该小时数时，顶部推荐优先消耗以免浪费。
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? "保存中..." : "保存阈值设置"}
              </Button>
            </div>
          </form>

          {/* JSON 数据备份与还原 */}
          <div className="space-y-3 border-t border-[var(--border)] pt-5">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                <DatabaseBackup className="h-4 w-4 text-emerald-500" />
                <span>JSON 数据备份与还原</span>
              </div>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                导出完整账号、额度池实时状态与阈值设置，或从本地备份文件覆盖还原。
              </p>
            </div>

            {backupError ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {backupError}
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="touch"
                disabled={exporting}
                onClick={handleExport}
                className="flex-1"
              >
                <Download className="h-4 w-4" />
                <span>{exporting ? "导出中..." : "导出 JSON 备份"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="touch"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="flex-1"
              >
                <Upload className="h-4 w-4" />
                <span>选择文件导入</span>
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileSelected}
                className="hidden"
              />
            </div>

            {pendingImport ? (
              <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                <div className="font-semibold text-amber-900 dark:text-amber-100">
                  即将覆盖当前数据：{pendingImport.fileName}
                </div>
                <p className="text-amber-800 dark:text-amber-200">
                  包含 {pendingImport.accountCount} 个账号、{pendingImport.poolCount} 个额度池。导入将在事务中清空现有数据并完整恢复。
                </p>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPendingImport(null)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={importing}
                    onClick={handleConfirmImport}
                  >
                    {importing ? "还原中..." : "确认覆盖还原"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* V2 自动同步接口说明 */}
          <div className="space-y-2.5 border-t border-[var(--border)] pt-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                <KeyRound className="h-4 w-4 text-violet-500" />
                <span>V2 外部自动同步接口</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyCurl}
              >
                {copiedCurl ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>复制 curl</span>
                  </>
                )}
              </Button>
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              支持加载仓库内 <code>extension/</code> Chrome 伴侣扩展实现真实数据自动回传，或由本地脚本携带请求头{" "}
              <code>X-API-Key</code>（匹配环境变量 <code>SYNC_API_KEY</code>）推送更新：
            </p>
            <ol className="list-decimal space-y-1 pl-4 text-[11px] text-[var(--muted-foreground)]">
              <li>Chrome 打开 <code>chrome://extensions</code> 并开启右上角「开发者模式」；</li>
              <li>点击「加载已解压的扩展程序」，选择项目根目录下的 <code>extension/</code> 文件夹；</li>
              <li>在扩展弹窗填入当前面板地址、<code>SYNC_API_KEY</code> 与对应 Google 邮箱，点「一键全量同步」即可。</li>
            </ol>
            <pre className="overflow-x-auto rounded-lg border border-[var(--border)] bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100">
              {curlSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
