import { getAppTimeZone, getZonedParts } from "@/lib/quota/reset-engine";
import {
  formatCountdown,
  formatCurrency,
  formatNumberCompact,
} from "@/lib/utils";
import type { AccountDto, AlertItem, AppSettingDto } from "@/types/quota";

const DAY_MS = 24 * 60 * 60 * 1000;

function padMonth(month: number): string {
  return String(month).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getResetCycleKey(
  nextResetAt: string | Date,
  timeZone: string = getAppTimeZone(),
): string {
  const date = typeof nextResetAt === "string" ? new Date(nextResetAt) : nextResetAt;
  const parts = getZonedParts(date, timeZone);
  return `${parts.year}-${padMonth(parts.month)}`;
}

export function getDaysUntilBillingInTimeZone(
  billingDay: number,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): { days: number; cycleKey: string } {
  const clampedTarget = Math.min(31, Math.max(1, Math.floor(billingDay)));
  const current = getZonedParts(now, timeZone);

  const clampedThisMonth = Math.min(
    clampedTarget,
    daysInMonth(current.year, current.month),
  );

  let targetYear = current.year;
  let targetMonth = current.month;
  let targetDay = clampedThisMonth;

  if (clampedThisMonth < current.day) {
    targetMonth = current.month === 12 ? 1 : current.month + 1;
    targetYear = current.month === 12 ? current.year + 1 : current.year;
    targetDay = Math.min(clampedTarget, daysInMonth(targetYear, targetMonth));
  }

  const todayUtcMid = Date.UTC(current.year, current.month - 1, current.day);
  const targetUtcMid = Date.UTC(targetYear, targetMonth - 1, targetDay);
  const days = Math.max(0, Math.round((targetUtcMid - todayUtcMid) / DAY_MS));

  return {
    days,
    cycleKey: `${targetYear}-${padMonth(targetMonth)}`,
  };
}

export function subscriptionDue(
  account: Pick<AccountDto, "billingDay" | "renewalDate" | "expiryDate">,
  now: Date,
  timeZone = getAppTimeZone(),
) {
  const date = account.expiryDate || account.renewalDate;
  if (date) {
    const target = Date.parse(date + "T00:00:00Z");
    if (!Number.isFinite(target) || new Date(target).toISOString().slice(0, 10) !== date) return null;
    const today = getZonedParts(now, timeZone);
    return {
      days: (target - Date.UTC(today.year, today.month - 1, today.day)) / DAY_MS,
      cycleKey: date,
    };
  }
  return account.billingDay ? getDaysUntilBillingInTimeZone(account.billingDay, now, timeZone) : null;
}

export function computeAlerts(
  accounts: AccountDto[],
  settings: AppSettingDto,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): AlertItem[] {
  const alerts: Array<AlertItem & { sortWeight: number }> = [];
  const nowMs = now.getTime();

  for (const account of accounts) {
    for (const pool of account.pools) {
      if (!pool.enabled || pool.mode !== "numeric") continue;
      const remaining = pool.remainingValue ?? 0;
      if (remaining <= 0 || !pool.nextResetAt) continue;

      const thresholdDays =
        pool.resetType === "monthly_day"
          ? settings.defaultResetAlertDays
          : pool.alertDaysBeforeReset;
      if (thresholdDays <= 0) continue;

      const resetDate = new Date(pool.nextResetAt);
      const diffMs = resetDate.getTime() - nowMs;
      if (Number.isNaN(diffMs) || diffMs <= 0 || diffMs > thresholdDays * DAY_MS) {
        continue;
      }

      const cycleKey = getResetCycleKey(resetDate, timeZone);
      if (pool.alertDismissedCycle === cycleKey) {
        continue;
      }

      const isUsd = (pool.unit ?? "").toUpperCase() === "USD";
      const remainingText = isUsd
        ? `$${formatNumberCompact(remaining)}`
        : `${formatNumberCompact(remaining)} ${pool.unit ?? ""}`.trim();
      const countdown = formatCountdown(pool.nextResetAt, now, "后清零") ?? "即将清零";
      const severity = diffMs <= 2 * DAY_MS ? "danger" : "warning";

      alerts.push({
        id: `reset:${pool.id}`,
        kind: "reset_expiring",
        severity,
        accountId: account.id,
        accountName: account.name,
        colorTag: account.colorTag,
        poolId: pool.id,
        poolName: pool.name,
        title: `${account.name} · ${pool.name} ${countdown}`,
        detail: `还剩 ${remainingText} 未使用，请及时消耗避免清零浪费`,
        sortWeight: diffMs,
      });
    }

    const due = subscriptionDue(account, now, timeZone);
    if (due && settings.billingAlertDays > 0) {
      const { days, cycleKey } = due;
      if (
        days >= 0 && days <= settings.billingAlertDays &&
        account.billingAlertDismissedCycle !== cycleKey
      ) {
        const severity = days <= 1 ? "danger" : "warning";
        const costText = formatCurrency(account.monthlyCost, account.currency);
        const event = account.expiryDate ? "到期" : account.renewalDate ? "续费" : "扣费";
        const dayText = (days === 0 ? "今日" : `${days} 天后`) + event;
        const costPart = costText && !account.expiryDate ? `（${costText}/月）` : "";

        alerts.push({
          id: `billing:${account.id}`,
          kind: "billing_due",
          severity,
          accountId: account.id,
          accountName: account.name,
          colorTag: account.colorTag,
          title: `${account.name}（${account.planTier}）${dayText}${costPart}`,
          detail: account.expiryDate ? `订阅将于 ${account.expiryDate} 到期`
            : account.renewalDate ? `下次续费日期 ${account.renewalDate}`
            : account.ecosystemTags.length > 0
              ? `请结合生态标签确认是否继续续费`
              : `每月 ${account.billingDay} 号自动扣费，请确认是否继续续费`,
          ecosystemTags: account.ecosystemTags,
          sortWeight: days * DAY_MS,
        });
      }
    }
  }

  return alerts
    .sort((a, b) => {
      if (a.severity !== b.severity) {
        return a.severity === "danger" ? -1 : 1;
      }
      return a.sortWeight - b.sortWeight;
    })
    .map(({ sortWeight: _ignored, ...item }) => item);
}
