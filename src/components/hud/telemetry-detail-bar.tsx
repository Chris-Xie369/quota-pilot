"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock3,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { computePaceInfo } from "@/lib/quota/pace";
import {
  cn,
  formatCountdown,
  formatNumberCompact,
  formatShortTime,
  formatUpdateSource,
} from "@/lib/utils";
import type { AccountDto, QuotaPoolDto, QuotaStatus } from "@/types/quota";
import { parseFiniteNumberInput, type HudHostAdapter } from "./types";

const ACCOUNT_COLOR_SWATCHES = [
  "#06B6D4",
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
];

const STATUS_PRESETS: Array<{
  label: string;
  status: QuotaStatus;
  pct: number;
}> = [
  { label: "满血 100%", status: "full", pct: 100 },
  { label: "半血 50%", status: "half", pct: 50 },
  { label: "紧张 20%", status: "low", pct: 20 },
  { label: "限流 0%", status: "limited", pct: 0 },
];

interface TelemetryDetailBarProps {
  account: AccountDto;
  pool: QuotaPoolDto;
  now: Date;
  isDark: boolean;
  adapter: HudHostAdapter;
  orderedAccountIds: string[];
  accountIndex: number;
  onClose: () => void;
  onNotify: (kind: "info" | "error", text: string) => void;
}

function resolvePaceJudgment(state: string): string {
  switch (state) {
    case "overburning":
      return "消耗偏快（注意限流）";
    case "surplus":
      return "余量充裕（优先消耗）";
    case "on_track":
      return "节奏平稳";
    default:
      return "待同步参考窗口";
  }
}

/**
 * Inline expandable Telemetry Detail Bar showing exact Pace Tick readout,
 * lightweight status/percentage/numeric/reset calibration, and account actions.
 */
