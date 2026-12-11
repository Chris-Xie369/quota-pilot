"use client";

import { cn } from "@/lib/utils";
import { AccountCard } from "@/components/dashboard/account-card";
import type { PoolUpdatePayload } from "@/components/pools/compact-pool-row";
import type {
  AccountDto,
  CollectorStatusResponse,
  QuotaPoolDto,
  QuotaStatus,
  RecommendationItem,
} from "@/types/quota";

interface AccountGridProps {
  accounts: AccountDto[];
  now: Date;
  recommendations: RecommendationItem[];
  collectorStatus: CollectorStatusResponse | null;
  onConnectGoogleAccount: () => void;
  onSyncAgyAccount: (account: AccountDto) => void;
  onRefreshAccount: (account: AccountDto) => void;
  onReloginAccount: (account: AccountDto) => void;
  onMoveAccount: (accountId: string, direction: "prev" | "next") => void;
  onEditAccount: (account: AccountDto) => void;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onSetPercentage: (pool: QuotaPoolDto, percentage: number) => void;
  onUpdatePool: (pool: QuotaPoolDto, patch: PoolUpdatePayload) => Promise<void> | void;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function AccountGrid({
  accounts,
  now,
  recommendations,
  collectorStatus,
  onConnectGoogleAccount,
  onSyncAgyAccount,
  onRefreshAccount,
  onReloginAccount,
  onMoveAccount,
  onEditAccount,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: AccountGridProps) {
  const collectorAvailable = Boolean(collectorStatus?.availability.available);
  const agyAvailable = Boolean(collectorStatus?.agyAvailability?.available);
  const agyBoundAccountId = collectorStatus?.config.agyBoundAccountId ?? null;
  const boundSet = new Set(collectorStatus?.boundAccountIds ?? []);
  const jobBusy = Boolean(collectorStatus?.job.busy);
  const targetId = collectorStatus?.job.targetAccountId ?? null;

  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center text-sm text-[var(--muted-foreground)] space-y-3">
        <div>暂无账号</div>
        {collectorAvailable ? (
          <button
            type="button"
            disabled={jobBusy}
            onClick={onConnectGoogleAccount}
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            + 添加 Google 账号（登录一次即自动同步）
          </button>
        ) : (
          <div className="text-xs">点击右上角「添加账号」开始创建。</div>
        )}
      </div>
    );
  }

  const gridColsClass =
    accounts.length <= 2 ? "lg:grid-cols-2" : "lg:grid-cols-3";

  return (
    <div className={cn("grid grid-cols-1 gap-3.5", gridColsClass)}>
      {accounts.map((account, index) => (
        <AccountCard
          key={account.id}
          account={account}
          now={now}
          recommendations={recommendations}
          collectorAvailable={collectorAvailable}
          agyAvailable={agyAvailable}
          isAgyBound={agyBoundAccountId === account.id}
          isLocallyBound={boundSet.has(account.id)}
          collectorBusy={jobBusy}
          isRefreshingThisAccount={
            jobBusy &&
            (targetId === account.id ||
              collectorStatus?.job.jobKind === "refresh_all")
          }
          canMovePrev={index > 0}
          canMoveNext={index < accounts.length - 1}
          onSyncAgyAccount={onSyncAgyAccount}
          onRefreshAccount={onRefreshAccount}
          onReloginAccount={onReloginAccount}
          onMovePrev={(acc) => onMoveAccount(acc.id, "prev")}
          onMoveNext={(acc) => onMoveAccount(acc.id, "next")}
          onEditAccount={onEditAccount}
          onStatusChange={onStatusChange}
          onSetPercentage={onSetPercentage}
          onUpdatePool={onUpdatePool}
          onQuickDecrement={onQuickDecrement}
          onSetRemaining={onSetRemaining}
        />
      ))}
    </div>
  );
}
