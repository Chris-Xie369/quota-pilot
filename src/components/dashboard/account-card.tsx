"use client";

import { ArrowLeft, ArrowRight, CreditCard, Laptop, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  CompactPoolRow,
  type PoolUpdatePayload,
} from "@/components/pools/compact-pool-row";
import { cn, formatBillingCountdown, formatCurrency, formatSyncAgo } from "@/lib/utils";
import type {
  AccountDto,
  AccountSyncStatus,
  PlanTier,
  QuotaPoolDto,
  QuotaStatus,
  RecommendationItem,
} from "@/types/quota";

function getPlanBadgeVariant(tier: PlanTier): "ultra" | "pro" | "plus" | "secondary" {
  switch (tier) {
    case "AI Ultra":
      return "ultra";
    case "AI Pro":
      return "pro";
    case "AI Plus":
      return "plus";
    default:
      return "secondary";
  }
}

function getSyncMeta(
  syncStatus: AccountSyncStatus,
  lastSyncedAt: string | null,
  lastSyncError: string | null,
  now: Date,
): { dotClass: string; label: string; title: string } | null {
  if (syncStatus === "synced") {
    const ago = lastSyncedAt ? formatSyncAgo(lastSyncedAt, now) : "刚刚";
    return {
      dotClass: "bg-emerald-500",
      label: `同步 ${ago}`,
      title: `自动同步正常（${ago}）`,
    };
  }
  if (syncStatus === "needs_login") {
    return {
      dotClass: "bg-amber-500",
      label: "需登录",
      title: lastSyncError || "Google 登录态已失效，请打开对应 Chrome Profile 登录",
    };
  }
  if (syncStatus === "error") {
    return {
      dotClass: "bg-rose-500",
      label: "同步异常",
      title: lastSyncError || "同步失败",
    };
  }
  return null;
}

interface AccountCardProps {
  account: AccountDto;
  now: Date;
  recommendations: RecommendationItem[];
  canMovePrev: boolean;
  canMoveNext: boolean;
  onMovePrev: (account: AccountDto) => void;
  onMoveNext: (account: AccountDto) => void;
  onEditAccount: (account: AccountDto) => void;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onSetPercentage: (pool: QuotaPoolDto, percentage: number) => void;
  onUpdatePool: (pool: QuotaPoolDto, patch: PoolUpdatePayload) => Promise<void> | void;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function AccountCard({
  account,
  now,
  recommendations,
  canMovePrev,
  canMoveNext,
  onMovePrev,
  onMoveNext,
  onEditAccount,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: AccountCardProps) {
  const corePools = account.pools.filter(
    (pool) => pool.layer === "core" && pool.enabled,
  );
  const optionalPools = account.pools.filter(
    (pool) => pool.layer === "optional" && pool.enabled,
  );

  const billingText = formatBillingCountdown(account.billingDay, now);
  const costText = formatCurrency(account.monthlyCost, account.currency);
  const syncMeta = getSyncMeta(
    account.syncStatus,
    account.lastSyncedAt,
    account.lastSyncError,
    now,
  );

  const resolveHighlight = (poolId: string): "recommended" | "expiring" | null => {
    for (const rec of recommendations) {
      if (rec.best?.poolId === poolId) {
        return rec.best.expiringSoon ? "expiring" : "recommended";
      }
    }
    return null;
  };

  const renderPool = (pool: QuotaPoolDto) => (
    <CompactPoolRow
      key={pool.id}
      pool={pool}
      now={now}
      highlightBadge={resolveHighlight(pool.id)}
      onStatusChange={onStatusChange}
      onSetPercentage={onSetPercentage}
      onUpdatePool={onUpdatePool}
      onQuickDecrement={onQuickDecrement}
      onSetRemaining={onSetRemaining}
    />
  );

  return (
    <Card className="relative flex flex-col overflow-hidden">
      <div
        className="h-1 w-full"
        style={{ backgroundColor: account.colorTag || "#3B82F6" }}
      />

      <CardHeader className="space-y-1.5 px-4 pb-2 pt-3">
        {/* Line 1: Account name + tier + reorder/edit */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: account.colorTag || "#3B82F6" }}
              aria-hidden="true"
            />
            <h2 className="truncate text-sm font-bold text-[var(--foreground)] sm:text-base">
              {account.name}
            </h2>
            <Badge variant={getPlanBadgeVariant(account.planTier)} className="shrink-0">
              {account.planTier}
            </Badge>
            {account.ecosystemTags.slice(0, 2).map((tag) => (
              <Badge
                key={tag}
                variant="outline"
                className="hidden shrink-0 px-1.5 py-0 text-[10px] sm:inline-flex"
              >
                {tag}
              </Badge>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canMovePrev}
              onClick={() => onMovePrev(account)}
              title="向前移动"
              aria-label="向前移动账号"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-30 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canMoveNext}
              onClick={() => onMoveNext(account)}
              title="向后移动"
              aria-label="向后移动账号"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-30 cursor-pointer"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onEditAccount(account)}
              title="编辑账号与扩展权益池"
              aria-label="编辑账号"
              className="flex h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)] px-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] cursor-pointer"
            >
              <Pencil className="h-3 w-3" />
              <span>编辑</span>
            </button>
          </div>
        </div>

        {/* Line 2: Profile / email / sync dot / billing & cost */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[var(--muted-foreground)]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
            {account.chromeProfile ? (
              <span className="inline-flex items-center gap-1">
                <Laptop className="h-3 w-3" />
                {account.chromeProfile}
              </span>
            ) : null}
            {account.emailHint ? (
              <span className="truncate">{account.emailHint}</span>
            ) : null}
            {syncMeta ? (
              <span
                title={syncMeta.title}
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  account.syncStatus === "synced"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : account.syncStatus === "needs_login"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-rose-600 dark:text-rose-400",
                )}
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", syncMeta.dotClass)} />
                {syncMeta.label}
              </span>
            ) : null}
          </div>

          {billingText || costText ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {billingText ? (
                <span className="inline-flex items-center gap-1 rounded bg-[var(--muted)] px-1.5 py-0.5 font-medium text-[var(--foreground)]">
                  <CreditCard className="h-3 w-3 text-[var(--muted-foreground)]" />
                  {billingText}
                </span>
              ) : null}
              {costText ? <span className="tabular-nums">{costText}/月</span> : null}
            </div>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-1.5 px-3 pb-3 pt-1">
        {corePools.length === 0 && optionalPools.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-5 text-center text-xs text-[var(--muted-foreground)]">
            暂无已启用额度池，点击右上角「编辑」可添加或开启扩展池。
          </div>
        ) : null}

        {corePools.length > 0 ? (
          <div className="space-y-1">{corePools.map(renderPool)}</div>
        ) : null}

        {optionalPools.length > 0 ? (
          <div className="mt-1 border-t border-dashed border-[var(--border)] pt-1.5">
            <div className="mb-1 px-2 text-[10px] font-medium tracking-wide text-[var(--muted-foreground)]">
              扩展权益池
            </div>
            <div className="space-y-1">{optionalPools.map(renderPool)}</div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
