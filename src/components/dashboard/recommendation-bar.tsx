"use client";

import { Clock3, Flame, Laptop, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn, formatCountdown, QUOTA_STATUS_META } from "@/lib/utils";
import type { RecommendationItem } from "@/types/quota";

function formatClockTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:--";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface RecommendationBarProps {
  items: RecommendationItem[];
  now: Date;
}

export function RecommendationBar({ items, now }: RecommendationBarProps) {
  if (items.length === 0) return null;

  const gridColsClass =
    items.length === 1
      ? "md:grid-cols-1"
      : items.length === 2
        ? "md:grid-cols-2"
        : "md:grid-cols-2 lg:grid-cols-3";

  return (
    <section aria-label="现在该用哪个号" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--foreground)]">
          <Sparkles className="h-4 w-4 text-blue-500" />
          <h2>现在该用哪个号</h2>
        </div>
        <span className="text-xs text-[var(--muted-foreground)]">
          防浪费即将重置优先 · 否则按余量满血推荐
        </span>
      </div>

      <div className={cn("grid grid-cols-1 gap-3", gridColsClass)}>
        {items.map((item) => {
          if (item.best) {
            const best = item.best;
            const statusMeta = best.status
              ? QUOTA_STATUS_META[best.status]
              : QUOTA_STATUS_META.full;
            const countdown = formatCountdown(best.nextResetAt, now);

            return (
              <div
                key={item.sceneKey}
                className={cn(
                  "rounded-xl border bg-[var(--card)] p-3.5 shadow-sm transition-colors",
                  best.expiringSoon
                    ? "border-amber-500/45 bg-amber-500/5"
                    : "border-[var(--border)]",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-[var(--muted-foreground)]">
                    {item.sceneLabel}
                  </span>
                  {best.expiringSoon ? (
                    <Badge className="border-amber-500/40 bg-amber-500/15 text-[11px] text-amber-700 dark:text-amber-300">
                      <Flame className="h-3 w-3" />
                      即将重置 · 优先用
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className={cn("text-[11px]", statusMeta.activeClass)}
                    >
                      {statusMeta.label}
                    </Badge>
                  )}
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: best.colorTag || "#3B82F6" }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-base font-bold text-[var(--foreground)]">
                    {best.accountName}
                  </span>
                  {best.expiringSoon ? (
                    <Badge
                      variant="outline"
                      className={cn("text-[11px]", statusMeta.activeClass)}
                    >
                      {statusMeta.label}
                    </Badge>
                  ) : null}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                  {best.chromeProfile ? (
                    <span className="inline-flex items-center gap-1">
                      <Laptop className="h-3.5 w-3.5" />
                      {best.chromeProfile}
                    </span>
                  ) : (
                    <span>推荐立即可用</span>
                  )}

                  {countdown ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                      <Clock3 className="h-3 w-3" />
                      {countdown}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          }

          const recovery = item.fastestRecovery;
          const remaining = recovery
            ? formatCountdown(recovery.nextResetAt, now, "")
            : null;
          const clock = recovery ? formatClockTime(recovery.nextResetAt) : null;

          return (
            <div
              key={item.sceneKey}
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-rose-800 dark:text-rose-200">
                  {item.sceneLabel}
                </span>
                <Badge className="border-rose-500/40 bg-rose-500/20 text-[11px] text-rose-700 dark:text-rose-300">
                  全员限流
                </Badge>
              </div>

              {recovery ? (
                <div className="mt-2 space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-950 dark:text-rose-100">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: recovery.colorTag || "#EF4444" }}
                      aria-hidden="true"
                    />
                    <span>
                      最快解封：{recovery.accountName}，预计 {clock}（还剩 {remaining}）恢复
                    </span>
                  </div>
                  {recovery.chromeProfile ? (
                    <div className="inline-flex items-center gap-1 text-xs text-rose-800/80 dark:text-rose-200/80">
                      <Laptop className="h-3.5 w-3.5" />
                      {recovery.chromeProfile}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="mt-2 text-sm font-medium text-rose-900 dark:text-rose-200">
                  当前全部限流（未设置解封时间）
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
