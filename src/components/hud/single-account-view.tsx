"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  LogIn,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react";
import {
  computeAccountRingMetrics,
  isShortWindowPool,
  isWeeklyPool,
} from "@/lib/quota/hud-metrics";
import {
  cn,
  formatCompactCountdown,
  formatCurrency,
  formatNumberCompact,
  formatSyncAgo,
} from "@/lib/utils";
import type {
  AccountDto,
  AlertItem,
  PlanTier,
  QuotaPoolDto,
  RecommendationItem,
} from "@/types/quota";
import { DualRingGauge } from "./dual-ring-gauge";
import { TelemetryBar } from "./telemetry-bar";
import { TelemetryDetailBar } from "./telemetry-detail-bar";
import {
  filterAccountPoolsForHudTab,
  formatBillingSummary,
  getAccountConnectionState,
  isAccountAgyLive,
  resolveAgyActionLabel,
  type DesktopBridgeStatus,
  type HudHostAdapter,
} from "./types";

interface SingleAccountViewProps {
  account: AccountDto;
  alerts: AlertItem[];
  recommendations: RecommendationItem[];
  now: Date;
  isDark: boolean;
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  selectedPoolId?: string | null;
  selectedDetail?: { accountId: string; poolId: string } | null;
  dismissedError: string;
  onDismissError: (err: string) => void;
  onSelectPool: (accountId: string, pool: QuotaPoolDto) => void;
  onCloseDetail: () => void;
  onManage: () => void;
  onCopyEmail: (
    email: string,
    account: AccountDto,
    options?: { silent?: boolean },
  ) => Promise<void> | void;
  onNotify: (kind: "info" | "error", text: string) => void;
}

function shortTierLabel(tier: PlanTier): string {
  switch (tier) {
    case "AI Ultra":
      return "Ultra";
    case "AI Pro":
      return "Pro";
    case "AI Plus":
      return "Plus";
    default:
      return "未识别";
  }
}

function hasNumericRemaining(pool: QuotaPoolDto | null): pool is QuotaPoolDto & {
  remainingValue: number;
} {
  return (
    pool !== null &&
    pool.remainingValue !== null &&
    pool.remainingValue !== undefined
  );
}

/**
 * Focused single-account 4-section card layout shared by Desktop & Web.
 */
