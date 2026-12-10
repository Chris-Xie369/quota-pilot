"use client";

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AlertItem } from "@/types/quota";

interface AlertBannerProps {
  alerts: AlertItem[];
  onDismiss: (alert: AlertItem) => void;
}

export function AlertBanner({ alerts, onDismiss }: AlertBannerProps) {
  const [mobileExpanded, setMobileExpanded] = React.useState(false);

  if (alerts.length === 0) return null;

  const hasDanger = alerts.some((a) => a.severity === "danger");

  const renderAlertRow = (alert: AlertItem) => {
    const isDanger = alert.severity === "danger";
    return (
      <div
        key={alert.id}
        className={cn(
          "flex flex-col gap-2 rounded-xl border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between",
          isDanger
            ? "border-rose-500/40 bg-rose-500/10 text-rose-950 dark:text-rose-100"
            : "border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100",
        )}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0",
              isDanger
                ? "text-rose-600 dark:text-rose-400"
                : "text-amber-600 dark:text-amber-400",
            )}
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold sm:text-sm">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: alert.colorTag || "#3B82F6" }}
                aria-hidden="true"
              />
              <span>{alert.title}</span>
            </div>
            <p className="text-xs opacity-85">{alert.detail}</p>
            {alert.ecosystemTags && alert.ecosystemTags.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {alert.ecosystemTags.map((tag) => (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="border-current/20 bg-white/40 text-[11px] text-current dark:bg-black/20"
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onDismiss(alert)}
          className="inline-flex min-h-[40px] sm:min-h-[28px] shrink-0 items-center justify-center gap-1 self-end rounded-lg border border-current/25 bg-white/60 px-2.5 text-xs font-medium text-current transition-colors hover:bg-white/90 sm:self-center dark:bg-black/25 dark:hover:bg-black/40 cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" />
          <span>{alert.kind === "billing_due" ? "本期已处理" : "本月已忽略"}</span>
        </button>
      </div>
    );
  };

  return (
    <section aria-label="防浪费与扣费预警" className="space-y-2">
      {/* 手机端折叠单行摘要 */}
      <div className="sm:hidden">
        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          className={cn(
            "flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold cursor-pointer",
            hasDanger
              ? "border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-100"
              : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100",
          )}
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {alerts.length} 条防浪费 / 扣费预警 ·{" "}
              {mobileExpanded ? "点击收起" : "点击展开"}
            </span>
          </span>
          {mobileExpanded ? (
            <ChevronUp className="h-4 w-4 shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" />
          )}
        </button>

        {mobileExpanded ? (
          <div className="mt-2 space-y-2">{alerts.map(renderAlertRow)}</div>
        ) : null}
      </div>

      {/* 桌面端完整展示 */}
      <div className="hidden space-y-2 sm:block">
        {alerts.map(renderAlertRow)}
      </div>
    </section>
  );
}
