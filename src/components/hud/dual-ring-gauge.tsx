"use client";

import * as React from "react";
import type { AccountRingMetrics } from "@/lib/quota/hud-metrics";
import { clampPercentage } from "@/lib/quota/pace";
import { cn } from "@/lib/utils";
import { resolveInnerRingColor, resolveOuterRingColor } from "./types";

interface DualRingGaugeProps {
  metrics: AccountRingMetrics;
  showWeekly: boolean;
  showShort: boolean;
  accountName?: string;
  isDark?: boolean;
  size?: number;
  className?: string;
}

/**
 * 48x48px dual concentric radar gauge:
 * outer ring = 7d weekly minimum, inner ring = 5h short-window minimum,
 * center = bold tabular-nums bottleneck percentage.
 */
export function DualRingGauge({
  metrics,
  showWeekly,
  showShort,
  accountName,
  isDark = true,
  size = 48,
  className,
}: DualRingGaugeProps) {
  const empty = !showWeekly && !showShort;
  const outerPct = clampPercentage(metrics.outerWeeklyPct);
  const innerPct = clampPercentage(metrics.innerShortPct);
  const bottleneckPct = clampPercentage(metrics.bottleneckPct);

  const outerRadius = 21;
  const innerRadius = 15.5;
  const outerCircumference = 2 * Math.PI * outerRadius;
  const innerCircumference = 2 * Math.PI * innerRadius;
  const outerOffset = outerCircumference * (1 - outerPct / 100);
  const innerOffset = innerCircumference * (1 - innerPct / 100);

  const outerColor = resolveOuterRingColor(metrics);
  const innerColor = resolveInnerRingColor(metrics, isDark);
  const trackColor = isDark
    ? "rgba(148, 163, 184, 0.16)"
    : "rgba(15, 23, 42, 0.10)";

  const centerTextColor =
    metrics.severity === "danger"
      ? isDark
        ? "#FB7185"
        : "#E11D48"
      : metrics.severity === "warning"
        ? isDark
          ? "#FBBF24"
          : "#D97706"
        : isDark
          ? "#F1F5F9"
          : "#0F172A";

  const ariaLabel = empty ? "暂无额度数据" : `${accountName ? `${accountName} ` : ""}外环7天剩余 ${showWeekly ? outerPct + "%" : "未知"}，内环5小时剩余 ${showShort ? innerPct + "%" : "未知"}，当前瓶颈 ${bottleneckPct}%`;

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      title={ariaLabel}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        !metrics.hasLiveData && "opacity-80",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        className="-rotate-90"
        aria-hidden="true"
      >
        {/* Outer 7d ring track + arc */}
        <circle
          cx="24"
          cy="24"
          r={outerRadius}
          fill="none"
          stroke={trackColor}
          strokeWidth="3"
        />
        <circle
          cx="24"
          cy="24"
          r={outerRadius}
          fill="none"
          stroke={showWeekly ? outerColor : "transparent"}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={outerCircumference}
          strokeDashoffset={outerOffset}
          className="transition-[stroke-dashoffset,stroke] duration-300"
        />

        {/* Inner 5h ring track + arc */}
        <circle
          cx="24"
          cy="24"
          r={innerRadius}
          fill="none"
          stroke={trackColor}
          strokeWidth="2.8"
        />
        <circle
          cx="24"
          cy="24"
          r={innerRadius}
          fill="none"
          stroke={showShort ? innerColor : "transparent"}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeDasharray={innerCircumference}
          strokeDashoffset={innerOffset}
          className="transition-[stroke-dashoffset,stroke] duration-300"
        />
      </svg>

      <span
        className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] font-bold tracking-[-0.04em] tabular-nums leading-none"
        style={{ color: centerTextColor }}
      >
        {empty ? "—" : bottleneckPct + "%"}
      </span>
    </div>
  );
}
