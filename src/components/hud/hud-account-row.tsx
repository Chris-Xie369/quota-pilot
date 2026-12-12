"use client";

import * as React from "react";
import {
  Cloud,
  Copy,
  CreditCard,
  LogIn,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  computeAccountRingMetrics,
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
      return "Free";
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
  return `Cloud $${formatNumberCompact(pool.remainingValue)}`;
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
  onCloseDetail,
  onCopyEmail,
  onNotify,
}: HudAccountRowProps) {
  const isWeb = adapter.mode === "web";
  const ringMetrics = React.useMemo(
    () => computeAccountRingMetrics(account, now),
    [account, now],
  );
  const visibleBars = React.useMemo(
    () => filterAccountPoolsForHudTab(account.pools, filter),
    [account.pools, filter],
  );
  const creditsPool = React.useMemo(
    () => resolveAccountCreditsPool(account.pools),
    [account.pools],
  );
  const cloudPool = React.useMemo(
    () => resolveAccountCloudPool(account.pools),
    [account.pools],
  );
  const colabPool = React.useMemo(
    () =>
      account.pools.find((p) => p.enabled && p.category === "colab") ?? null,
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

  const isAgyLive = isAccountAgyLive(account, bridgeStatus);

  const runSafe = (fn?: () => Promise<void> | void) => {
    if (!fn) return;
    void Promise.resolve(fn()).catch((err) =>
      onNotify("error", err instanceof Error ? err.message : "操作失败"),
    );
  };

  const isRefreshingThis =
    Boolean(bridgeStatus?.collectorBusy) &&
    bridgeStatus?.refreshingAccountId === account.id;

  const syncAgo = formatSyncAgo(account.lastSyncedAt, now);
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

  const renderSyncBadge = () => {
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
            <span>需重登</span>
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
          <span>需重登</span>
        </span>
      );
    }

    if (isAgyLive && (filter === "agy" || filter === "all")) {
      return (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-[11px] font-medium",
            isDark ? "text-emerald-300" : "text-emerald-700",
          )}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span>实时</span>
        </span>
      );
    }

    const label = syncAgo
      ? account.syncStatus === "stale" || (filter === "agy" && !isAgyLive)
        ? `快照 ${syncAgo}`
        : syncAgo
      : "未同步";

    if (adapter.onRefreshAccount && bridgeStatus?.collectorAvailable !== false) {
      return (
        <button
          type="button"
          disabled={Boolean(bridgeStatus?.collectorBusy)}
          onClick={() => runSafe(() => adapter.onRefreshAccount?.(account))}
          title="静默刷新此账号真实额度"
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
        <span className="truncate text-[13px] font-semibold text-[var(--qp-text)]">
          {account.name}
        </span>
        {account.emailHint ? (
          <button
            type="button"
            onClick={() => onCopyEmail(account.emailHint!, account)}
            title={`点击复制 ${account.emailHint}`}
            className={cn(
              "group/email inline-flex max-w-[138px] items-center gap-1 rounded px-1 text-[11px] text-[var(--qp-text-muted)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer",
              isWeb ? "min-h-[40px] sm:min-h-[22px]" : "h-[20px]",
            )}
          >
            <span className="truncate">{account.emailHint}</span>
            <Copy className="h-2.5 w-2.5 shrink-0 opacity-0 transition-opacity group-hover/email:opacity-80" />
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
        borderColor: "var(--qp-border)",
      }}
    >
      {filter === "benefits" ? (
        <div className="space-y-2">
          {renderIdentityLine()}

          <div
            className={cn(
              "grid gap-1.5",
              isWeb ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-3",
            )}
          >
            {/* Card 1: AI Credits */}
            <button
              type="button"
              disabled={!creditsPool}
              onClick={() => creditsPool && onSelectPool(account.id, creditsPool)}
              className={cn(
                "flex flex-col justify-between rounded-lg border px-2.5 py-2 text-left transition-colors",
                isWeb ? "min-h-[56px]" : "min-h-[52px]",
                creditsPool
                  ? "cursor-pointer hover:border-[var(--qp-accent)]"
                  : "cursor-default opacity-75",
              )}
              style={{
                backgroundColor: "var(--qp-surface-2)",
                borderColor:
                  selectedPoolId === creditsPool?.id && creditsPool
                    ? "var(--qp-accent)"
                    : "var(--qp-border)",
              }}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--qp-text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-emerald-400" />
                  <span>AI Credits</span>
                </span>
                {creditsPool?.nextResetAt ? (
                  <span className="tabular-nums">
                    ↻{formatCompactCountdown(creditsPool.nextResetAt, now)}
                  </span>
                ) : null}
              </div>
              <div
                className={cn(
                  "mt-1 text-[13px] font-semibold tabular-nums",
                  hasNumericRemaining(creditsPool)
                    ? isDark
                      ? "text-emerald-300"
                      : "text-emerald-700"
                    : "text-[var(--qp-text-muted)]",
                )}
              >
                {hasNumericRemaining(creditsPool)
                  ? `${formatNumberCompact(creditsPool.remainingValue)} Cr`
                  : "—"}
              </div>
            </button>

            {/* Card 2: Cloud & Colab */}
            <button
              type="button"
              disabled={!cloudPool && !colabPool}
              onClick={() => {
                const target = cloudPool ?? colabPool;
                if (target) onSelectPool(account.id, target);
              }}
              className={cn(
                "flex flex-col justify-between rounded-lg border px-2.5 py-2 text-left transition-colors",
                isWeb ? "min-h-[56px]" : "min-h-[52px]",
                cloudPool || colabPool
                  ? "cursor-pointer hover:border-[var(--qp-accent)]"
                  : "cursor-default opacity-75",
              )}
              style={{
                backgroundColor: "var(--qp-surface-2)",
                borderColor:
                  selectedPoolId &&
                  (selectedPoolId === cloudPool?.id ||
                    selectedPoolId === colabPool?.id)
                    ? "var(--qp-accent)"
                    : "var(--qp-border)",
              }}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--qp-text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <Cloud className="h-3 w-3 text-cyan-400" />
                  <span>Cloud 赠金</span>
                </span>
                {cloudPool?.nextResetAt ? (
                  <span className="tabular-nums">
                    ↻{formatCompactCountdown(cloudPool.nextResetAt, now)}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 text-[13px] font-semibold tabular-nums text-[var(--qp-text)]">
                {hasNumericRemaining(cloudPool)
                  ? `$${formatNumberCompact(cloudPool.remainingValue)}`
                  : "—"}
                {hasNumericRemaining(colabPool) ? (
                  <span className="ml-1.5 text-[11px] font-normal text-[var(--qp-text-muted)]">
                    · {formatNumberCompact(colabPool.remainingValue)} CU
                  </span>
                ) : null}
              </div>
            </button>

            {/* Card 3: Subscription & Billing */}
            <div
              className={cn(
                "flex flex-col justify-between rounded-lg border px-2.5 py-2",
                isWeb ? "min-h-[56px]" : "min-h-[52px]",
                billing?.urgent && "border-amber-500/45",
              )}
              style={{
                backgroundColor: "var(--qp-surface-2)",
                borderColor: billing?.urgent ? undefined : "var(--qp-border)",
              }}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--qp-text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <CreditCard className="h-3 w-3 text-amber-400" />
                  <span>订阅账单</span>
                </span>
                {account.billingDay ? (
                  <span className="tabular-nums">{account.billingDay}号</span>
                ) : null}
              </div>
              <div
                className={cn(
                  "mt-1 truncate text-[12px] font-semibold tabular-nums",
                  billing?.urgent
                    ? isDark
                      ? "text-amber-300"
                      : "text-amber-700"
                    : "text-[var(--qp-text)]",
                )}
              >
                {billing?.text ??
                  formatCurrency(account.monthlyCost, account.currency) ??
                  shortTierLabel(account.planTier)}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2.5">
          {/* Left 48x48 DualRingGauge */}
          <DualRingGauge
            metrics={ringMetrics}
            accountName={account.name}
            isDark={isDark}
          />

          {/* Center: Identity + Filtered Telemetry Bars */}
          <div className="min-w-0 flex-1 space-y-1">
            {renderIdentityLine()}

            {visibleBars.length > 0 ? (
              <div className="space-y-0.5">
                {visibleBars.map((pool) => (
                  <TelemetryBar
                    key={pool.id}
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
                ))}
              </div>
            ) : (
              <div className="px-1.5 py-1 text-[12px] text-[var(--qp-text-muted)]">
                {filter === "gemini"
                  ? "暂无 Gemini 同步数据"
                  : filter === "agy"
                    ? "暂无 Antigravity 同步数据"
                    : "暂无核心额度数据"}
              </div>
            )}
          </div>

          {/* Right 96px stacked Benefits & Billing column */}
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
          </div>
        </div>
      )}

      {/* Mobile compact summary strip for Benefits on narrow < sm web viewports */}
      {isWeb && filter !== "benefits" && (creditsText || cloudText || billing) ? (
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
