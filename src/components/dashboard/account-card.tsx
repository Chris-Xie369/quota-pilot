"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  LogIn,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  CompactPoolRow,
  type PoolUpdatePayload,
} from "@/components/pools/compact-pool-row";
import { comparePoolDisplayOrder } from "@/lib/quota/pace";
import { cn, formatBillingCountdown, formatCurrency, formatSyncAgo } from "@/lib/utils";
import type {
  AccountDto,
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

interface AccountCardProps {
  account: AccountDto;
  now: Date;
  recommendations: RecommendationItem[];
  collectorAvailable: boolean;
  agyAvailable: boolean;
  isAgyBound: boolean;
  isLocallyBound: boolean;
  collectorBusy: boolean;
  isRefreshingThisAccount: boolean;
  canMovePrev: boolean;
  canMoveNext: boolean;
  onSyncAgyAccount: (account: AccountDto) => void;
  onRefreshAccount: (account: AccountDto) => void;
  onReloginAccount: (account: AccountDto) => void;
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
  collectorAvailable,
  agyAvailable,
  isAgyBound,
  isLocallyBound,
  collectorBusy,
  isRefreshingThisAccount,
  canMovePrev,
  canMoveNext,
  onSyncAgyAccount,
  onRefreshAccount,
  onReloginAccount,
  onMovePrev,
  onMoveNext,
  onEditAccount,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: AccountCardProps) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const corePools = account.pools
    .filter((pool) => pool.layer === "core" && pool.enabled)
    .slice()
    .sort(comparePoolDisplayOrder);
  const optionalPools = account.pools.filter(
    (pool) => pool.layer === "optional" && pool.enabled,
  );

  const billingText = formatBillingCountdown(account.billingDay, now);
  const costText = formatCurrency(account.monthlyCost, account.currency);

  const needsLoginAction =
    collectorAvailable && (!isLocallyBound || account.syncStatus === "needs_login");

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
    <Card className="relative flex flex-col overflow-visible">
      <div
        className="h-1 w-full rounded-t-xl"
        style={{ backgroundColor: account.colorTag || "#3B82F6" }}
      />

      <CardHeader className="space-y-1 px-4 pb-2 pt-3">
        {/* Line 1: Identity + Tier + Direct Sync Action + Overflow Menu */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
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
            {isAgyBound ? (
              <Badge
                variant="outline"
                className="hidden shrink-0 border-violet-500/40 bg-violet-500/10 px-1.5 py-0 text-[10px] text-violet-600 dark:text-violet-300 sm:inline-flex"
              >
                Antigravity 在用
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {collectorAvailable ? (
              needsLoginAction ? (
                <button
                  type="button"
                  disabled={collectorBusy}
                  onClick={() => onReloginAccount(account)}
                  title={account.lastSyncError || "弹出本机 Chrome 窗口登录 Google"}
                  className="inline-flex min-h-[40px] sm:min-h-[28px] items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                >
                  <LogIn className="h-3 w-3" />
                  <span>{isLocallyBound ? "重新登录" : "登录同步"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={collectorBusy}
                  onClick={() => onRefreshAccount(account)}
                  title="静默刷新该账号真实额度"
                  className="inline-flex min-h-[40px] sm:min-h-[28px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)] px-2 text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-50 cursor-pointer"
                >
                  <span>
                    {account.lastSyncedAt
                      ? formatSyncAgo(account.lastSyncedAt, now)
                      : "刷新"}
                  </span>
                  <RefreshCw
                    className={cn(
                      "h-3 w-3",
                      isRefreshingThisAccount && "animate-spin text-blue-500",
                    )}
                  />
                </button>
              )
            ) : account.lastSyncedAt ? (
              <span className="text-[11px] text-[var(--muted-foreground)]">
                同步 {formatSyncAgo(account.lastSyncedAt, now)}
              </span>
            ) : null}

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="账号操作菜单"
                title="编辑与更多"
                className="flex min-h-[40px] w-10 sm:min-h-[28px] sm:w-7 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-[var(--border)] bg-[var(--card)] p-1 shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onEditAccount(account);
                    }}
                    className="flex min-h-[40px] sm:min-h-[32px] w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                    <span>编辑与扩展池</span>
                  </button>
                  {agyAvailable ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={collectorBusy}
                      onClick={() => {
                        setMenuOpen(false);
                        onSyncAgyAccount(account);
                      }}
                      className="flex min-h-[40px] sm:min-h-[32px] w-full items-center gap-2 rounded-md px-2 text-left text-xs text-violet-600 dark:text-violet-300 hover:bg-violet-500/10 disabled:opacity-40 cursor-pointer"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>同步本机 Antigravity</span>
                    </button>
                  ) : null}
                  {collectorAvailable ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={collectorBusy}
                      onClick={() => {
                        setMenuOpen(false);
                        onReloginAccount(account);
                      }}
                      className="flex min-h-[40px] sm:min-h-[32px] w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-40 cursor-pointer"
                    >
                      <LogIn className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      <span>重新登录 Google</span>
                    </button>
                  ) : null}
                  {canMovePrev ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onMovePrev(account);
                      }}
                      className="flex min-h-[40px] sm:min-h-[32px] w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      <span>向前移动</span>
                    </button>
                  ) : null}
                  {canMoveNext ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onMoveNext(account);
                      }}
                      className="flex min-h-[40px] sm:min-h-[32px] w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
                    >
                      <ArrowRight className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      <span>向后移动</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Line 2: Email hint + Billing / Cost + Sync Warning if any */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-[var(--muted-foreground)]">
          <div className="flex min-w-0 items-center gap-2">
            {account.emailHint ? (
              <span className="truncate">{account.emailHint}</span>
            ) : account.chromeProfile ? (
              <span className="truncate">{account.chromeProfile}</span>
            ) : null}
            {account.syncStatus === "error" && account.lastSyncError ? (
              <span
                title={account.lastSyncError}
                className="truncate text-rose-500"
              >
                · 同步异常
              </span>
            ) : null}
          </div>

          {billingText || costText ? (
            <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
              {costText ? <span>{costText}/月</span> : null}
              {billingText ? (
                <span className="rounded bg-[var(--muted)] px-1.5 py-0.5 font-medium text-[var(--foreground)]">
                  {billingText}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-1.5 px-3 pb-3 pt-1">
        {corePools.length === 0 && optionalPools.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-5 text-center text-xs text-[var(--muted-foreground)]">
            暂无已启用额度池，点击右上角「⋯」可配置扩展权益池。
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
