"use client";

import { cn } from "@/lib/utils";
import { AccountCard } from "@/components/dashboard/account-card";
import type { PoolUpdatePayload } from "@/components/pools/compact-pool-row";
import type {
  AccountDto,
  QuotaPoolDto,
  QuotaStatus,
  RecommendationItem,
} from "@/types/quota";

interface AccountGridProps {
  accounts: AccountDto[];
  now: Date;
  recommendations: RecommendationItem[];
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
  onMoveAccount,
  onEditAccount,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: AccountGridProps) {
  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center text-sm text-[var(--muted-foreground)]">
        暂无账号，请点击右上角「添加账号」一键创建套餐账号。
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
          canMovePrev={index > 0}
          canMoveNext={index < accounts.length - 1}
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
