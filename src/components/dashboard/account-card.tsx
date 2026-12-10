"use client";

import { ArrowLeft, ArrowRight, CreditCard, Laptop, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { NumericPoolRow } from "@/components/pools/numeric-pool-row";
import {
  StatusPoolRow,
  type PoolUpdatePayload,
} from "@/components/pools/status-pool-row";
import { formatBillingCountdown, formatCurrency } from "@/lib/utils";
import type { AccountDto, PlanTier, QuotaPoolDto, QuotaStatus } from "@/types/quota";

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

interface AccountCardProps {
  account: AccountDto;
  now: Date;
  canMovePrev: boolean;
  canMoveNext: boolean;
  onMovePrev: (account: AccountDto) => void;
  onMoveNext: (account: AccountDto) => void;
  onEditAccount: (account: AccountDto) => void;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onUpdatePool: (pool: QuotaPoolDto, patch: PoolUpdatePayload) => Promise<void> | void;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function AccountCard({
  account,
  now,
  canMovePrev,
  canMoveNext,
  onMovePrev,
  onMoveNext,
  onEditAccount,
  onStatusChange,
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

  const renderPool = (pool: QuotaPoolDto) =>
    pool.mode === "status" ? (
      <StatusPoolRow
        key={pool.id}
        pool={pool}
        now={now}
        onStatusChange={onStatusChange}
        onUpdatePool={onUpdatePool}
      />
    ) : (
      <NumericPoolRow
        key={pool.id}
        pool={pool}
        now={now}
        onQuickDecrement={onQuickDecrement}
        onSetRemaining={onSetRemaining}
      />
    );

  return (
    <Card className="relative flex flex-col overflow-hidden">
      <div
        className="h-1.5 w-full"
        style={{ backgroundColor: account.colorTag || "#3B82F6" }}
      />

      <CardHeader className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: account.colorTag || "#3B82F6" }}
                aria-hidden="true"
              />
              <h2 className="truncate text-base font-bold text-[var(--foreground)]">
                {account.name}
              </h2>
              <Badge variant={getPlanBadgeVariant(account.planTier)}>
                {account.planTier}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted-foreground)]">
              {account.chromeProfile ? (
                <span className="inline-flex items-center gap-1">
                  <Laptop className="h-3.5 w-3.5" />
                  {account.chromeProfile}
                </span>
              ) : null}
              {account.emailHint ? <span>{account.emailHint}</span> : null}
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canMovePrev}
                onClick={() => onMovePrev(account)}
                title="向前移动"
                aria-label="向前移动账号"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canMoveNext}
                onClick={() => onMoveNext(account)}
                title="向后移动"
                aria-label="向后移动账号"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEditAccount(account)}
                title="编辑账号与扩展权益池"
                aria-label="编辑账号"
                className="flex h-8 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)] px-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>编辑</span>
              </button>
            </div>

            {billingText || costText ? (
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                {billingText ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--muted)] px-1.5 py-0.5 font-medium text-[var(--foreground)]">
                    <CreditCard className="h-3 w-3 text-[var(--muted-foreground)]" />
                    {billingText}
                  </span>
                ) : null}
                {costText ? <span>{costText}/月</span> : null}
              </div>
            ) : null}
          </div>
        </div>

        {account.ecosystemTags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {account.ecosystemTags.map((tag) => (
              <Badge key={tag} variant="outline" className="text-[11px]">
                {tag}
              </Badge>
            ))}
          </div>
        ) : null}
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-2.5">
        {corePools.length === 0 && optionalPools.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">
            暂无已启用额度池，点击右上角「编辑」可添加或开启扩展池。
          </div>
        ) : null}

        {corePools.length > 0 ? (
          <div className="space-y-2">{corePools.map(renderPool)}</div>
        ) : null}

        {optionalPools.length > 0 ? (
          <div className="mt-1 border-t border-dashed border-[var(--border)] pt-2.5">
            <div className="mb-2 text-[11px] font-medium tracking-wide text-[var(--muted-foreground)]">
              扩展权益池
            </div>
            <div className="space-y-2">{optionalPools.map(renderPool)}</div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
