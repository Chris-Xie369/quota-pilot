"use client";

import * as React from "react";
import { Flame, Sparkles } from "lucide-react";
import { isRealPoolSource } from "@/lib/quota/hud-metrics";
import { computePaceInfo } from "@/lib/quota/pace";
import { cn, formatCompactCountdown } from "@/lib/utils";
import type { QuotaPoolDto } from "@/types/quota";

interface TelemetryBarProps {
  pool: QuotaPoolDto;
  now: Date;
  mode: "desktop" | "web";
  isDark: boolean;
  selected?: boolean;
  highlight?: "recommended" | "expiring" | null;
  accountLive?: boolean;
  onSelect: (pool: QuotaPoolDto) => void;
}

const COMPACT_POOL_LABELS: Record<string, string> = {
  gemini_web: "Gem 5h",
  gemini_weekly: "Gem 7d",
  ag_gemini: "AG·Gem 5h",
  ag_gemini_weekly: "AG·Gem 7d",
  ag_claude: "AG·Cld 5h",
  ag_claude_weekly: "AG·Cld 7d",
};

function resolveCompactPoolLabel(pool: QuotaPoolDto): string {
  return COMPACT_POOL_LABELS[pool.poolKey] ?? pool.name;
}

function isWeeklyPool(pool: QuotaPoolDto): boolean {
  return (
    pool.windowHours === 168 ||
    pool.cooldownHours === 168 ||
    pool.poolKey.endsWith("_weekly") ||
    pool.windowLabel?.trim().toLowerCase() === "7d"
  );
}

/**
 * Clickable 6px slim radar telemetry bar with red overburn band,
 * 2px Pace Tick marker, exact tabular percentage, and compact reset countdown.
 */
export function TelemetryBar({
  pool,
  now,
  mode,
  isDark,
  selected = false,
  highlight = null,
  accountLive = true,
  onSelect,
}: TelemetryBarProps) {
  const pace = computePaceInfo(pool, now);
  const compactCountdown = formatCompactCountdown(pool.nextResetAt, now);
  const isManualOnly = !isRealPoolSource(pool);
  const isSnapshot = isManualOnly || !accountLive;
  const weekly = isWeeklyPool(pool);
  const isWeb = mode === "web";

  const fillColorClass =
    pace.remainingPct <= 15
      ? "bg-rose-500"
      : pace.remainingPct < 35
        ? "bg-amber-500"
        : weekly
          ? "bg-emerald-500"
          : "bg-[#06B6D4]";

  const pctTextClass =
    pace.remainingPct <= 15
      ? isDark
        ? "text-rose-400"
        : "text-rose-600"
      : pace.remainingPct < 35
        ? isDark
          ? "text-amber-400"
          : "text-amber-600"
        : isSnapshot
          ? "text-[var(--qp-text-muted)]"
          : "text-[var(--qp-text)]";

  const rightStatusText = isManualOnly
    ? compactCountdown ? `手动 ${compactCountdown}` : "手动"
    : !accountLive
      ? compactCountdown
        ? `快照 ${compactCountdown}`
        : "快照"
      : compactCountdown
        ? `↻${compactCountdown}`
        : pool.lastUpdatedBy === "auto_reset"
          ? "已复位"
          : "—";

  return (
    <button
      type="button"
      onClick={() => onSelect(pool)}
      aria-expanded={selected}
      title={`${pool.name} · ${pace.tooltip} · 点击展开遥测详情与校准`}
      className={cn(
        "group flex min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 text-left transition-colors cursor-pointer",
        isWeb ? "min-h-[40px] sm:min-h-[26px]" : "min-h-[24px]",
        selected
          ? "bg-[var(--qp-surface-2)] ring-1 ring-[var(--qp-accent)]/50"
          : "hover:bg-[var(--qp-surface-2)]/70",
      )}
    >
      {/* Left compact pool label */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-1",
          isWeb ? "w-[82px] sm:w-[92px]" : "w-[78px]",
        )}
      >
        <span className="truncate text-[12px] font-medium text-[var(--qp-text-secondary)]">
          {resolveCompactPoolLabel(pool)}
        </span>
        {highlight === "expiring" ? (
          <Flame
            className="h-3 w-3 shrink-0 text-amber-400"
            aria-label="临期优先消耗"
          />
        ) : highlight === "recommended" ? (
          <Sparkles
            className="h-3 w-3 shrink-0 text-[var(--qp-accent)]"
            aria-label="当前推荐"
          />
        ) : null}
      </div>

      {/* Center 6px slim telemetry bar + overburn segment + 2px Pace Tick */}
      <div
        className={cn(
          "relative h-[6px] min-w-[16px] flex-1 overflow-visible rounded-full",
          isSnapshot && "opacity-60",
        )}
        style={{ backgroundColor: "var(--qp-track)" }}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            fillColorClass,
          )}
          style={{ width: `${pace.remainingPct}%` }}
        />

        {pace.state === "overburning" && pace.expectedRemainingPct !== null ? (
          <div
            className="pointer-events-none absolute top-0 bottom-0 rounded-r-full bg-rose-500/55"
            style={{
              left: `${pace.remainingPct}%`,
              width: `${Math.max(0, pace.expectedRemainingPct - pace.remainingPct)}%`,
            }}
          />
        ) : null}

        {pace.expectedRemainingPct !== null &&
        pace.expectedRemainingPct > 0 &&
        pace.expectedRemainingPct < 100 ? (
          <div
            className="pointer-events-none absolute -top-[2px] -bottom-[2px] w-[2px] rounded-full shadow-xs"
            style={{
              left: `calc(${pace.expectedRemainingPct}% - 1px)`,
              backgroundColor: "var(--qp-tick)",
            }}
          />
        ) : null}
      </div>

      {/* Right percentage + compact reset/snapshot indicator */}
      <div className="flex shrink-0 items-center justify-end gap-1.5 tabular-nums">
        <span className={cn("w-[34px] text-right text-[12px] font-semibold", pctTextClass)}>
          {pace.remainingPct}%
        </span>
        <span
          className={cn(
            "min-w-[50px] whitespace-nowrap text-right text-[11px]",
            isSnapshot || (!compactCountdown && pool.lastUpdatedBy !== "auto_reset")
              ? "text-[var(--qp-text-muted)]"
              : "text-[var(--qp-text-secondary)]",
          )}
        >
          {rightStatusText}
        </span>
      </div>
    </button>
  );
}
