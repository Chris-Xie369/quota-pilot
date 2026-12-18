"use client";

import * as React from "react";
import {
  Copy,
  CreditCard,
  LogIn,
  RefreshCw,
} from "lucide-react";
import {
  computeAccountRingMetrics,
  isWeeklyPool,
  isShortWindowPool,
  resolveAccountCloudPool,
  resolveAccountCreditsPool,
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
  isAccountAgyLive,
  type DesktopBridgeStatus,
  type HudFilterMode,
  type HudHostAdapter,
} from "./types";

interface HudAccountRowProps {
  account: AccountDto;
  marked: boolean;
  now: Date;
  filter: HudFilterMode;
  isDark: boolean;
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  recommendations: RecommendationItem[];
  selectedPoolId: string | null;
  orderedAccountIds: string[];
  accountIndex: number;
  onSelectPool: (accountId: string, pool: QuotaPoolDto) => void;
  onManage: () => void;
  onCloseDetail: () => void;
  onCopyEmail: (email: string, account: AccountDto) => void;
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

function formatCompactCredits(pool: QuotaPoolDto | null): string | null {
  if (!pool || pool.remainingValue === null || pool.remainingValue === undefined) {
    return null;
  }
  const val = pool.remainingValue;
  if (val >= 1000) {
    return `${Number((val / 1000).toFixed(1))}k Cr`;
  }
  return `${formatNumberCompact(val)} Cr`;
}

function formatCompactCloud(pool: QuotaPoolDto | null): string | null {
  if (!pool || pool.remainingValue === null || pool.remainingValue === undefined) {
    return null;
  }
  return `${pool.poolKey === "api_credit" ? "API" : "Cloud"} ${formatCurrency(pool.remainingValue, pool.unit)}`;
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
 * Single account telemetry row:
 * - Left: 48x48 DualRingGauge
 * - Middle: Identity strip + filtered slim TelemetryBars (or 3-card grid on `benefits` tab)
 * - Right: 96px stacked AI Credits / Cloud / Billing column
 * - Inline expandable TelemetryDetailBar when a bar/benefit pool is selected
 */
export function HudAccountRow({
  account,
  marked,
  now,
  filter,
  isDark,
  adapter,
  bridgeStatus,
  recommendations,
  selectedPoolId,
  orderedAccountIds,
  accountIndex,
  onSelectPool,
  onManage,
  onCloseDetail,
  onCopyEmail,
  onNotify,
}: HudAccountRowProps) {
  const isWeb = adapter.mode === "web";
  const visibleBars = React.useMemo(
    () => filterAccountPoolsForHudTab(account.pools, filter),
    [account.pools, filter],
  );
  const benefits = filterAccountPoolsForHudTab(account.pools,"benefits");
  const agCurrent = bridgeStatus?.agyVerifiedId === account.id;
  const agPools = account.pools.filter(p => p.category === "antigravity");
  const agTime = Date.parse(bridgeStatus?.agyCheckedAt?.[account.id] ?? "") ||
    agPools.filter(p => p.lastUpdatedBy === "api").reduce((t, p) => Math.max(t, Date.parse(p.updatedAt) || 0), 0);
  const agAge = agTime ? formatSyncAgo(new Date(agTime).toISOString(), now) : null;
  const agSource = agCurrent ? "本机 CLI" : agAge ? "历史" : "尚未核对本机 CLI";
  const agNote = agSource + (agAge ? " · " + agAge : "") +
    (agPools.some(p => p.lastUpdatedBy === "auto_reset") ? " · 含自动复位" : "");
  const ringMetrics = React.useMemo(
    () => computeAccountRingMetrics({ ...account, pools: visibleBars }, now),
    [account, visibleBars, now],
  );
  const creditsPool = React.useMemo(
    () => resolveAccountCreditsPool(account.pools.filter(p =>
      filter === "gemini" ? p.poolKey !== "ag_ai_credits" : filter === "agy" ? p.poolKey === "ag_ai_credits" : true)),
    [account.pools, filter],
  );
  const cloudPool = React.useMemo(
    () => resolveAccountCloudPool(account.pools),
    [account.pools],
  );
  const billing = React.useMemo(
    () => formatBillingSummary(account, now),
    [account, now],
  );

  const selectedPool = React.useMemo(
    () => account.pools.find((p) => p.id === selectedPoolId) ?? null,
    [account.pools, selectedPoolId],
  );

  const isAgyLive = agCurrent || (isWeb && isAccountAgyLive(account, bridgeStatus));

  const runSafe = (fn?: () => Promise<void> | void) => {
    if (!fn) return;
    void Promise.resolve(fn()).catch((err) =>
      onNotify("error", err instanceof Error ? err.message : "操作失败"),
    );
  };

  const [updating, setUpdating] = React.useState(false);
  const quickUpdate = async (pool: QuotaPoolDto, patch: Parameters<NonNullable<HudHostAdapter["onUpdatePool"]>>[1]) => {
    if (updating || !adapter.onUpdatePool) return;
    setUpdating(true);
    try { await adapter.onUpdatePool(pool, patch); }
    finally { setUpdating(false); }
  };

  const isRefreshingThis =
    Boolean(bridgeStatus?.collectorBusy) &&
    bridgeStatus?.refreshingAccountId === account.id;

  const latest = visibleBars.reduce((time, p) =>
    p.lastUpdatedBy === "api" ? Math.max(time, Date.parse(p.updatedAt) || 0) : time, 0);
  const syncAgo = formatSyncAgo(filter === "agy" || filter === "gemini"
    ? latest ? new Date(latest).toISOString() : null : account.lastSyncedAt, now);
  const creditsText = formatCompactCredits(creditsPool);
  const cloudText = formatCompactCloud(cloudPool);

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
        ? "border-violet-500/40 bg-violet-500/15 text-violet-300"
        : "border-violet-500/35 bg-violet-500/10 text-violet-700"
      : account.planTier === "AI Pro"
        ? isDark
          ? "border-cyan-500/35 bg-cyan-500/12 text-cyan-300"
          : "border-cyan-600/30 bg-cyan-500/10 text-cyan-700"
        : account.planTier === "AI Plus"
          ? isDark
            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
            : "border-emerald-600/30 bg-emerald-500/10 text-emerald-700"
          : "border-[var(--qp-border)] bg-[var(--qp-surface-2)] text-[var(--qp-text-muted)]";

  const fromChrome = account.chromeProfile === "Chrome 扩展";
  const openUsage = () => runSafe(() => adapter.onOpenSource?.("gemini", account.id));
  const renderSyncBadge = () => {
    if (filter === "agy" || (agCurrent && !bridgeStatus?.verifiedGoogleIds?.includes(account.id))) {
      return <span className="shrink-0 text-[11px] text-[var(--qp-text-muted)]">
        {agNote}
      </span>;
    }
    if (adapter.onOpenSource && (fromChrome || account.syncStatus === "needs_login" ||
        !bridgeStatus?.localProfileIds?.includes(account.id))) {
      return <button type="button" className="inline-flex h-6 shrink-0 cursor-pointer items-center text-[11px] font-medium text-[var(--qp-accent)]"
        title="在日常 Chrome 中打开 Gemini 用量页" onClick={openUsage}>
        {fromChrome && syncAgo ? "Chrome · " + syncAgo : account.syncStatus === "needs_login" ? "打开登录" : "查看用量"}
      </button>;
    }
    if (account.syncStatus === "needs_login") {
      if (adapter.onReloginAccount) {
        return (
          <button
            type="button"
            disabled={Boolean(bridgeStatus?.collectorBusy)}
            onClick={() => runSafe(() => adapter.onReloginAccount?.(account))}
            title={account.lastSyncError || "登录态已过期，点击弹 Chrome 重新登录"}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50",
              isWeb ? "min-h-[40px] sm:min-h-[22px]" : "h-[22px]",
              isDark
                ? "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : "border-amber-500/50 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25",
            )}
          >
            <LogIn className="h-3 w-3" />
            <span>Google 需重登</span>
          </button>
        );
      }
      return (
        <span
          title={account.lastSyncError || "需要在桌面端重新登录 Google"}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-[1px] text-[11px] font-semibold",
            isDark
              ? "border-amber-500/45 bg-amber-500/15 text-amber-200"
              : "border-amber-500/50 bg-amber-500/15 text-amber-800",
          )}
        >
          <LogIn className="h-3 w-3" />
          <span>Google 需重登</span>
        </span>
      );
    }

    if (adapter.onReloginAccount && bridgeStatus?.localProfileIds &&
        !bridgeStatus.localProfileIds.includes(account.id)) {
      return <button type="button" onClick={onManage} title="查看账号、订阅与连接选项"
        className="inline-flex h-6 shrink-0 cursor-pointer items-center text-[11px] font-medium text-[var(--qp-accent)]">
        {syncAgo ? "快照 " + syncAgo : "未连接"}
      </button>;
    }

    const label = account.syncStatus === "error" ? "刷新失败" : account.syncStatus === "manual" ? "手动记录" : syncAgo
      ? account.syncStatus === "stale"
        ? `快照 ${syncAgo}`
        : syncAgo
      : "未同步";

    if (adapter.onRefreshAccount && bridgeStatus?.collectorAvailable !== false) {
      return (
        <button
          type="button"
          disabled={Boolean(bridgeStatus?.collectorBusy)}
          onClick={() => runSafe(() => adapter.onRefreshAccount?.(account))}
          title={account.lastSyncError ?? "刷新此账号的额度"}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 text-[11px] text-[var(--qp-text-muted)] transition-colors hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
            isWeb ? "min-h-[40px] sm:min-h-[22px]" : "h-[20px]",
          )}
        >
          <span>{label}</span>
          <RefreshCw
            className={cn(
              "h-2.5 w-2.5",
              isRefreshingThis && "animate-spin text-[var(--qp-accent)]",
            )}
          />
        </button>
      );
    }

    return (
      <span className="shrink-0 text-[11px] text-[var(--qp-text-muted)]">
        {label}
      </span>
    );
  };

  const renderIdentityLine = () => (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: account.colorTag || "#06B6D4" }}
          aria-hidden="true"
        />
        <button type="button" onClick={onManage}
          aria-label={`管理 ${account.emailHint || account.name}`}
          title={`${account.emailHint || account.name} · 编辑账号与订阅`}
          className={cn("min-w-0 cursor-pointer truncate text-[13px] font-semibold hover:text-[var(--qp-accent)]", isWeb ? "min-h-10" : "h-6")}>
          {account.name === account.emailHint?.split("@")[0] ? account.emailHint : account.name}
        </button>
        {account.emailHint ? (
          <button
            type="button"
            onClick={() => onCopyEmail(account.emailHint!, account)}
            aria-label={`复制 ${account.emailHint}`}
            title={`点击复制 ${account.emailHint}`}
            className={cn(
              "group/email inline-flex shrink-0 items-center rounded px-1 text-[11px] text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer",
              isWeb ? "min-h-[40px] sm:min-h-[22px]" : "h-[20px]",
            )}
          >
            <Copy className="h-3 w-3" />
          </button>
        ) : null}
        <span
          className={cn(
            "shrink-0 rounded border px-1.5 py-[1px] text-[10px] font-semibold",
            tierBadgeClass,
          )}
        >
          {shortTierLabel(account.planTier)}
        </span>
      </div>

      {renderSyncBadge()}
    </div>
  );

  return (
    <article
      className="rounded-xl border px-2.5 py-2 transition-colors"
      style={{
        backgroundColor: "var(--qp-surface)",
        borderColor: marked ? "var(--qp-accent)" : "var(--qp-border)",
      }}
    >
      {filter !== "benefits" && (
        <div className="flex items-center gap-2.5">
          {/* Left 48x48 DualRingGauge */}
          <div className={isWeb ? "hidden min-[420px]:block" : undefined}>
          <DualRingGauge
            showWeekly={visibleBars.some(isWeeklyPool)}
            showShort={visibleBars.some(isShortWindowPool)}
            metrics={ringMetrics}
            accountName={account.name}
            isDark={isDark}
          />

          </div>
          {/* Center: Identity + Filtered Telemetry Bars */}
          <div className="min-w-0 flex-1 space-y-1">
            {renderIdentityLine()}

            {visibleBars.length > 0 ? (
              <div className="space-y-0.5">
                {visibleBars.map((pool) => (
                  <div key={pool.id} className="flex items-center gap-1">
                  <TelemetryBar
                    pool={pool}
                    now={now}
                    mode={adapter.mode}
                    isDark={isDark}
                    selected={selectedPoolId === pool.id}
                    highlight={resolvePoolHighlight(pool.id)}
                    accountLive={
                      pool.category === "antigravity"
                        ? isAgyLive
                        : account.syncStatus === "synced"
                    }
                    onSelect={(clicked) => onSelectPool(account.id, clicked)}
                  />
                  {adapter.onUpdatePool && pool.mode === "status" && (
                    <button type="button" disabled={updating}
                      title={pool.status === "limited" ? "标记为满额" : "标记为已用尽"}
                      aria-label={pool.name + (pool.status === "limited" ? " 恢复满额" : " 标记用尽")}
                      onClick={() => runSafe(() => quickUpdate(pool, { status: pool.status === "limited" ? "full" : "limited" }))}
                      className={cn("shrink-0 cursor-pointer rounded bg-[var(--qp-surface-2)] px-1 text-[11px] text-[var(--qp-text-secondary)] hover:text-[var(--qp-accent)]", isWeb ? "min-h-10" : "h-[22px]")}>
                      {pool.status === "limited" ? "恢复" : "用尽"}
                    </button>
                  )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-1.5 py-1 text-[12px] text-[var(--qp-text-muted)]">
                {filter === "gemini"
                  ? "暂无 Gemini 同步数据"
                  : filter === "agy"
                    ? "切换 Antigravity CLI 账号后刷新即可获取"
                    : "暂无核心额度数据"}
                {adapter.onOpenSource && filter !== "agy" && <button type="button"
                  className="ml-1 cursor-pointer text-[var(--qp-accent)]" onClick={onManage}>
                  {bridgeStatus?.chromeConnected ? "查看来源" : "连接 Chrome"}
                </button>}
              </div>
            )}
          </div>

          {filter !== "all" && (
          <div
            className={cn(
              "w-[92px] shrink-0 flex-col items-end justify-center gap-1 border-l pl-2 text-right tabular-nums",
              isWeb ? "hidden sm:flex sm:w-[96px]" : "flex",
            )}
            style={{ borderColor: "var(--qp-border)" }}
          >
            <button
              type="button"
              disabled={!creditsPool}
              onClick={() => creditsPool && onSelectPool(account.id, creditsPool)}
              title={creditsPool ? `${creditsPool.name} · 点击校准` : "暂无 AI Credits"}
              className={cn(
                "max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors",
                isWeb && "min-h-[40px] sm:min-h-[22px]",
                creditsText
                  ? isDark
                    ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                    : "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 cursor-pointer"
                  : "text-[var(--qp-text-muted)] cursor-default",
              )}
            >
              {creditsText ?? "— Cr"}
            </button>

            <button
              type="button"
              disabled={!cloudPool}
              onClick={() => cloudPool && onSelectPool(account.id, cloudPool)}
              title={cloudPool ? `${cloudPool.name} · 点击校准` : "暂无 Cloud 赠金"}
              className={cn(
                "max-w-full truncate text-[11px] font-medium",
                isWeb && "min-h-[40px] sm:min-h-[22px]",
                cloudText
                  ? "text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] cursor-pointer"
                  : "text-[var(--qp-text-muted)] cursor-default",
              )}
            >
              {cloudText ?? "Cloud —"}
            </button>

            <span
              className={cn(
                "max-w-full truncate text-[11px]",
                billing?.urgent
                  ? isDark
                    ? "font-semibold text-amber-300"
                    : "font-semibold text-amber-700"
                  : "text-[var(--qp-text-muted)]",
              )}
            >
              {billing?.text ?? "—"}
            </span>
          </div>)}
        </div>
      )}

      {(filter === "all" || filter === "benefits") && (
        <div className={filter==="all"?"mt-1.5 space-y-1.5":"space-y-2"}>
          {filter === "benefits" ? renderIdentityLine() : (
            <div className="flex items-center justify-between border-t border-[var(--qp-border)] pt-1 text-[11px] text-[var(--qp-text-secondary)]">
              <span>Antigravity · {agNote}</span>
              <span>{account.chromeProfile==="Chrome 扩展"?"Chrome 扩展":bridgeStatus?.localProfileIds?.includes(account.id)?"独立登录":""}</span>
            </div>
          )}

          <button type="button" onClick={onManage}
            className={cn("flex w-full flex-wrap items-center gap-2 rounded-lg border border-[var(--qp-border)] bg-[var(--qp-surface-2)] px-2 py-1.5 text-left text-xs cursor-pointer hover:border-[var(--qp-accent)]", isWeb && "min-h-10")}>
            <CreditCard size={14} className="text-amber-500" />
            <span>{account.expiryDate ? "到期 " + account.expiryDate : account.renewalDate ? "续费 " + account.renewalDate : account.billingDay ? "每月 " + account.billingDay + " 日" : "未获取续费日"}</span>
            <strong className={cn(billing?.urgent && (isDark ? "text-amber-300" : "text-amber-700"))}>{billing?.text}</strong>
            {account.billingProvider && !billing?.text.includes(account.billingProvider) && <span>{account.billingProvider}</span>}
            <span className="ml-auto text-[var(--qp-accent)]">详情</span>
          </button>
          {(["developer","ai_studio"] as const).map(source => {
            const notice=bridgeStatus?.chromeNotices?.[account.id + ":" + source];
            if (!notice) return null;
            return <button key={source} type="button" onClick={() => runSafe(() => adapter.onOpenSource?.(source === "developer" ? "developer" : "studio", account.id))}
              className="block w-full cursor-pointer rounded-md bg-[var(--qp-accent-soft)] p-2 text-left text-xs">
              {notice === "claimed" ? "开发者赠金已应用到结算账号" : notice === "claim_required" ? "开发者赠金可领取" : "API 页面提示需预付激活"} · 查看官方页面
            </button>;
          })}
          {benefits.length===0 && <p className="text-[11px] text-[var(--qp-text-muted)]">尚未从官方页面读到可用余额</p>}
          <div className={cn("grid gap-1", isWeb ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-3")}>
            {benefits.map(pool => (
              <div key={pool.id} className={cn("min-w-0 rounded-lg border bg-[var(--qp-surface-2)] px-2 py-1.5",
                selectedPoolId === pool.id ? "border-[var(--qp-accent)]" : "border-[var(--qp-border)]")}>
                <button type="button" onClick={() => onSelectPool(account.id, pool)}
                  title={pool.name + " · 点击校准"} className="block min-h-10 w-full cursor-pointer text-left">
                  <span className="block truncate text-[11px] text-[var(--qp-text-secondary)]">{pool.name}</span>
                  <strong className="block text-[13px] tabular-nums">
                    {!hasNumericRemaining(pool) ? "—" : pool.unit === "USD" || pool.unit === "CNY"
                      ? [formatCurrency(pool.remainingValue, pool.unit), pool.totalValue ? formatCurrency(pool.totalValue, pool.unit) : null].filter(Boolean).join(" / ")
                      : `${formatNumberCompact(pool.remainingValue)}${pool.totalValue ? " / " + formatNumberCompact(pool.totalValue) : ""} ${pool.unit === "Credits" ? "积分" : pool.unit ?? ""}`}
                  </strong>
                  <span className="block text-[11px] text-[var(--qp-text-muted)]">
                    {pool.nextResetAt ? pool.resetType === "manual"
                      ? "到期 " + new Date(pool.nextResetAt).toLocaleDateString("zh-CN")
                      : "刷新 " + formatCompactCountdown(pool.nextResetAt, now)
                      : pool.lastUpdatedBy === "api" ? "更新于 " + formatSyncAgo(pool.updatedAt, now) : "未提供刷新时间"}
                  </span>
                </button>
                {filter === "benefits" && pool.mode === "numeric" && !pool.poolKey.startsWith("colab_expiry_") && adapter.onUpdatePool && (
                  <button type="button" aria-label={`${pool.name} 扣减 ${pool.quickStep ?? 1}`} disabled={!pool.remainingValue || updating} onClick={() => runSafe(() => quickUpdate(pool, { delta: -(pool.quickStep ?? 1) }))}
                    className={cn("mt-1 w-full cursor-pointer rounded bg-[var(--qp-surface)] text-[11px] text-[var(--qp-accent)] disabled:opacity-40", isWeb ? "min-h-10" : "h-6")}>
                    扣减 {pool.quickStep ?? 1}
                  </button>
                )}
              </div>
            ))}
            {filter === "benefits" && adapter.onAddPool && <button type="button" className="min-h-12 cursor-pointer rounded-lg border border-dashed border-[var(--qp-border-strong)] text-xs text-[var(--qp-accent)]" onClick={onManage}>{adapter.onOpenSource ? "查看官方权益" : "管理权益"}</button>}
          </div>
        </div>
      )}

      {/* Mobile compact summary strip for Benefits on narrow < sm web viewports */}
      {isWeb && filter !== "benefits" && filter !== "all" && (creditsText || cloudText || billing) ? (
        <div
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 text-[11px] tabular-nums sm:hidden"
          style={{ borderColor: "var(--qp-border)" }}
        >
          <span
            className={cn(
              "font-semibold",
              creditsText
                ? isDark
                  ? "text-emerald-300"
                  : "text-emerald-700"
                : "text-[var(--qp-text-muted)]",
            )}
          >
            {creditsText ?? "— Cr"}
          </span>
          <span className="text-[var(--qp-text-secondary)]">
            {cloudText ?? "Cloud —"}
          </span>
          <span
            className={cn(
              billing?.urgent
                ? isDark
                  ? "font-semibold text-amber-300"
                  : "font-semibold text-amber-700"
                : "text-[var(--qp-text-muted)]",
            )}
          >
            {billing?.text ?? "—"}
          </span>
        </div>
      ) : null}

      {/* Inline Telemetry Detail Bar */}
      {selectedPool ? (
        <TelemetryDetailBar
          account={account}
          pool={selectedPool}
          now={now}
          isDark={isDark}
          adapter={adapter}
          orderedAccountIds={orderedAccountIds}
          accountIndex={accountIndex}
          onClose={onCloseDetail}
          onNotify={onNotify}
        />
      ) : null}
    </article>
  );
}
