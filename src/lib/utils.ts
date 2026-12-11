import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { QuotaStatus, UpdateSource } from "@/types/quota";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format a target ISO timestamp relative to `now` into a concise Chinese countdown label.
 */
export function formatCountdown(
  isoString: string | null | undefined,
  now: Date = new Date(),
  suffix = "后重置",
): string | null {
  if (!isoString) return null;
  const target = new Date(isoString);
  if (Number.isNaN(target.getTime())) return null;

  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) return "已到期";

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 1) {
    return hours > 0 ? `${days}天${hours}小时${suffix}` : `${days}天${suffix}`;
  }
  if (hours >= 1) {
    return minutes > 0 ? `${hours}小时${minutes}分${suffix}` : `${hours}小时${suffix}`;
  }
  return `${Math.max(1, totalMinutes)}分钟${suffix}`;
}

/**
 * Compact CC Switch-style countdown token (e.g. "3d15h", "2h15m", "15m", "到期").
 */
export function formatCompactCountdown(
  isoString: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!isoString) return null;
  const target = new Date(isoString);
  if (Number.isNaN(target.getTime())) return null;

  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) return "到期";

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 1) {
    return hours > 0 ? `${days}d${hours}h` : `${days}d`;
  }
  if (hours >= 1) {
    return minutes > 0 ? `${hours}h${minutes}m` : `${hours}h`;
  }
  return `${Math.max(1, totalMinutes)}m`;
}

export function formatSyncAgo(
  isoString: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!isoString) return null;
  const target = new Date(isoString);
  if (Number.isNaN(target.getTime())) return null;

  const diffMs = Math.max(0, now.getTime() - target.getTime());
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}m前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h前`;
  const days = Math.floor(hours / 24);
  return `${days}d前`;
}

/**
 * Compute days remaining until the next monthly billing day.
 */
export function getDaysUntilBilling(
  billingDay: number | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!billingDay || billingDay < 1 || billingDay > 31) return null;

  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDay = now.getDate();

  const daysInThisMonth = new Date(year, month + 1, 0).getDate();
  const clampedThisMonth = Math.min(billingDay, daysInThisMonth);

  if (clampedThisMonth >= todayDay) {
    return clampedThisMonth - todayDay;
  }

  const nextMonthDate = new Date(year, month + 1, 1);
  const daysInNextMonth = new Date(
    nextMonthDate.getFullYear(),
    nextMonthDate.getMonth() + 1,
    0,
  ).getDate();
  const clampedNextMonth = Math.min(billingDay, daysInNextMonth);
  const target = new Date(
    nextMonthDate.getFullYear(),
    nextMonthDate.getMonth(),
    clampedNextMonth,
  );
  const startOfToday = new Date(year, month, todayDay);
  return Math.round((target.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000));
}

export function formatBillingCountdown(
  billingDay: number | null | undefined,
  now: Date = new Date(),
): string | null {
  const days = getDaysUntilBilling(billingDay, now);
  if (days === null) return null;
  if (days === 0) return "今日扣费";
  return `${days}天后扣费`;
}

export function formatCurrency(
  amount: number | null | undefined,
  currency: string | null | undefined = "USD",
): string | null {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return null;
  const symbol = currency === "CNY" ? "¥" : "$";
  const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return `${symbol}${formatted}`;
}

export function formatNumberCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "0";
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return value.toFixed(2).replace(/\.?0+$/, "");
}

export function formatUpdateSource(source: UpdateSource): string {
  switch (source) {
    case "api":
      return "API 同步";
    case "auto_reset":
      return "自动复位";
    case "manual":
    default:
      return "手动";
  }
}

export function formatShortTime(
  isoString: string,
  timeZone = "Asia/Shanghai",
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:--";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString().slice(5, 16).replace("T", " ");
  }
}

export const QUOTA_STATUS_META: Record<
  QuotaStatus,
  { label: string; shortLabel: string; dotClass: string; activeClass: string }
> = {
  full: {
    label: "满血",
    shortLabel: "满血",
    dotClass: "bg-emerald-500",
    activeClass:
      "bg-emerald-500/15 text-emerald-700 border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-400/40 font-semibold",
  },
  half: {
    label: "半血",
    shortLabel: "半血",
    dotClass: "bg-sky-500",
    activeClass:
      "bg-sky-500/15 text-sky-700 border-sky-500/40 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-400/40 font-semibold",
  },
  low: {
    label: "紧张",
    shortLabel: "紧张",
    dotClass: "bg-amber-500",
    activeClass:
      "bg-amber-500/15 text-amber-700 border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-400/40 font-semibold",
  },
  limited: {
    label: "限流",
    shortLabel: "限流",
    dotClass: "bg-rose-500",
    activeClass:
      "bg-rose-500/15 text-rose-700 border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-400/40 font-semibold",
  },
};
