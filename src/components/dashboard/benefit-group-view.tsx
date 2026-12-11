"use client";

import { CreditCard } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  CompactPoolRow,
  type PoolUpdatePayload,
} from "@/components/pools/compact-pool-row";
import {
  formatBillingCountdown,
  formatCurrency,
  formatSyncAgo,
} from "@/lib/utils";
import type {
  AccountDto,
  QuotaPoolDto,
  QuotaStatus,
  RecommendationItem,
} from "@/types/quota";

const GROUP_PRIORITY = [
  "ag_gemini",
  "ag_claude",
  "gemini_web",
  "flow_credits",
  "cloud_credit",
];

interface BenefitGroupViewProps {
  accounts: AccountDto[];
  recommendations: RecommendationItem[];
  now: Date;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onSetPercentage: (pool: QuotaPoolDto, percentage: number) => void;
  onUpdatePool: (
    pool: QuotaPoolDto,
    patch: PoolUpdatePayload,
  ) => Promise<void> | void;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function BenefitGroupView({
  accounts,
  recommendations,
  now,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: BenefitGroupViewProps) {
  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center text-sm text-[var(--muted-foreground)]">
        暂无账号，请点击右上角「添加账号」或接入自动同步。
      </div>
    );
  }

  const recMap = new Map(recommendations.map((r) => [r.sceneKey, r]));

  const groupMap = new Map<
    string,
    {
      poolKey: string;
      name: string;
      category: string;
      entries: Array<{ account: AccountDto; pool: QuotaPoolDto }>;
    }
  >();

  for (const account of accounts) {
    for (const pool of account.pools) {
      if (!pool.enabled) continue;
      const existing = groupMap.get(pool.poolKey);
      if (existing) {
        existing.entries.push({ account, pool });
      } else {
        groupMap.set(pool.poolKey, {
          poolKey: pool.poolKey,
          name: pool.name,
          category: pool.category,
          entries: [{ account, pool }],
        });
      }
    }
  }

  const orderedGroups = Array.from(groupMap.values()).sort((a, b) => {
    const idxA = GROUP_PRIORITY.indexOf(a.poolKey);
    const idxB = GROUP_PRIORITY.indexOf(b.poolKey);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.entries[0]!.pool.sortOrder - b.entries[0]!.pool.sortOrder;
  });

  const monthlyTotals = accounts.reduce<Record<string, number>>((acc, item) => {
    if (item.monthlyCost && item.monthlyCost > 0) {
      const curr = item.currency === "CNY" ? "CNY" : "USD";
      acc[curr] = (acc[curr] ?? 0) + item.monthlyCost;
    }
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {orderedGroups.map((group) => {
          const rec = recMap.get(group.poolKey);

          return (
            <Card key={group.poolKey} className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2 pt-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-[var(--foreground)]">
                    {group.name}
                  </h2>
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    ({group.entries.length} 个账号)
                  </span>
                </div>
                {rec && !rec.best && rec.fastestRecovery ? (
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    全限流 · 最快 {rec.fastestRecovery.accountName}
                  </span>
                ) : null}
              </CardHeader>

              <CardContent className="space-y-1 pb-3">
                {group.entries.map(({ account, pool }) => {
                  const isBest = rec?.best?.poolId === pool.id;
                  const highlight = isBest
                    ? rec?.best?.expiringSoon
                      ? "expiring"
                      : "recommended"
                    : null;

                  return (
                    <CompactPoolRow
                      key={pool.id}
                      pool={pool}
                      now={now}
                      accountInfo={{
                        name: account.name,
                        colorTag: account.colorTag,
                        chromeProfile: account.chromeProfile,
                      }}
                      highlightBadge={highlight}
                      onStatusChange={onStatusChange}
                      onSetPercentage={onSetPercentage}
                      onUpdatePool={onUpdatePool}
                      onQuickDecrement={onQuickDecrement}
                      onSetRemaining={onSetRemaining}
                    />
                  );
                })}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* 订阅与账单总览 */}
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-2 pt-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <CreditCard className="h-4 w-4 text-blue-500" />
            <span>订阅与账单总览</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            {Object.entries(monthlyTotals).map(([curr, total]) => (
              <span
                key={curr}
                className="rounded-md bg-[var(--muted)] px-2 py-0.5 text-[var(--foreground)]"
              >
                月度合计：{formatCurrency(total, curr)}
              </span>
            ))}
          </div>
        </CardHeader>

        <CardContent className="divide-y divide-[var(--border)] pb-3">
          {accounts.map((acc) => {
            const billingTxt = formatBillingCountdown(acc.billingDay, now);
            const costTxt = formatCurrency(acc.monthlyCost, acc.currency);
            const syncAgo = formatSyncAgo(acc.lastSyncedAt, now);

            return (
              <div
                key={acc.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: acc.colorTag || "#3B82F6" }}
                  />
                  <span className="font-semibold">{acc.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {acc.planTier}
                  </Badge>
                  {acc.ecosystemTags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="text-[10px]">
                      {tag}
                    </Badge>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-[var(--muted-foreground)]">
                  <span>
                    {acc.syncStatus === "synced" && syncAgo
                      ? `🟢 自动同步 ${syncAgo}`
                      : acc.syncStatus === "needs_login"
                        ? "🟡 待登录刷新"
                        : "手动"}
                  </span>
                  {billingTxt ? (
                    <span className="font-medium text-[var(--foreground)]">
                      {billingTxt}
                    </span>
                  ) : null}
                  {costTxt ? (
                    <span className="font-semibold tabular-nums text-[var(--foreground)]">
                      {costTxt}/月
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
