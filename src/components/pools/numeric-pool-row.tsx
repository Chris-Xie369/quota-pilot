"use client";

import * as React from "react";
import { CalendarClock, Pencil } from "lucide-react";
import {
  cn,
  formatCountdown,
  formatNumberCompact,
  formatShortTime,
  formatUpdateSource,
} from "@/lib/utils";
import type { QuotaPoolDto } from "@/types/quota";

interface NumericPoolRowProps {
  pool: QuotaPoolDto;
  now: Date;
  onQuickDecrement: (pool: QuotaPoolDto, step: number) => void;
  onSetRemaining: (pool: QuotaPoolDto, remainingValue: number) => void;
}

export function NumericPoolRow({
  pool,
  now,
  onQuickDecrement,
  onSetRemaining,
}: NumericPoolRowProps) {
  const remaining = pool.remainingValue ?? 0;
  const total = pool.totalValue ?? 0;
  const percent =
    total > 0 ? Math.max(0, Math.min(100, Math.round((remaining / total) * 100))) : 0;

  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(String(remaining));
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!editing) {
      setDraft(String(remaining));
    }
  }, [remaining, editing]);

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commitDraft = () => {
    setEditing(false);
    const parsed = Number(draft.trim());
    if (!Number.isFinite(parsed) || parsed < 0) {
      setDraft(String(remaining));
      return;
    }
    const clamped = Math.max(0, parsed);
    if (clamped !== remaining) {
      onSetRemaining(pool, clamped);
    }
  };

  const primaryStep = pool.quickStep ?? 1;
  const secondaryStep = pool.quickStepSecondary;
  const unit = pool.unit ?? "";
  const isUsd = unit.toUpperCase() === "USD";
  const countdown = formatCountdown(
    pool.nextResetAt,
    now,
    pool.resetType === "monthly_day" ? "后清零" : "后重置",
  );

  const barColor =
    percent <= 15
      ? "bg-rose-500"
      : percent <= 40
        ? "bg-amber-500"
        : "bg-emerald-500";

  const formatStepLabel = (step: number) =>
    isUsd ? `-$${formatNumberCompact(step)}` : `-${formatNumberCompact(step)}`;

  return (
    <div
      className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/40 px-3 py-2.5"
      title={`最后更新：${formatUpdateSource(pool.lastUpdatedBy)} (${formatShortTime(pool.updatedAt)})`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="truncate text-sm font-medium text-[var(--foreground)]">
          {pool.name}
        </span>

        {editing ? (
          <div className="flex items-center gap-1">
            {isUsd ? <span className="text-xs font-semibold">$</span> : null}
            <input
              ref={inputRef}
              type="number"
              min={0}
              step="any"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitDraft();
                } else if (e.key === "Escape") {
                  setDraft(String(remaining));
                  setEditing(false);
                }
              }}
              className="w-24 rounded border border-blue-500 bg-[var(--card)] px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums text-[var(--foreground)] focus:outline-none"
            />
            <span className="text-xs text-[var(--muted-foreground)]">
              / {isUsd ? `$${formatNumberCompact(total)}` : `${formatNumberCompact(total)} ${unit}`.trim()}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="点击直接修改剩余数值"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--foreground)] transition-colors hover:bg-[var(--card)] cursor-pointer"
          >
            <span className="underline decoration-dotted decoration-slate-400 underline-offset-4">
              {isUsd ? `$${formatNumberCompact(remaining)}` : formatNumberCompact(remaining)}
            </span>
            <span className="font-normal text-[var(--muted-foreground)]">
              / {isUsd ? `$${formatNumberCompact(total)}` : `${formatNumberCompact(total)} ${unit}`.trim()}
            </span>
            <Pencil className="h-3 w-3 text-[var(--muted-foreground)]" />
          </button>
        )}
      </div>

      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className={cn("h-full rounded-full transition-all duration-300", barColor)}
          style={{ width: `${percent}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
          {countdown ? (
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="h-3.5 w-3.5" />
              {countdown}
            </span>
          ) : (
            <span>手动追踪</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={remaining <= 0}
            onClick={() => onQuickDecrement(pool, primaryStep)}
            className="min-h-[40px] sm:min-h-[28px] rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            {formatStepLabel(primaryStep)}
          </button>
          {secondaryStep ? (
            <button
              type="button"
              disabled={remaining <= 0}
              onClick={() => onQuickDecrement(pool, secondaryStep)}
              className="min-h-[40px] sm:min-h-[28px] rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              {formatStepLabel(secondaryStep)}
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
        <span>更新来源：{formatUpdateSource(pool.lastUpdatedBy)}</span>
        <span>{formatShortTime(pool.updatedAt)}</span>
      </div>
    </div>
  );
}
