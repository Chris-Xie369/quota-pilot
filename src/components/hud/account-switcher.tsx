"use client";

import * as React from "react";
import { Check, ChevronDown, Plus, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AccountDto } from "@/types/quota";
import {
  getAccountConnectionState,
  getAccountSwitcherSummary,
  resolveRecommendedSpareAccountId,
  sortAccountsForSwitcher,
  type DesktopBridgeStatus,
} from "./types";

interface AccountSwitcherProps {
  accounts: AccountDto[];
  activeAccount: AccountDto | null;
  bridgeStatus?: DesktopBridgeStatus;
  now: Date;
  isWeb: boolean;
  isDark: boolean;
  onSelectAccount: (accountId: string) => void;
  onAddAccount: () => void;
  onManageAccount: (accountId: string) => void;
}

function displayAccountLabel(account: AccountDto): string {
  if (account.emailHint && account.name === account.emailHint.split("@")[0]) {
    return account.emailHint;
  }
  return account.name;
}

export function AccountSwitcher({
  accounts,
  activeAccount,
  bridgeStatus,
  now,
  isWeb,
  isDark,
  onSelectAccount,
  onAddAccount,
  onManageAccount,
}: AccountSwitcherProps) {
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const sorted = React.useMemo(
    () => sortAccountsForSwitcher(accounts, bridgeStatus),
    [accounts, bridgeStatus],
  );
  const recommendedSpareId = React.useMemo(
    () => resolveRecommendedSpareAccountId(sorted, bridgeStatus, now),
    [sorted, bridgeStatus, now],
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  if (!activeAccount) {
    return (
      <button
        type="button"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={onAddAccount}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors cursor-pointer",
          isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[28px]",
          "border-[var(--qp-border-strong)] bg-[var(--qp-surface)] text-[var(--qp-text)] hover:border-[var(--qp-accent)]",
        )}
      >
        <Plus className="h-3.5 w-3.5 text-[var(--qp-accent)]" />
        <span>添加账号</span>
      </button>
    );
  }

  const activeConnection = getAccountConnectionState(activeAccount, bridgeStatus);

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => e.stopPropagation()}
      className="relative min-w-0"
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="切换账号"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 text-left text-[12px] font-medium transition-colors cursor-pointer",
          isWeb ? "min-h-[40px] sm:min-h-[28px]" : "h-[28px]",
          open
            ? "border-[var(--qp-accent)] bg-[var(--qp-surface-2)] text-[var(--qp-text)]"
            : "border-[var(--qp-border)] bg-[var(--qp-surface)] text-[var(--qp-text)] hover:border-[var(--qp-border-strong)]",
        )}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: activeAccount.colorTag || "#06B6D4" }}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate font-semibold">
          {displayAccountLabel(activeAccount)}
        </span>

        {activeConnection.state === "cli_live" ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-semibold",
              isDark
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-emerald-500/15 text-emerald-700",
            )}
          >
            CLI
          </span>
        ) : activeConnection.state === "pending" ? (
          <span className="shrink-0 rounded-full bg-[var(--qp-surface-2)] px-1.5 py-[1px] text-[10px] text-[var(--qp-text-muted)]">
            待同步
          </span>
        ) : activeConnection.state === "needs_login" ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-medium",
              isDark
                ? "bg-amber-500/15 text-amber-300"
                : "bg-amber-500/15 text-amber-700",
            )}
          >
            需重登
          </span>
        ) : null}

        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-[var(--qp-text-muted)] transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="已添加账号列表"
          className="absolute left-0 top-full z-50 mt-1.5 w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-xl border shadow-xl"
          style={{
            backgroundColor: "var(--qp-surface)",
            borderColor: "var(--qp-border-strong)",
          }}
        >
          <div className="max-h-[260px] space-y-0.5 overflow-y-auto p-1.5">
            {sorted.map((account) => {
              const selected = account.id === activeAccount.id;
              const conn = getAccountConnectionState(account, bridgeStatus);
              const summary = getAccountSwitcherSummary(
                account,
                bridgeStatus,
                now,
                recommendedSpareId,
              );
              const mainLabel = displayAccountLabel(account);
              const subEmail =
                account.emailHint && account.emailHint !== mainLabel
                  ? account.emailHint
                  : null;

              return (
                <button
                  key={account.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    setOpen(false);
                    if (account.id !== activeAccount.id) {
                      onSelectAccount(account.id);
                    }
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors cursor-pointer",
                    isWeb ? "min-h-[42px] py-1.5" : "py-1.5",
                    selected
                      ? "bg-[var(--qp-accent-soft)] text-[var(--qp-text)]"
                      : "text-[var(--qp-text)] hover:bg-[var(--qp-surface-2)]",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: account.colorTag || "#06B6D4" }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-semibold">
                        {mainLabel}
                      </div>
                      {subEmail ? (
                        <div className="truncate text-[11px] text-[var(--qp-text-muted)]">
                          {subEmail}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {summary.isRecommended ? (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-[1px] text-[10px] font-semibold",
                          isDark
                            ? "bg-cyan-500/20 text-cyan-300"
                            : "bg-cyan-500/15 text-cyan-700",
                        )}
                      >
                        推荐
                      </span>
                    ) : summary.agAutoReset && conn.state !== "cli_live" ? (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-[1px] text-[10px] font-medium",
                          isDark
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-emerald-500/12 text-emerald-700",
                        )}
                      >
                        已复位
                      </span>
                    ) : null}

                    {summary.bottleneckPct !== null ? (
                      <span className="text-[11px] font-semibold tabular-nums text-[var(--qp-text-secondary)]">
                        {summary.bottleneckPct}%
                      </span>
                    ) : null}

                    <span
                      className={cn(
                        "rounded-full px-1.5 py-[1px] text-[10px] font-medium",
                        conn.state === "cli_live"
                          ? isDark
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-emerald-500/15 text-emerald-700"
                          : conn.state === "needs_login"
                            ? isDark
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-amber-500/15 text-amber-700"
                            : conn.state === "synced"
                              ? "bg-[var(--qp-surface-2)] text-[var(--qp-text-secondary)]"
                              : "bg-[var(--qp-surface-2)] text-[var(--qp-text-muted)]",
                      )}
                    >
                      {conn.label}
                    </span>

                    <Check
                      className={cn(
                        "h-3.5 w-3.5 text-[var(--qp-accent)]",
                        selected ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className="flex items-center justify-between gap-1 border-t p-1.5"
            style={{
              backgroundColor: "var(--qp-chrome)",
              borderColor: "var(--qp-border)",
            }}
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onAddAccount();
              }}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-[var(--qp-accent)] hover:bg-[var(--qp-surface-2)] cursor-pointer",
                isWeb ? "min-h-[40px] sm:min-h-[30px]" : "h-[28px]",
              )}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加账号</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onManageAccount(activeAccount.id);
              }}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-[var(--qp-text-secondary)] hover:bg-[var(--qp-surface-2)] hover:text-[var(--qp-text)] cursor-pointer",
                isWeb ? "min-h-[40px] sm:min-h-[30px]" : "h-[28px]",
              )}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>管理当前账号</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
