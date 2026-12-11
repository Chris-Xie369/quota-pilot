"use client";

import * as React from "react";
import type { AccountRingMetrics } from "@/lib/quota/hud-metrics";
import { clampPercentage } from "@/lib/quota/pace";
import { cn } from "@/lib/utils";

interface DualRingGaugeProps {
  metrics: AccountRingMetrics;
  accountName?: string;
  isDark?: boolean;
  size?: number;
  className?: string;
}

function resolveOuterRingColor(metrics: AccountRingMetrics): string {
  if (!metrics.hasLiveData && metrics.outerWeeklyPct === 100) {
    return "#64748B";
  }
  if (metrics.severity === "danger" || metrics.outerWeeklyPct <= 15) {
    return "#F43F5E";
  }
  if (metrics.severity === "warning" || metrics.outerWeeklyPct < 35) {
    return "#F59E0B";
  }
  return "#10B981";
}

function resolveInnerRingColor(
  metrics: AccountRingMetrics,
  isDark: boolean,
): string {
  if (!metrics.hasLiveData && metrics.innerShortPct === 100) {
    return "#94A3B8";
  }
  if (metrics.innerShortPct <= 15) {
    return "#F43F5E";
  }
  if (metrics.innerShortPct < 35) {
    return "#F59E0B";
  }
  return isDark ? "#06B6D4" : "#0891B2";
}

/**
 * 48x48px dual concentric radar gauge:
 * outer ring = 7d weekly minimum, inner ring = 5h short-window minimum,
 * center = bold tabular-nums bottleneck percentage.
 */
export function DualRingGauge({
  metrics,
  accountName,
  isDark = true,
  size = 48,
  className,
}: DualRingGaugeProps) {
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

  const ariaLabel = `${accountName ? `${accountName} ` : ""}外环7天剩余 ${outerPct}%，内环5小时剩余 ${innerPct}%，当前瓶颈 ${bottleneckPct}%`;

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
          stroke={outerColor}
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
          stroke={innerColor}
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
        {bottleneckPct}%
      </span>
    </div>
  );
}
