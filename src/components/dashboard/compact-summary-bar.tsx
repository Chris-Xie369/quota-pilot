"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Flame,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn, formatCompactCountdown } from "@/lib/utils";
import type { AlertItem, RecommendationItem } from "@/types/quota";

function formatClockTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:--";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface CompactSummaryBarProps {
  alerts: AlertItem[];
  recommendations: RecommendationItem[];
  now: Date;
  onDismissAlert: (alert: AlertItem) => void;
}

export function CompactSummaryBar({
  alerts,
  recommendations,
  now,
  onDismissAlert,
}: CompactSummaryBarProps) {
  const [alertsExpanded, setAlertsExpanded] = React.useState(false);

  const hasDanger = alerts.some((a) => a.severity === "danger");

  const renderAlertItem = (alert: AlertItem) => {
    const isDanger = alert.severity === "danger";
    return (
      <div
        key={alert.id}
        className={cn(
          "flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between",
          isDanger
            ? "border-rose-500/40 bg-rose-500/10 text-rose-950 dark:text-rose-100"
            : "border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100",
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AlertTriangle
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              isDanger
                ? "text-rose-600 dark:text-rose-400"
                : "text-amber-600 dark:text-amber-400",
            )}
          />
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: alert.colorTag || "#3B82F6" }}
          />
          <span className="font-semibold">{alert.title}</span>
          <span className="opacity-80">{alert.detail}</span>
          {alert.ecosystemTags && alert.ecosystemTags.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {alert.ecosystemTags.map((tag) => (
                <Badge
                  key={tag}
                  variant="outline"
                  className="border-current/20 bg-white/40 text-[10px] text-current dark:bg-black/20"
                >
                  {tag}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onDismissAlert(alert)}
          className="inline-flex min-h-[40px] sm:min-h-[26px] shrink-0 items-center justify-center gap-1 self-end rounded-md border border-current/25 bg-white/60 px-2 text-[11px] font-medium text-current hover:bg-white/90 sm:self-center dark:bg-black/25 dark:hover:bg-black/40 cursor-pointer"
        >
          <Check className="h-3 w-3" />
          <span>{alert.kind === "billing_due" ? "本期已处理" : "本月已忽略"}</span>
        </button>
      </div>
    );
  };

  return (
    <section aria-label="顶部决策摘要" className="space-y-2">
      {/* 防浪费 & 扣费预警条（无风险自动隐藏） */}
      {alerts.length > 0 ? (
        <div>
          <button
            type="button"
            onClick={() => setAlertsExpanded((prev) => !prev)}
            className={cn(
              "flex min-h-[44px] sm:min-h-[34px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-1.5 text-left text-xs font-medium cursor-pointer",
              hasDanger
                ? "border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-100"
                : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-semibold">
                {alerts.length} 条防浪费 / 扣费预警：
              </span>
              <span className="hidden truncate opacity-85 sm:inline">
                {alerts[0]?.title}
                {alerts.length > 1 ? ` 等 ${alerts.length} 项` : ""}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] opacity-80">
              <span>{alertsExpanded ? "收起" : "展开处理"}</span>
              {alertsExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          </button>

          {alertsExpanded ? (
            <div className="mt-1.5 space-y-1.5">{alerts.map(renderAlertItem)}</div>
          ) : null}
        </div>
      ) : null}

      {/* 极简一行智能选号推荐条 */}
      {recommendations.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400">
              <Sparkles className="h-3.5 w-3.5" />
              现在用：
            </span>

            {recommendations.map((item) => {
              if (item.best) {
                const best = item.best;
                const resetTxt = formatCompactCountdown(best.nextResetAt, now);
                return (
                  <span
                    key={item.sceneKey}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5",
                      best.expiringSoon
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100"
                        : "border-[var(--border)] bg-[var(--muted)]/50 text-[var(--foreground)]",
                    )}
                  >
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      {item.sceneLabel.replace("Antigravity · ", "AG·")}
                    </span>
                    <span className="text-[var(--muted-foreground)]">→</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: best.colorTag || "#3B82F6" }}
                    />
                    <span className="font-semibold">{best.accountName}</span>
                    {best.chromeProfile ? (
                      <span className="hidden text-[10px] text-[var(--muted-foreground)] md:inline">
                        ({best.chromeProfile})
                      </span>
                    ) : null}
                    <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {best.percentage}%
                    </span>
                    {best.expiringSoon ? (
                      <Flame className="h-3 w-3 text-amber-500" />
                    ) : null}
                    {resetTxt ? (
                      <span className="text-[10px] text-[var(--muted-foreground)]">
                        ↻{resetTxt}
                      </span>
                    ) : null}
                  </span>
                );
              }

              const rec = item.fastestRecovery;
              const recCountdown = rec
                ? formatCompactCountdown(rec.nextResetAt, now)
                : null;
              return (
                <span
                  key={item.sceneKey}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-rose-800 dark:text-rose-200"
                >
                  <span className="opacity-80">
                    {item.sceneLabel.replace("Antigravity · ", "AG·")}
                  </span>
                  <span className="font-semibold">
                    {rec
                      ? `全限流 · 最快 ${rec.accountName} ${formatClockTime(rec.nextResetAt)} (↻${recCountdown})`
                      : "全限流"}
                  </span>
                </span>
              );
            })}
          </div>

          <span className="text-[11px] text-[var(--muted-foreground)]">
            进度条与百分比均为剩余比例 (Remaining %)
          </span>
        </div>
      ) : null}
    </section>
  );
}
