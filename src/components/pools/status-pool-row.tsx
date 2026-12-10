"use client";

import * as React from "react";
import { Clock3, X } from "lucide-react";
import {
  cn,
  formatCountdown,
  formatShortTime,
  formatUpdateSource,
  QUOTA_STATUS_META,
} from "@/lib/utils";
import type { QuotaPoolDto, QuotaStatus } from "@/types/quota";

const STATUS_ORDER: QuotaStatus[] = ["full", "half", "low", "limited"];

function toLocalDateTimeInputValue(iso: string | null, fallbackHours = 1): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + fallbackHours * 3_600_000);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface PoolUpdatePayload {
  status?: QuotaStatus;
  nextResetAt?: string | null;
  adjustMinutes?: number;
}

interface StatusPoolRowProps {
  pool: QuotaPoolDto;
  now: Date;
  onStatusChange: (pool: QuotaPoolDto, nextStatus: QuotaStatus) => void;
  onUpdatePool: (pool: QuotaPoolDto, patch: PoolUpdatePayload) => Promise<void> | void;
}

export function StatusPoolRow({
  pool,
  now,
  onStatusChange,
  onUpdatePool,
}: StatusPoolRowProps) {
  const currentStatus: QuotaStatus = pool.status ?? "full";
  const countdown = formatCountdown(pool.nextResetAt, now);
  const statusMeta = QUOTA_STATUS_META[currentStatus];

  const [showAdjust, setShowAdjust] = React.useState(false);
  const [customDateTime, setCustomDateTime] = React.useState(() =>
    toLocalDateTimeInputValue(pool.nextResetAt, pool.cooldownHours ?? 5),
  );

  React.useEffect(() => {
    if (showAdjust) {
      setCustomDateTime(
        toLocalDateTimeInputValue(pool.nextResetAt, pool.cooldownHours ?? 5),
      );
    }
  }, [pool.nextResetAt, pool.cooldownHours, showAdjust]);

  const handlePillClick = (statusKey: QuotaStatus) => {
    onStatusChange(pool, statusKey);
    if (statusKey === "limited") {
      setShowAdjust(true);
    } else if (statusKey === "full" && pool.resetType === "rolling_cooldown") {
      setShowAdjust(false);
    }
  };

  const handleApplyCustomTime = () => {
    if (!customDateTime) return;
    const parsed = new Date(customDateTime);
    if (Number.isNaN(parsed.getTime())) return;
    void onUpdatePool(pool, { nextResetAt: parsed.toISOString() });
    setShowAdjust(false);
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

  return (
    <div
      className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/40 px-3 py-2.5"
      title={`最后更新：${formatUpdateSource(pool.lastUpdatedBy)} (${formatShortTime(pool.updatedAt)})`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn("h-2 w-2 shrink-0 rounded-full", statusMeta.dotClass)}
            aria-hidden="true"
          />
          <span className="truncate text-sm font-medium text-[var(--foreground)]">
            {pool.name}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowAdjust((prev) => !prev)}
          title="点击微调解封/重置时间"
          className={cn(
            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors cursor-pointer",
            countdown
              ? "bg-slate-200/80 font-medium text-slate-700 hover:bg-slate-300/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              : "text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
          )}
        >
          <Clock3 className="h-3 w-3" />
          <span>{countdown ?? "调时"}</span>
        </button>
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5">
        {STATUS_ORDER.map((statusKey) => {
          const meta = QUOTA_STATUS_META[statusKey];
          const isActive = currentStatus === statusKey;

          return (
            <button
              key={statusKey}
              type="button"
              onClick={() => handlePillClick(statusKey)}
              className={cn(
                "min-h-[40px] sm:min-h-[28px] rounded-md border px-1.5 text-xs transition-all cursor-pointer",
                isActive
                  ? meta.activeClass
                  : "border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
              )}
            >
              {meta.shortLabel}
            </button>
          );
        })}
      </div>

      {showAdjust ? (
        <div className="mt-2 space-y-2 rounded-md border border-[var(--border)] bg-[var(--card)] p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--foreground)]">
              微调重置 / 解封时间
            </span>
            <button
              type="button"
              onClick={() => setShowAdjust(false)}
              aria-label="关闭时间微调"
              className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void onUpdatePool(pool, {
                  nextResetAt: new Date(Date.now() + 60_000).toISOString(),
                });
                setShowAdjust(false);
              }}
              className="min-h-[36px] sm:min-h-[26px] rounded border border-blue-500/40 bg-blue-500/10 px-2.5 font-medium text-blue-700 hover:bg-blue-500/20 dark:text-blue-300 cursor-pointer"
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
                className="min-h-[36px] sm:min-h-[26px] rounded border border-[var(--border)] bg-[var(--muted)]/60 px-2.5 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            {pool.nextResetAt ? (
              <button
                type="button"
                onClick={() => {
                  void onUpdatePool(pool, { nextResetAt: null });
                  setShowAdjust(false);
                }}
                className="min-h-[36px] sm:min-h-[26px] rounded border border-rose-500/30 px-2 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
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
              className="min-h-[36px] sm:min-h-[28px] min-w-[160px] flex-1 rounded border border-[var(--border)] bg-[var(--background)] px-2 text-xs text-[var(--foreground)]"
            />
            <button
              type="button"
              onClick={handleSnapToToday}
              className="min-h-[36px] sm:min-h-[28px] rounded border border-[var(--border)] bg-[var(--muted)]/60 px-2.5 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
            >
              设为今日
            </button>
            <button
              type="button"
              onClick={handleApplyCustomTime}
              className="min-h-[36px] sm:min-h-[28px] rounded bg-slate-900 px-2.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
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
      ) : null}

      <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
        <span>更新来源：{formatUpdateSource(pool.lastUpdatedBy)}</span>
        <span>{formatShortTime(pool.updatedAt)}</span>
      </div>
    </div>
  );
}