export function SingleAccountView({
  account,
  alerts,
  recommendations,
  now,
  isDark,
  adapter,
  bridgeStatus,
  selectedPoolId = null,
  selectedDetail = null,
  dismissedError,
  onDismissError,
  onSelectPool,
  onCloseDetail,
  onManage,
  onCopyEmail,
  onNotify,
}: SingleAccountViewProps) {
  const isWeb = adapter.mode === "web";
  const isDesktop = adapter.mode === "desktop";
  const [updatingPoolId, setUpdatingPoolId] = React.useState<string | null>(null);
  const [loginCode, setLoginCode] = React.useState("");
  const [submittingCode, setSubmittingCode] = React.useState(false);

  React.useEffect(() => {
    if (!bridgeStatus?.agyLoginBusy) {
      setLoginCode("");
      setSubmittingCode(false);
    }
  }, [bridgeStatus?.agyLoginBusy]);

  const connection = React.useMemo(
    () => getAccountConnectionState(account, bridgeStatus),
    [account, bridgeStatus],
  );
  const agPools = React.useMemo(
    () => filterAccountPoolsForHudTab(account.pools, "agy"),
    [account.pools],
  );
  const geminiPools = React.useMemo(
    () => filterAccountPoolsForHudTab(account.pools, "gemini"),
    [account.pools],
  );
  const benefitPools = React.useMemo(
    () => filterAccountPoolsForHudTab(account.pools, "benefits"),
    [account.pools],
  );

  const agRingMetrics = React.useMemo(
    () => computeAccountRingMetrics({ ...account, pools: agPools }, now),
    [account, agPools, now],
  );

  const billing = React.useMemo(
    () => formatBillingSummary(account, now),
    [account, now],
  );

  const agCurrent = bridgeStatus?.agyVerifiedId === account.id;
  const isAgyLive =
    agCurrent || (isWeb && isAccountAgyLive(account, bridgeStatus));
  const agTime =
    Date.parse(bridgeStatus?.agyCheckedAt?.[account.id] ?? "") ||
    agPools
      .filter((p) => p.lastUpdatedBy === "api")
      .reduce((t, p) => Math.max(t, Date.parse(p.updatedAt) || 0), 0);
  const agAge = agTime ? formatSyncAgo(new Date(agTime).toISOString(), now) : null;
  const agHasAutoReset = agPools.some((p) => p.lastUpdatedBy === "auto_reset");

  const geminiLatest = geminiPools.reduce(
    (time, p) =>
      p.lastUpdatedBy === "api" ? Math.max(time, Date.parse(p.updatedAt) || 0) : time,
    0,
  );
  const geminiSyncAgo = formatSyncAgo(
    geminiLatest ? new Date(geminiLatest).toISOString() : account.lastSyncedAt,
    now,
  );

  const accountAlerts = React.useMemo(
    () => alerts.filter((a) => a.accountId === account.id),
    [alerts, account.id],
  );

  const effectiveSelectedDetail =
    selectedDetail ??
    (selectedPoolId ? { accountId: account.id, poolId: selectedPoolId } : null);

  const selectedPool = React.useMemo(
    () =>
      effectiveSelectedDetail?.accountId === account.id
        ? account.pools.find(
            (p) => p.id === effectiveSelectedDetail.poolId && p.enabled,
          ) ?? null
        : null,
    [account.id, account.pools, effectiveSelectedDetail],
  );

  const selectedInAg = selectedPool
    ? agPools.some((p) => p.id === selectedPool.id)
    : false;
  const selectedInGemini = selectedPool
    ? geminiPools.some((p) => p.id === selectedPool.id)
    : false;
  const selectedInBenefits = selectedPool
    ? benefitPools.some((p) => p.id === selectedPool.id)
    : false;

  const notices = (["developer", "ai_studio"] as const)
    .map((source) => ({
      source,
      notice: bridgeStatus?.chromeNotices?.[`${account.id}:${source}`],
    }))
    .filter((item): item is { source: "developer" | "ai_studio"; notice: string } =>
      Boolean(item.notice),
    );

  const collectorError = bridgeStatus?.collectorError;
  const emailDisplay =
    account.emailHint ||
    (account.accountKey?.includes("@") ? account.accountKey : null);
  const mainName =
    emailDisplay && account.name === emailDisplay.split("@")[0]
      ? emailDisplay
      : account.name;

  const runSafe = (fn?: () => Promise<void> | void) => {
    if (!fn) return;
    void Promise.resolve(fn()).catch((err) =>
      onNotify("error", err instanceof Error ? err.message : "操作失败"),
    );
  };

  const quickTogglePool = async (pool: QuotaPoolDto) => {
    if (!adapter.onUpdatePool || updatingPoolId) return;
    setUpdatingPoolId(pool.id);
    try {
      await adapter.onUpdatePool(pool, {
        status: pool.status === "limited" ? "full" : "limited",
      });
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "更新失败");
    } finally {
      setUpdatingPoolId(null);
    }
  };

  const quickDeductBenefit = async (pool: QuotaPoolDto) => {
    if (!adapter.onUpdatePool || updatingPoolId) return;
    setUpdatingPoolId(pool.id);
    try {
      await adapter.onUpdatePool(pool, { delta: -(pool.quickStep ?? 1) });
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "扣减失败");
    } finally {
      setUpdatingPoolId(null);
    }
  };

  const resolvePoolHighlight = (
    poolId: string,
  ): "recommended" | "expiring" | null => {
    for (const rec of recommendations) {
      if (rec.best?.poolId === poolId) {
        return rec.best.expiringSoon ? "expiring" : "recommended";
      }
    }
    return null;
  };

  const tierBadgeClass =
    account.planTier === "AI Ultra"
      ? isDark
        ? "border-violet-500/35 bg-violet-500/15 text-violet-300"
        : "border-violet-500/30 bg-violet-500/10 text-violet-700"
      : account.planTier === "AI Pro"
        ? isDark
          ? "border-cyan-500/35 bg-cyan-500/12 text-cyan-300"
          : "border-cyan-600/30 bg-cyan-500/10 text-cyan-700"
        : account.planTier === "AI Plus"
          ? isDark
            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
            : "border-emerald-600/30 bg-emerald-500/10 text-emerald-700"
          : "border-[var(--qp-border)] bg-[var(--qp-surface-2)] text-[var(--qp-text-muted)]";

  const hasAnyPools =
    agPools.length > 0 || geminiPools.length > 0 || benefitPools.length > 0;
  const agyActionLabel = resolveAgyActionLabel({
    isCurrentCli: agCurrent,
    hasHistory: agPools.length > 0 || Boolean(agAge),
  });
  const fromChrome = account.chromeProfile === "Chrome 扩展";
  const btnHeight = isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[26px]";

  const renderGeminiAction = () => {
    if (account.syncStatus === "needs_login") {
      if (adapter.onOpenSource) {
        return (
          <button
            type="button"
            onClick={() => runSafe(() => adapter.onOpenSource?.("gemini", account.id))}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 text-[11px] font-medium cursor-pointer",
              btnHeight,
              isDark
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : "border-amber-500/45 bg-amber-500/12 text-amber-800 hover:bg-amber-500/20",
            )}
          >
            <LogIn className="h-3 w-3" />
            <span>打开登录</span>
          </button>
        );
      }
      if (adapter.onReloginAccount) {
        return (
          <button
            type="button"
            disabled={Boolean(bridgeStatus?.collectorBusy)}
            onClick={() => runSafe(() => adapter.onReloginAccount?.(account))}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 text-[11px] font-medium cursor-pointer disabled:opacity-50",
              btnHeight,
              isDark
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-amber-500/45 bg-amber-500/12 text-amber-800",
            )}
          >
            <LogIn className="h-3 w-3" />
            <span>Google 需重登</span>
          </button>
        );
      }
      return (
        <span className="text-[11px] font-medium text-amber-400">
          需重新登录
        </span>
      );
    }

    if (adapter.onOpenSource) {
      return (
        <button
          type="button"
          onClick={() => runSafe(() => adapter.onOpenSource?.("gemini", account.id))}
          title="在日常 Chrome 中打开 Gemini 用量页"
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[var(--qp-accent)] hover:bg-[var(--qp-surface-2)] cursor-pointer",
            btnHeight,
          )}
        >
          <span>
            {fromChrome && geminiSyncAgo ? `Chrome · ${geminiSyncAgo}` : "打开用量页"}
          </span>
          <ExternalLink className="h-3 w-3 opacity-80" />
        </button>
      );
    }

    if (adapter.onRefreshAccount && bridgeStatus?.collectorAvailable !== false) {
      const refreshingThis =
        Boolean(bridgeStatus?.collectorBusy) &&
        bridgeStatus?.refreshingAccountId === account.id;
      return (
        <button
          type="button"
          disabled={Boolean(bridgeStatus?.collectorBusy)}
          onClick={() => runSafe(() => adapter.onRefreshAccount?.(account))}
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-2 text-[11px] text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
            btnHeight,
          )}
        >
          <span>{geminiSyncAgo ?? "刷新"}</span>
          <RefreshCw className={cn("h-3 w-3", refreshingThis && "animate-spin text-[var(--qp-accent)]")} />
        </button>
      );
    }

    return (
      <span className="text-[11px] text-[var(--qp-text-muted)]">
        {geminiSyncAgo ?? "未同步"}
      </span>
    );
  };

  return (
    <div className="space-y-3 p-3.5">
      {/* Live runtime & alert strips (rendered only when relevant) */}
      {isDesktop && bridgeStatus?.agyLoginBusy ? (
        <div
          role="status"
          className={cn(
            "space-y-2 rounded-xl border px-3 py-2 text-[12px]",
            isDark
              ? "border-cyan-500/35 bg-cyan-500/12 text-cyan-200"
              : "border-cyan-600/30 bg-cyan-500/10 text-cyan-900",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span>
              {bridgeStatus.agyLoginUrl
                ? "请用目标 Chrome 资料打开链接并粘贴授权码："
                : bridgeStatus.agyLoginNoBrowser
                  ? "正在获取官方登录链接…"
                  : "正在等待浏览器完成 Antigravity 官方登录…"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {bridgeStatus.agyLoginUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(
                          bridgeStatus.agyLoginUrl!,
                        );
                        onNotify("info", "已复制官方登录链接");
                      } catch {
                        onNotify("error", "复制链接失败");
                      }
                    })();
                  }}
                  className="cursor-pointer rounded-md border border-current/25 px-2 py-0.5 text-[11px] font-medium hover:bg-white/10"
                >
                  复制链接
                </button>
              ) : null}
              {adapter.onCancelAgyLogin ? (
                <button
                  type="button"
                  onClick={() => runSafe(adapter.onCancelAgyLogin)}
                  className="cursor-pointer rounded-md border border-current/25 px-2.5 py-0.5 text-[11px] font-medium hover:bg-white/10"
                >
                  取消
                </button>
              ) : null}
            </div>
          </div>
          {bridgeStatus.agyLoginUrl && adapter.onSubmitAgyLoginCode ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (submittingCode || !loginCode.trim()) return;
                setSubmittingCode(true);
                void (async () => {
                  try {
                    await adapter.onSubmitAgyLoginCode!(loginCode);
                    setLoginCode("");
                  } catch (err) {
                    onNotify(
                      "error",
                      err instanceof Error ? err.message : "提交授权码失败",
                    );
                  } finally {
                    setSubmittingCode(false);
                  }
                })();
              }}
            >
              <input
                type="text"
                value={loginCode}
                onChange={(e) => setLoginCode(e.target.value)}
                placeholder="粘贴官方页面返回的授权码"
                className="h-7 min-w-0 flex-1 rounded-md border border-current/25 bg-black/15 px-2 text-[11px] text-current placeholder:text-current/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submittingCode || !loginCode.trim()}
                className="h-7 shrink-0 cursor-pointer rounded-md bg-[var(--qp-accent)] px-2.5 text-[11px] font-semibold text-slate-950 disabled:opacity-50"
              >
                {submittingCode ? "提交中" : "提交"}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {isDesktop &&
      bridgeStatus?.collectorBusy &&
      (!bridgeStatus.refreshingAccountId ||
        bridgeStatus.refreshingAccountId === account.id) ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-accent-soft)] px-3 py-2 text-[12px] text-[var(--qp-text)]"
        >
          <span>{bridgeStatus.refreshProgressLabel || "正在同步当前账号数据…"}</span>
          {adapter.onCancelCollector ? (
            <button
              type="button"
              onClick={() => runSafe(adapter.onCancelCollector)}
              className="shrink-0 cursor-pointer rounded-md border border-[var(--qp-border-strong)] px-2.5 py-0.5 text-[11px] font-medium"
            >
              取消
            </button>
          ) : null}
        </div>
      ) : collectorError && collectorError !== dismissedError ? (
        <div
          role="alert"
          className={cn(
            "flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-[12px]",
            isDark
              ? "border-amber-500/35 bg-amber-500/12 text-amber-200"
              : "border-amber-500/35 bg-amber-500/10 text-amber-900",
          )}
        >
          <span className="min-w-0 break-words">{collectorError}</span>
          <button
            type="button"
            onClick={() => onDismissError(collectorError)}
            className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
          >
            知道了
          </button>
        </div>
      ) : null}

      {accountAlerts.length > 0 ? (
        <div className="space-y-1.5">
          {accountAlerts.map((alert) => {
            const isDanger = alert.severity === "danger";
            return (
              <div
                key={alert.id}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px]",
                  isDanger
                    ? isDark
                      ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                      : "border-rose-500/35 bg-rose-500/10 text-rose-900"
                    : isDark
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-900",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{alert.title}</div>
                    <div className="truncate text-[11px] opacity-80">
                      {alert.detail}
                    </div>
                  </div>
                </div>
                {adapter.onDismissAlert ? (
                  <button
                    type="button"
                    onClick={() => runSafe(() => adapter.onDismissAlert?.(alert))}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-md border border-current/25 px-2 text-[11px] font-medium hover:bg-white/10 cursor-pointer",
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

      {/* Section ①: Account Overview Strip */}
      <section
        aria-label="账号概览"
        className="rounded-xl border px-3.5 py-3"
        style={{
          backgroundColor: "var(--qp-surface)",
          borderColor: "var(--qp-border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: account.colorTag || "#06B6D4" }}
              aria-hidden="true"
            />
            <span className="truncate text-[14px] font-semibold text-[var(--qp-text)]">
              {mainName}
            </span>
            {emailDisplay ? (
              <button
                type="button"
                onClick={() => onCopyEmail(emailDisplay, account)}
                aria-label={`复制 ${emailDisplay}`}
                title={`点击复制 ${emailDisplay}`}
                className={cn(
                  "inline-flex shrink-0 items-center rounded-md px-1.5 text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer",
                  isWeb ? "min-h-[40px] sm:min-h-[24px]" : "h-[24px]",
                )}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            ) : null}
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-[1px] text-[10px] font-semibold",
                tierBadgeClass,
              )}
            >
              {shortTierLabel(account.planTier)}
            </span>
          </div>

          <button
            type="button"
            onClick={onManage}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--qp-border)] bg-[var(--qp-surface-2)] px-2.5 text-[11px] font-medium text-[var(--qp-text-secondary)] hover:border-[var(--qp-accent)] hover:text-[var(--qp-text)] cursor-pointer",
              btnHeight,
            )}
          >
            <Pencil className="h-3 w-3" />
            <span>编辑</span>
          </button>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--qp-text-muted)]">
          {emailDisplay && emailDisplay !== mainName ? (
            <span className="truncate">{emailDisplay}</span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <CreditCard className="h-3 w-3 text-amber-500/80" />
            <span>
              {account.expiryDate
                ? `到期 ${account.expiryDate}`
                : account.renewalDate
                  ? `续费 ${account.renewalDate}`
                  : account.billingDay
                    ? `每月 ${account.billingDay} 日`
                    : "未设置续费日"}
            </span>
            {billing ? (
              <strong
                className={cn(
                  "ml-1 font-medium",
                  billing.urgent
                    ? isDark
                      ? "text-amber-300"
                      : "text-amber-700"
                    : "text-[var(--qp-text-secondary)]",
                )}
              >
                · {billing.text}
              </strong>
            ) : null}
            {account.billingProvider &&
            !billing?.text.includes(account.billingProvider) ? (
              <span>· {account.billingProvider}</span>
            ) : null}
          </span>
        </div>

        {/* Onboarding card for newly added pending accounts with zero pools */}
        {connection.state === "pending" && !hasAnyPools ? (
          <div
            className="mt-3 rounded-lg border border-dashed px-3 py-2.5 text-[12px]"
            style={{
              backgroundColor: "var(--qp-surface-2)",
              borderColor: "var(--qp-border-strong)",
            }}
          >
            <p className="font-medium text-[var(--qp-text)]">
              此账号尚未同步数据
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--qp-text-muted)]">
              {isDesktop
                ? "在日常 Chrome 启用扩展后访问 Google 用量页，或直接切换本机 Antigravity 登录，即可自动回填额度。"
                : "通过 Chrome 扩展或桌面端同步后，此账号的额度将自动显示在这里。"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {adapter.onOpenSource ? (
                <button
                  type="button"
                  onClick={() => runSafe(() => adapter.onOpenSource?.("connect", account.id))}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg bg-[var(--qp-accent)] px-3 text-[11px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer",
                    btnHeight,
                  )}
                >
                  <span>{bridgeStatus?.chromeConnected ? "打开 Chrome 同步" : "连接 Chrome"}</span>
                </button>
              ) : null}
              {adapter.onAddPool ? (
                <button
                  type="button"
                  onClick={onManage}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border border-[var(--qp-border-strong)] bg-[var(--qp-surface)] px-3 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer",
                    btnHeight,
                  )}
                >
                  <span>手动补充额度</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {/* Section ②: Antigravity Core Usage (always matches selected account) */}
      <section
        aria-label="Antigravity 用量"
        className="rounded-xl border px-3.5 py-3"
        style={{
          backgroundColor: "var(--qp-surface)",
          borderColor: agCurrent ? "var(--qp-accent)" : "var(--qp-border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--qp-text)]">
              Antigravity
            </span>
            {agCurrent ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-[1px] text-[10px] font-semibold",
                  isDark
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-emerald-500/15 text-emerald-700",
                )}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span>本机 CLI{agAge ? ` · ${agAge}` : " · 实时"}</span>
              </span>
            ) : (
              <span className="rounded-full bg-[var(--qp-surface-2)] px-2 py-[1px] text-[10px] text-[var(--qp-text-muted)]">
                {agAge ? `上次核对快照 · ${agAge}` : "尚未核对本机 CLI"}
                {agHasAutoReset ? " · 含自动复位" : ""}
              </span>
            )}
          </div>

          {isDesktop && agyActionLabel && adapter.onTriggerAgyLogin ? (
            <button
              type="button"
              disabled={Boolean(bridgeStatus?.agyLoginBusy)}
              onClick={() => {
                void (async () => {
                  try {
                    if (emailDisplay) {
                      await onCopyEmail(emailDisplay, account, { silent: true });
                    }
                    await adapter.onTriggerAgyLogin?.(
                      emailDisplay ?? account.accountKey,
                      account.id,
                    );
                    if (bridgeStatus?.agyLoginNoBrowser) {
                      onNotify("info", "正在获取官方登录链接…");
                    } else if (emailDisplay) {
                      onNotify(
                        "info",
                        `已唤起对应 Chrome 资料，请在浏览器点选 ${emailDisplay} 确认`,
                      );
                    }
                  } catch (err) {
                    onNotify(
                      "error",
                      err instanceof Error ? err.message : "启动登录失败",
                    );
                  }
                })();
              }}
              title={
                bridgeStatus?.agyLoginNoBrowser
                  ? "使用官方 agy login --no-browser 获取登录链接并填入授权码"
                  : "聚焦对应 Chrome 个人资料并调用官方 agy login 切换登录"
              }
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--qp-border)] bg-[var(--qp-surface-2)] px-2.5 text-[11px] font-medium text-[var(--qp-accent)] hover:border-[var(--qp-accent)] disabled:opacity-50 cursor-pointer",
                btnHeight,
              )}
            >
              <LogIn className="h-3 w-3" />
              <span>{agyActionLabel}</span>
            </button>
          ) : null}
        </div>

        {agPools.length > 0 ? (
          <div className="mt-2.5 flex items-center gap-3">
            <div className="flex shrink-0 flex-col items-center gap-1">
              <DualRingGauge
                size={52}
                showWeekly={agPools.some(isWeeklyPool)}
                showShort={agPools.some(isShortWindowPool)}
                metrics={agRingMetrics}
                accountName={account.name}
                isDark={isDark}
              />
              <span className="text-[10px] tracking-tight text-[var(--qp-text-muted)]">
                外7d · 内5h
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              {agPools.map((pool) => (
                <TelemetryBar
                  key={pool.id}
                  pool={pool}
                  now={now}
                  mode={adapter.mode}
                  isDark={isDark}
                  selected={selectedPool?.id === pool.id}
                  highlight={resolvePoolHighlight(pool.id)}
                  accountLive={isAgyLive}
                  onSelect={(clicked) => onSelectPool(account.id, clicked)}
                  onQuickToggle={
                    adapter.onUpdatePool
                      ? (clicked) => void quickTogglePool(clicked)
                      : undefined
                  }
                  quickToggleBusy={updatingPoolId === pool.id}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[12px] text-[var(--qp-text-muted)]">
            {isDesktop
              ? "尚未采集到此账号的 Antigravity 用量，可点击右上角「登录 CLI」授权。"
              : "暂无 Antigravity 同步数据。"}
          </p>
        )}

        {selectedPool && selectedInAg ? (
          <TelemetryDetailBar
            account={account}
            pool={selectedPool}
            now={now}
            isDark={isDark}
            adapter={adapter}
            onClose={onCloseDetail}
            onNotify={onNotify}
          />
        ) : null}
      </section>

      {/* Section ③: Gemini Web Usage */}
      <section
        aria-label="Gemini 网页用量"
        className="rounded-xl border px-3.5 py-3"
        style={{
          backgroundColor: "var(--qp-surface)",
          borderColor: "var(--qp-border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-[var(--qp-text)]">
            Gemini 网页端
          </span>
          {renderGeminiAction()}
        </div>

        {geminiPools.length > 0 ? (
          <div className="mt-2 space-y-1">
            {geminiPools.map((pool) => (
              <TelemetryBar
                key={pool.id}
                pool={pool}
                now={now}
                mode={adapter.mode}
                isDark={isDark}
                selected={selectedPool?.id === pool.id}
                highlight={resolvePoolHighlight(pool.id)}
                accountLive={account.syncStatus === "synced"}
                onSelect={(clicked) => onSelectPool(account.id, clicked)}
                onQuickToggle={
                  adapter.onUpdatePool
                    ? (clicked) => void quickTogglePool(clicked)
                    : undefined
                }
                quickToggleBusy={updatingPoolId === pool.id}
              />
            ))}
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-[var(--qp-text-muted)]">
            {adapter.onOpenSource
              ? "打开 Gemini 用量页后，扩展将自动同步此处进度。"
              : "暂无 Gemini 同步数据，可点击「编辑」手动补充。"}
          </p>
        )}

        {selectedPool && selectedInGemini ? (
          <TelemetryDetailBar
            account={account}
            pool={selectedPool}
            now={now}
            isDark={isDark}
            adapter={adapter}
            onClose={onCloseDetail}
            onNotify={onNotify}
          />
        ) : null}
      </section>

      {/* Section ④: Benefits & Credits (expanded when data exists, compact link otherwise) */}
      {benefitPools.length > 0 || notices.length > 0 ? (
        <section
          aria-label="权益与积分"
          className="rounded-xl border px-3.5 py-3"
          style={{
            backgroundColor: "var(--qp-surface)",
            borderColor: "var(--qp-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[var(--qp-text)]">
              权益与积分
            </span>
            {adapter.onAddPool ? (
              <button
                type="button"
                onClick={onManage}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[var(--qp-accent)] hover:bg-[var(--qp-surface-2)] cursor-pointer",
                  btnHeight,
                )}
              >
                <Plus className="h-3 w-3" />
                <span>管理权益</span>
              </button>
            ) : null}
          </div>

          {notices.length > 0 ? (
            <div className="mt-2 space-y-1.5">
              {notices.map(({ source, notice }) => (
                <button
                  key={source}
                  type="button"
                  onClick={() =>
                    runSafe(() =>
                      adapter.onOpenSource?.(
                        source === "developer" ? "developer" : "studio",
                        account.id,
                      ),
                    )
                  }
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded-lg bg-[var(--qp-accent-soft)] px-2.5 py-1.5 text-left text-[12px] text-[var(--qp-text)]",
                    isWeb && "min-h-[40px] sm:min-h-[32px]",
                  )}
                >
                  <span>
                    {notice === "claimed"
                      ? "开发者赠金已应用到结算账号"
                      : notice === "claim_required"
                        ? "开发者赠金可领取"
                        : "API 页面提示需预付激活"}
                  </span>
                  <span className="shrink-0 text-[11px] font-medium text-[var(--qp-accent)]">
                    查看官方页
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {benefitPools.length > 0 ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              {benefitPools.map((pool) => (
                <div
                  key={pool.id}
                  className={cn(
                    "min-w-0 rounded-xl border px-3 py-2 transition-colors",
                    selectedPool?.id === pool.id
                      ? "border-[var(--qp-accent)]"
                      : "border-[var(--qp-border)]",
                  )}
                  style={{ backgroundColor: "var(--qp-surface-2)" }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPool(account.id, pool)}
                    title={`${pool.name} · 点击校准`}
                    className="block min-h-[40px] w-full cursor-pointer text-left"
                  >
                    <span className="block truncate text-[11px] text-[var(--qp-text-secondary)]">
                      {pool.name}
                    </span>
                    <strong className="mt-0.5 block text-[14px] font-semibold tabular-nums text-[var(--qp-text)]">
                      {!hasNumericRemaining(pool)
                        ? "—"
                        : pool.unit === "USD" || pool.unit === "CNY"
                          ? [
                              formatCurrency(pool.remainingValue, pool.unit),
                              pool.totalValue
                                ? formatCurrency(pool.totalValue, pool.unit)
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" / ")
                          : `${formatNumberCompact(pool.remainingValue)}${
                              pool.totalValue
                                ? ` / ${formatNumberCompact(pool.totalValue)}`
                                : ""
                            } ${
                              pool.unit === "Credits" ? "积分" : pool.unit ?? ""
                            }`}
                    </strong>
                    <span className="mt-0.5 block text-[11px] text-[var(--qp-text-muted)]">
                      {pool.nextResetAt
                        ? pool.resetType === "manual"
                          ? `到期 ${new Date(pool.nextResetAt).toLocaleDateString("zh-CN")}`
                          : `刷新 ${formatCompactCountdown(pool.nextResetAt, now)}`
                        : pool.lastUpdatedBy === "api"
                          ? `更新于 ${formatSyncAgo(pool.updatedAt, now)}`
                          : "未提供刷新时间"}
                    </span>
                  </button>

                  {pool.mode === "numeric" &&
                  !pool.poolKey.startsWith("colab_expiry_") &&
                  adapter.onUpdatePool ? (
                    <button
                      type="button"
                      aria-label={`${pool.name} 扣减 ${pool.quickStep ?? 1}`}
                      disabled={!pool.remainingValue || updatingPoolId === pool.id}
                      onClick={() => void quickDeductBenefit(pool)}
                      className={cn(
                        "mt-1.5 w-full cursor-pointer rounded-md border border-[var(--qp-border)] bg-[var(--qp-surface)] text-[11px] font-medium text-[var(--qp-accent)] hover:border-[var(--qp-accent)] disabled:opacity-40",
                        isWeb ? "min-h-[40px] sm:min-h-[26px]" : "h-[26px]",
                      )}
                    >
                      扣减 {pool.quickStep ?? 1}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {selectedPool && selectedInBenefits ? (
            <TelemetryDetailBar
              account={account}
              pool={selectedPool}
              now={now}
              isDark={isDark}
              adapter={adapter}
              onClose={onCloseDetail}
              onNotify={onNotify}
            />
          ) : null}
        </section>
      ) : (
        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            onClick={onManage}
            className={cn(
              "inline-flex items-center gap-1 rounded-lg px-3 text-[11px] font-medium text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface)] hover:text-[var(--qp-accent)] cursor-pointer",
              isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[28px]",
            )}
          >
            <Plus className="h-3 w-3" />
            <span>补充权益或查看官方页面</span>
          </button>
        </div>
      )}
    </div>
  );
}
