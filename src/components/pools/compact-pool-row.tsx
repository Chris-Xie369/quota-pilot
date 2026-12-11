"use client";

import * as React from "react";
import { Clock3, Flame, Sparkles, X } from "lucide-react";
import { computePaceInfo } from "@/lib/quota/pace";
import {
  cn,
  formatCompactCountdown,
  formatCountdown,
  formatNumberCompact,
  formatShortTime,
  formatUpdateSource,
} from "@/lib/utils";
import type { QuotaPoolDto, QuotaStatus } from "@/types/quota";

export interface PoolUpdatePayload {
  status?: QuotaStatus;
  percentage?: number;
  nextResetAt?: string | null;
  adjustMinutes?: number;
}

function toLocalDateTimeInputValue(
  iso: string | null,
  fallbackHours = 1,
): string {
  const date = iso
    ? new Date(iso)
    : new Date(Date.now() + fallbackHours * 3_600_000);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatCompactBalance(pool: QuotaPoolDto): string {
  const remaining = pool.remainingValue ?? 0;
  const total = pool.totalValue ?? 0;
  const unit = (pool.unit ?? "").trim();
  const isUsd = unit.toUpperCase() === "USD";

  if (isUsd) {
    return total > 0
      ? `$${formatNumberCompact(remaining)} / $${formatNumberCompact(total)}`
      : `$${formatNumberCompact(remaining)}`;
  }

  const compactNum =
    remaining >= 1000
      ? `${Number((remaining / 1000).toFixed(1))}k`
      : formatNumberCompact(remaining);

  if (unit.toLowerCase() === "credits") {
    return `${compactNum} Cr`;
  }
  return total > 0 && remaining < 1000
    ? `${formatNumberCompact(remaining)}/${formatNumberCompact(total)} ${unit}`.trim()
    : `${compactNum} ${unit}`.trim();
}

const PRESET_PERCENTAGES: Array<{
  label: string;
  status: QuotaStatus;
  pct: number;
  activeClass: string;
}> = [
  {
    label: "满血 100%",
    status: "full",
    pct: 100,
    activeClass:
      "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold",
  },
  {
    label: "半血 50%",
    status: "half",
    pct: 50,
    activeClass:
      "border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold",
  },
  {
    label: "紧张 20%",
    status: "low",
    pct: 20,
    activeClass:
      "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold",
  },
  {
    label: "限流 0%",
    status: "limited",
    pct: 0,
    activeClass:
      "border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold",
  },
];

interface CompactPoolRowProps {
  pool: QuotaPoolDto;
  now: Date;
  accountInfo?: {
    name: string;
    colorTag: string;
    chromeProfile?: string | null;
  };
  highlightBadge?: "recommended" | "expiring" | null;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onSetPercentage: (pool: QuotaPoolDto, percentage: number) => void;
  onUpdatePool: (
    pool: QuotaPoolDto,
    patch: PoolUpdatePayload,
  ) => Promise<void> | void;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function CompactPoolRow({
  pool,
  now,
  accountInfo,
  highlightBadge = null,
  onStatusChange,
  onSetPercentage,
  onUpdatePool,
  onQuickDecrement,
  onSetRemaining,
}: CompactPoolRowProps) {
  const [open, setOpen] = React.useState(false);
  const pace = computePaceInfo(pool, now);
  const compactCountdown = formatCompactCountdown(pool.nextResetAt, now);

  // Percentage draft for status pools
  const [pctDraft, setPctDraft] = React.useState(String(pace.remainingPct));
  // Numeric remaining draft
  const remaining = pool.remainingValue ?? 0;
  const total = pool.totalValue ?? 0;
  const [remDraft, setRemDraft] = React.useState(String(remaining));
  // Cooldown datetime draft
  const [customDateTime, setCustomDateTime] = React.useState(() =>
    toLocalDateTimeInputValue(pool.nextResetAt, pool.cooldownHours ?? 5),
  );

  React.useEffect(() => {
    if (open) {
      setPctDraft(String(pace.remainingPct));
      setRemDraft(String(remaining));
      setCustomDateTime(
        toLocalDateTimeInputValue(pool.nextResetAt, pool.cooldownHours ?? 5),
      );
    }
  }, [open, pace.remainingPct, remaining, pool.nextResetAt, pool.cooldownHours]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const fillColor =
    pace.remainingPct <= 0
      ? "bg-rose-500"
      : pace.remainingPct < 35
        ? "bg-amber-500"
        : pool.mode === "numeric"
          ? "bg-emerald-500"
          : "bg-sky-500";

  const valueColor =
    pace.remainingPct <= 0
      ? "text-rose-600 dark:text-rose-400"
      : pace.remainingPct < 35
        ? "text-amber-600 dark:text-amber-400"
        : pool.mode === "numeric"
          ? "text-emerald-600 dark:text-emerald-400"
          : "text-[var(--foreground)]";

  const handleApplyCustomTime = () => {
    if (!customDateTime) return;
    const parsed = new Date(customDateTime);
    if (Number.isNaN(parsed.getTime())) return;
    void onUpdatePool(pool, { nextResetAt: parsed.toISOString() });
  };

  const handleSnapToToday = () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = new Date();
    const todayPrefix = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const timePart = customDateTime.includes("T")
      ? customDateTime.split("T")[1]
      : `${pad(today.getHours())}:${pad(today.getMinutes())}`;
    setCustomDateTime(`${todayPrefix}T${timePart}`);
  };

  const previewInfo = React.useMemo(() => {
    if (!customDateTime) return null;
    const parsed = new Date(customDateTime);
    if (Number.isNaN(parsed.getTime())) return null;

    const currentNow = new Date();
    const startOfToday = new Date(
      currentNow.getFullYear(),
      currentNow.getMonth(),
      currentNow.getDate(),
    );
    const startOfParsed = new Date(
      parsed.getFullYear(),
      parsed.getMonth(),
      parsed.getDate(),
    );
    const isLaterDay = startOfParsed.getTime() > startOfToday.getTime();
    const label = formatCountdown(parsed.toISOString(), currentNow);
    return { isLaterDay, label };
  }, [customDateTime]);

  const primaryStep = pool.quickStep ?? 1;
  const secondaryStep = pool.quickStepSecondary;
  const unit = pool.unit ?? "";
  const isUsd = unit.toUpperCase() === "USD";
  const formatStepLabel = (step: number) =>
    isUsd ? `-$${formatNumberCompact(step)}` : `-${formatNumberCompact(step)}`;

  const displayLabel = accountInfo
    ? accountInfo.name
    : pool.name;

  const windowBadge =
    pool.windowLabel ??
    (pool.resetType === "rolling_cooldown"
      ? `${pool.cooldownHours ?? 5}h`
      : pool.resetType === "daily"
        ? "每日"
        : pool.resetType === "monthly_day"
          ? "月度"
          : null);

  return (
    <div className="rounded-lg border border-transparent hover:border-[var(--border)] transition-colors">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={`${pace.tooltip} · 点击快速校准`}
        aria-expanded={open}
        className={cn(
          "flex min-h-[42px] sm:min-h-[32px] w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left transition-colors cursor-pointer",
          open
            ? "bg-[var(--muted)]"
            : "hover:bg-[var(--muted)]/70",
        )}
      >
        {/* Left: Sync Status Dot + Name + Window Pill + Optional Highlight */}
        <div className="flex min-w-0 w-[156px] sm:w-[184px] shrink-0 items-center gap-1.5">
          {accountInfo ? (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: accountInfo.colorTag || "#3B82F6" }}
              aria-hidden="true"
            />
          ) : null}
          <span
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              pool.lastUpdatedBy === "api"
                ? "bg-emerald-500"
                : "border border-zinc-400/70 dark:border-zinc-500/70",
            )}
            title={
              pool.lastUpdatedBy === "api"
                ? "真实实时采集数据"
                : "手动或预设估算值（尚未自动采集）"
            }
            aria-hidden="true"
          />
          <span className="truncate text-xs font-medium text-[var(--foreground)]">
            {displayLabel}
          </span>
          {windowBadge ? (
            <span className="shrink-0 rounded bg-[var(--muted)] px-1 py-0.2 text-[10px] font-medium text-[var(--muted-foreground)]">
              {windowBadge}
            </span>
          ) : null}
          {highlightBadge === "expiring" ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              <Flame className="h-2.5 w-2.5" />
              优先用
            </span>
          ) : highlightBadge === "recommended" ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-blue-500/15 px-1 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
              <Sparkles className="h-2.5 w-2.5" />
              推荐
            </span>
          ) : null}
        </div>

        {/* Center: Slim Progress Bar + Overburn Band + Pace Tick */}
        <div className="relative h-1.5 flex-1 min-w-[60px] overflow-visible rounded-full bg-slate-200 dark:bg-slate-800">
          <div
            className={cn("h-full rounded-full transition-all duration-300", fillColor)}
            style={{ width: `${pace.remainingPct}%` }}
          />
          {pace.state === "overburning" && pace.expectedRemainingPct !== null ? (
            <div
              className="pointer-events-none absolute top-0 bottom-0 rounded-r-full bg-rose-500/45"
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
              className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[2px] rounded-full bg-slate-900/80 dark:bg-white/90"
              style={{ left: `calc(${pace.expectedRemainingPct}% - 1px)` }}
            />
          ) : null}
        </div>

        {/* Right: Remaining % or Balance + Compact Countdown */}
        <div className="flex shrink-0 items-center justify-end gap-2 text-xs tabular-nums">
          <span className={cn("font-semibold", valueColor)}>
            {pool.mode === "numeric"
              ? formatCompactBalance(pool)
              : `${pace.remainingPct}%`}
          </span>
          <span className="w-[46px] text-right text-[11px] text-[var(--muted-foreground)]">
            {compactCountdown ? `↻${compactCountdown}` : "—"}
          </span>
        </div>
      </button>

      {/* Lightweight Inline Calibration Popover */}
      {open ? (
        <div className="mt-1 space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-xs shadow-md">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-semibold text-[var(--foreground)]">
                {pool.name} · 剩余比例（Remaining %）：{pace.remainingPct}%
              </div>
              {pace.expectedRemainingPct !== null ? (
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  按当前剩余时间参考应剩 {pace.expectedRemainingPct}%
                  {pace.state === "overburning"
                    ? " · 消耗偏快，注意限流风险"
                    : pace.state === "surplus"
                      ? " · 余量充裕，可优先消耗"
                      : " · 节奏平稳"}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭校准面板"
              className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {pool.mode === "status" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {PRESET_PERCENTAGES.map((preset) => {
                  const isActive =
                    (pool.status ?? "full") === preset.status &&
                    pace.remainingPct === preset.pct;
                  return (
                    <button
                      key={preset.status}
                      type="button"
                      onClick={() => onStatusChange(pool, preset.status)}
                      className={cn(
                        "min-h-[40px] sm:min-h-[30px] rounded-md border px-2 text-xs transition-colors cursor-pointer",
                        isActive
                          ? preset.activeClass
                          : "border-[var(--border)] bg-[var(--muted)]/40 text-[var(--foreground)] hover:bg-[var(--muted)]",
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  精确剩余比例
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Number(pctDraft) || 0}
                  onChange={(e) => setPctDraft(e.target.value)}
                  className="flex-1 accent-blue-600"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={pctDraft}
                  onChange={(e) => setPctDraft(e.target.value)}
                  className="min-h-[36px] sm:min-h-[28px] w-16 rounded border border-[var(--border)] bg-[var(--background)] px-2 text-right text-xs tabular-nums"
                />
                <span className="text-xs">%</span>
                <button
                  type="button"
                  onClick={() =>
                    onSetPercentage(pool, Math.max(0, Math.min(100, Number(pctDraft) || 0)))
                  }
                  className="min-h-[40px] sm:min-h-[28px] rounded bg-slate-900 px-2.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
                >
                  应用
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  剩余数值
                </span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={remDraft}
                  onChange={(e) => setRemDraft(e.target.value)}
                  className="min-h-[40px] sm:min-h-[28px] w-28 rounded border border-[var(--border)] bg-[var(--background)] px-2 text-right text-xs font-semibold tabular-nums"
                />
                <span className="text-xs text-[var(--muted-foreground)]">
                  / {isUsd ? `$${formatNumberCompact(total)}` : `${formatNumberCompact(total)} ${unit}`.trim()}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const num = Number(remDraft);
                    if (Number.isFinite(num) && num >= 0) {
                      onSetRemaining(pool, num);
                    }
                  }}
                  className="min-h-[40px] sm:min-h-[28px] rounded bg-slate-900 px-2.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
                >
                  保存余量
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  快捷扣减：
                </span>
                <button
                  type="button"
                  disabled={remaining <= 0}
                  onClick={() => onQuickDecrement(pool, primaryStep)}
                  className="min-h-[40px] sm:min-h-[28px] rounded-md border border-[var(--border)] bg-[var(--muted)]/60 px-2.5 font-medium hover:bg-[var(--muted)] disabled:opacity-40 cursor-pointer"
                >
                  {formatStepLabel(primaryStep)}
                </button>
                {secondaryStep ? (
                  <button
                    type="button"
                    disabled={remaining <= 0}
                    onClick={() => onQuickDecrement(pool, secondaryStep)}
                    className="min-h-[40px] sm:min-h-[28px] rounded-md border border-[var(--border)] bg-[var(--muted)]/60 px-2.5 font-medium hover:bg-[var(--muted)] disabled:opacity-40 cursor-pointer"
                  >
                    {formatStepLabel(secondaryStep)}
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {/* Reset / Cooldown Time Micro-Adjustment */}
          <div className="space-y-1.5 border-t border-dashed border-[var(--border)] pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                <Clock3 className="h-3 w-3" />
                重置调时：
              </span>
              <button
                type="button"
                onClick={() =>
                  void onUpdatePool(pool, {
                    nextResetAt: new Date(Date.now() + 60_000).toISOString(),
                  })
                }
                className="min-h-[40px] sm:min-h-[26px] rounded border border-blue-500/40 bg-blue-500/10 px-2 font-medium text-blue-700 hover:bg-blue-500/20 dark:text-blue-300 cursor-pointer"
              >
                1分钟后
              </button>
              {[
                { label: "+1h", minutes: 60 },
                { label: "+3h", minutes: 180 },
                { label: "+5h", minutes: 300 },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() =>
                    void onUpdatePool(pool, { adjustMinutes: item.minutes })
                  }
                  className="min-h-[40px] sm:min-h-[26px] rounded border border-[var(--border)] bg-[var(--muted)]/60 px-2 font-medium hover:bg-[var(--muted)] cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
              {pool.nextResetAt ? (
                <button
                  type="button"
                  onClick={() => void onUpdatePool(pool, { nextResetAt: null })}
                  className="min-h-[40px] sm:min-h-[26px] rounded border border-rose-500/30 px-2 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                >
                  清除倒计时
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="datetime-local"
                value={customDateTime}
                onChange={(e) => setCustomDateTime(e.target.value)}
                className="min-h-[40px] sm:min-h-[28px] min-w-[160px] flex-1 rounded border border-[var(--border)] bg-[var(--background)] px-2 text-xs"
              />
              <button
                type="button"
                onClick={handleSnapToToday}
                className="min-h-[40px] sm:min-h-[28px] rounded border border-[var(--border)] bg-[var(--muted)]/60 px-2.5 font-medium hover:bg-[var(--muted)] cursor-pointer"
              >
                设为今日
              </button>
              <button
                type="button"
                onClick={handleApplyCustomTime}
                className="min-h-[40px] sm:min-h-[28px] rounded bg-slate-900 px-2.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
              >
                应用时间
              </button>
            </div>

            {previewInfo ? (
              <div
                className={cn(
                  "text-[11px]",
                  previewInfo.isLaterDay
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-[var(--muted-foreground)]",
                )}
              >
                {previewInfo.isLaterDay
                  ? `注意：已选日期为次日/后续日期（${previewInfo.label}），如需今天请点「设为今日」`
                  : `预览：${previewInfo.label}`}
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border)] pt-1.5 text-[11px] text-[var(--muted-foreground)]">
            <span>
              更新来源：{formatUpdateSource(pool.lastUpdatedBy)}
              {pool.nextResetAt
                ? ` · ${formatCountdown(pool.nextResetAt, now)}`
                : ""}
            </span>
            <span>{formatShortTime(pool.updatedAt)}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