export function TelemetryDetailBar({
  account,
  pool,
  now,
  isDark,
  adapter,
  orderedAccountIds,
  accountIndex,
  onClose,
  onNotify,
}: TelemetryDetailBarProps) {
  const isWeb = adapter.mode === "web";
  const pace = computePaceInfo(pool, now);
  const resetCountdown = formatCountdown(pool.nextResetAt, now);

  const [pctDraft, setPctDraft] = React.useState(String(pace.remainingPct));
  const [remDraft, setRemDraft] = React.useState(
    String(pool.remainingValue ?? 0),
  );
  const [nameDraft, setNameDraft] = React.useState(account.name);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [manageOpen, setManageOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setPctDraft(String(pace.remainingPct));
    setRemDraft(String(pool.remainingValue ?? 0));
  }, [pool.id, pace.remainingPct, pool.remainingValue]);

  React.useEffect(() => {
    setNameDraft(account.name);
    setConfirmDelete(false);
  }, [account.id, account.name]);

  const btnHeight = isWeb ? "min-h-[40px] sm:min-h-[28px]" : "min-h-[26px]";

  const runAction = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "更新失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  const handleReorder = (direction: "up" | "down") => {
    if (!adapter.onReorderAccount) return;
    const targetIdx = direction === "up" ? accountIndex - 1 : accountIndex + 1;
    if (targetIdx < 0 || targetIdx >= orderedAccountIds.length) return;
    const nextOrder = [...orderedAccountIds];
    const [moved] = nextOrder.splice(accountIndex, 1);
    nextOrder.splice(targetIdx, 0, moved);
    void runAction(() => adapter.onReorderAccount?.(account, direction, nextOrder));
  };

  const readoutText = pool.mode === "numeric" && !pool.totalValue
    ? pool.remainingValue == null ? "当前余额未知，请刷新或填写余量" : `剩余 ${formatNumberCompact(pool.remainingValue)} ${pool.unit ?? ""} · 总额未知`
    : pace.expectedRemainingPct !== null
      ? `剩余 ${pace.remainingPct}% · 按当前剩余时间参考应剩 ${pace.expectedRemainingPct}% · ${resolvePaceJudgment(pace.state)}`
      : `剩余 ${pace.remainingPct}% · ${resolvePaceJudgment(pace.state)}`;

  const totalValue = pool.totalValue ?? 0;
  const primaryStep = pool.quickStep ?? (pool.unit === "USD" ? 1 : 50);

  return (
    <div
      className="mt-1.5 rounded-lg border px-3 py-2.5 text-[12px] shadow-sm"
      style={{
        backgroundColor: "var(--qp-surface-2)",
        borderColor: "var(--qp-border-strong)",
      }}
    >
      {/* Top readout header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: account.colorTag || "#06B6D4" }}
              aria-hidden="true"
            />
            <span className="font-semibold text-[var(--qp-text)]">
              {account.name} · {pool.name}
            </span>
            <span
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--qp-text-muted)]"
              style={{ backgroundColor: "var(--qp-surface)" }}
            >
              {formatUpdateSource(pool.lastUpdatedBy)}
            </span>
            {resetCountdown ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--qp-text-secondary)] tabular-nums">
                <Clock3 className="h-3 w-3" />
                {resetCountdown} · {formatShortTime(pool.nextResetAt!)}
              </span>
            ) : null}
          </div>

          <p
            className={cn(
              "text-[12px] leading-snug tabular-nums",
              pace.state === "overburning"
                ? isDark
                  ? "text-rose-300"
                  : "text-rose-700"
                : pace.state === "surplus"
                  ? isDark
                    ? "text-emerald-300"
                    : "text-emerald-700"
                  : "text-[var(--qp-text-secondary)]",
            )}
          >
            {readoutText} · 更新于 {formatShortTime(pool.updatedAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="关闭遥测详情"
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-md px-1.5 text-[var(--qp-text-muted)] hover:text-[var(--qp-text)] cursor-pointer",
            isWeb ? "min-h-[40px] min-w-[40px] sm:min-h-[26px] sm:min-w-[26px]" : "h-6 w-6",
          )}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Pool calibration controls */}
      {adapter.onUpdatePool ? (
        <div
          className="mt-2 space-y-2 border-t pt-2"
          style={{ borderColor: "var(--qp-border)" }}
        >
          {pool.mode === "status" ? (
            <>
              <div className="grid grid-cols-4 gap-1.5">
                {STATUS_PRESETS.map((preset) => {
                  const isActive =
                    (pool.status ?? "full") === preset.status &&
                    Math.abs(pace.remainingPct - preset.pct) <= 5;
                  return (
                    <button
                      key={preset.status}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          adapter.onUpdatePool?.(pool, {
                            status: preset.status,
                            percentage: preset.pct,
                          }),
                        )
                      }
                      className={cn(
                        "rounded-md border px-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50",
                        btnHeight,
                        isActive
                          ? "border-[var(--qp-accent)] bg-[var(--qp-accent-soft)] text-[var(--qp-accent)] font-semibold"
                          : "border-[var(--qp-border)] bg-[var(--qp-surface)] text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)]",
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[var(--qp-text-muted)]">
                  校准百分比
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={pctDraft}
                  onChange={(e) => setPctDraft(e.target.value)}
                  className={cn(
                    "w-16 rounded-md border px-2 text-right text-[12px] font-medium tabular-nums text-[var(--qp-text)]",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface)",
                    borderColor: "var(--qp-border-strong)",
                  }}
                />
                <span className="text-[12px] text-[var(--qp-text-muted)]">%</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const parsed = parseFiniteNumberInput(pctDraft, {
                      min: 0,
                      max: 100,
                      round: true,
                    });
                    if (parsed === null) {
                      onNotify("error", "请输入 0–100 的有效百分比");
                      return;
                    }
                    void runAction(() =>
                      adapter.onUpdatePool?.(pool, { percentage: parsed }),
                    );
                  }}
                  className={cn(
                    "rounded-md bg-[var(--qp-accent)] px-2.5 text-[12px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                >
                  应用
                </button>

                <div className="ml-auto flex items-center gap-1">
                  {[-30, 30, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          adapter.onUpdatePool?.(pool, { adjustMinutes: mins }),
                        )
                      }
                      className={cn(
                        "rounded-md border px-2 text-[11px] text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] tabular-nums cursor-pointer disabled:opacity-50",
                        btnHeight,
                      )}
                      style={{
                        backgroundColor: "var(--qp-surface)",
                        borderColor: "var(--qp-border)",
                      }}
                    >
                      {mins > 0 ? `+${mins}m` : `${mins}m`}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--qp-text-muted)]">
                剩余数值
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={remDraft}
                onChange={(e) => setRemDraft(e.target.value)}
                className={cn(
                  "w-24 rounded-md border px-2 text-right text-[12px] font-semibold tabular-nums text-[var(--qp-text)]",
                  btnHeight,
                )}
                style={{
                  backgroundColor: "var(--qp-surface)",
                  borderColor: "var(--qp-border-strong)",
                }}
              />
              {totalValue > 0 ? (
                <span className="text-[11px] text-[var(--qp-text-muted)] tabular-nums">
                  / {formatNumberCompact(totalValue)} {pool.unit ?? ""}
                </span>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const val = parseFiniteNumberInput(remDraft, { min: 0 });
                  if (val === null) {
                    onNotify("error", "请输入有效的非负数值");
                    return;
                  }
                  void runAction(() =>
                    adapter.onUpdatePool?.(pool, { remainingValue: val }),
                  );
                }}
                className={cn(
                  "rounded-md bg-[var(--qp-accent)] px-2.5 text-[12px] font-semibold text-slate-950 hover:opacity-90 cursor-pointer disabled:opacity-50",
                  btnHeight,
                )}
              >
                保存余量
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(() =>
                    adapter.onUpdatePool?.(pool, { delta: -primaryStep }),
                  )
                }
                className={cn(
                  "rounded-md border px-2 text-[11px] font-medium tabular-nums text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
                  btnHeight,
                )}
                style={{
                  backgroundColor: "var(--qp-surface)",
                  borderColor: "var(--qp-border)",
                }}
              >
                -{formatNumberCompact(primaryStep)}
              </button>
              {totalValue > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(() =>
                      adapter.onUpdatePool?.(pool, {
                        remainingValue: totalValue,
                        percentage: 100,
                      }),
                    )
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 text-[11px] text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] cursor-pointer disabled:opacity-50",
                    btnHeight,
                  )}
                  style={{
                    backgroundColor: "var(--qp-surface)",
                    borderColor: "var(--qp-border)",
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>回满</span>
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {adapter.onUpdatePool && (
        <form className="mt-2 flex flex-wrap items-center gap-1.5" onSubmit={e => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("time") || "");
          if (value && Date.parse(value) <= Date.now()) return onNotify("error", "请选择未来的刷新时间");
          void runAction(() => adapter.onUpdatePool?.(pool, { nextResetAt: value ? new Date(value).toISOString() : null }));
        }}>
          <label className="flex flex-wrap items-center gap-1">下次刷新
            <input type="datetime-local" name="time" key={pool.id + pool.nextResetAt}
              defaultValue={pool.nextResetAt ? new Date(Date.parse(pool.nextResetAt) - new Date(pool.nextResetAt).getTimezoneOffset() * 60000).toISOString().slice(0,16) : ""}
              className={cn("min-w-0 rounded border border-[var(--qp-border)] bg-[var(--qp-surface)] px-1", btnHeight)} />
          </label>
          <button className={cn("cursor-pointer px-2 font-medium text-[var(--qp-accent)]",btnHeight)} disabled={busy} type="submit">保存时间</button>
        </form>
      )}
      {/* Account lightweight management bar */}
      {(adapter.onRenameAccount ||
        adapter.onReorderAccount ||
        adapter.onDeleteAccount) ? (
        <div
          className="mt-2 border-t pt-2"
          style={{ borderColor: "var(--qp-border)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setManageOpen((prev) => !prev)}
              className={cn(
                "rounded-md px-2 text-[11px] font-medium text-[var(--qp-text-muted)] hover:text-[var(--qp-text)] cursor-pointer",
                btnHeight,
              )}
            >
              {manageOpen ? "收起账号管理" : "账号管理（改名 · 色标 · 排序 · 删除）"}
            </button>

            <div className="flex items-center gap-1">
              {adapter.onReorderAccount ? (
                <>
                  <button
                    type="button"
                    disabled={busy || accountIndex <= 0}
                    onClick={() => handleReorder("up")}
                    aria-label="上移账号"
                    title="上移账号"
                    className={cn(
                      "inline-flex items-center justify-center rounded-md border px-2 text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] disabled:opacity-40 cursor-pointer",
                      btnHeight,
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface)",
                      borderColor: "var(--qp-border)",
                    }}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={
                      busy || accountIndex >= orderedAccountIds.length - 1
                    }
                    onClick={() => handleReorder("down")}
                    aria-label="下移账号"
                    title="下移账号"
                    className={cn(
                      "inline-flex items-center justify-center rounded-md border px-2 text-[var(--qp-text-secondary)] hover:text-[var(--qp-text)] disabled:opacity-40 cursor-pointer",
                      btnHeight,
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface)",
                      borderColor: "var(--qp-border)",
                    }}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {manageOpen ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {adapter.onRenameAccount ? (
                <>
                  <input
                    type="text"
                    value={nameDraft}
                    maxLength={60}
                    onChange={(e) => setNameDraft(e.target.value)}
                    aria-label="账号别名"
                    className={cn(
                      "min-w-[120px] flex-1 rounded-md border px-2 text-[12px] text-[var(--qp-text)]",
                      btnHeight,
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface)",
                      borderColor: "var(--qp-border-strong)",
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy || !nameDraft.trim()}
                    onClick={() =>
                      void runAction(() =>
                        adapter.onRenameAccount?.(account, {
                          name: nameDraft.trim(),
                        }),
                      )
                    }
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 text-[11px] font-medium text-[var(--qp-text)] hover:border-[var(--qp-accent)] cursor-pointer disabled:opacity-50",
                      btnHeight,
                    )}
                    style={{
                      backgroundColor: "var(--qp-surface)",
                      borderColor: "var(--qp-border)",
                    }}
                  >
                    <Check className="h-3 w-3" />
                    <span>保存名称</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {ACCOUNT_COLOR_SWATCHES.map((swatch) => {
                      const active =
                        account.colorTag.toLowerCase() === swatch.toLowerCase();
                      return (
                        <button
                          key={swatch}
                          type="button"
                          disabled={busy}
                          aria-label={`选择色标 ${swatch}`}
                          onClick={() =>
                            void runAction(() =>
                              adapter.onRenameAccount?.(account, {
                                colorTag: swatch,
                              }),
                            )
                          }
                          className={cn(
                            "flex items-center justify-center rounded-full border transition-transform cursor-pointer",
                            isWeb ? "h-10 w-10 sm:h-7 sm:w-7" : "h-5 w-5",
                            active ? "scale-110 ring-2 ring-[var(--qp-accent)]" : "",
                          )}
                          style={{
                            backgroundColor: swatch,
                            borderColor: "var(--qp-surface)",
                          }}
                        />
                      );
                    })}
                  </div>
                </>
              ) : null}

              {adapter.onDeleteAccount ? (
                confirmDelete ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() => adapter.onDeleteAccount?.(account))
                      }
                      className={cn(
                        "rounded-md bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500 cursor-pointer disabled:opacity-50",
                        btnHeight,
                      )}
                    >
                      确认删除
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDelete(false)}
                      className={cn(
                        "rounded-md border px-2 text-[11px] text-[var(--qp-text-secondary)] cursor-pointer",
                        btnHeight,
                      )}
                      style={{
                        backgroundColor: "var(--qp-surface)",
                        borderColor: "var(--qp-border)",
                      }}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border border-rose-500/35 px-2 text-[11px] font-medium text-rose-400 hover:bg-rose-500/15 cursor-pointer",
                      btnHeight,
                    )}
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>删除账号</span>
                  </button>
                )
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
