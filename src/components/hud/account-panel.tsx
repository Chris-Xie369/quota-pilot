"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { percentageToStatus } from "@/lib/quota/pace";
import { syncQuotaBatchSchema } from "@/lib/validators";
import type { AccountDto, PlanTier, PoolCategory } from "@/types/quota";
import {
  newAccountEmails,
  sortAccountsForSwitcher,
  type ChromeProfileOption,
  type DesktopBridgeStatus,
  type HudHostAdapter,
  type ManualPoolInput,
} from "./types";

const ACCOUNT_COLOR_SWATCHES = [
  "#06B6D4",
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
];

const choices: Array<[string, string, PoolCategory, string, number?]> = [
  ["ag_gemini", "Antigravity · Gemini", "antigravity", "%", 5],
  ["ag_gemini_weekly", "Antigravity · Gemini 每周", "antigravity", "%", 168],
  ["ag_claude", "Antigravity · Claude", "antigravity", "%", 5],
  ["ag_claude_weekly", "Antigravity · Claude 每周", "antigravity", "%", 168],
  ["gemini_web", "Gemini · 当前", "gemini", "%", 5],
  ["gemini_weekly", "Gemini · 每周", "gemini", "%", 168],
  ["ai_credits", "Google AI 积分", "credits", "Credits"],
  ["flow_credits", "Google Flow", "credits", "Credits"],
  ["colab_cu", "Colab 计算单元", "colab", "CU"],
  ["cloud_credit", "Cloud 赠金", "cloud_credit", "USD"],
  ["api_credit", "API 赠金", "cloud_credit", "USD"],
];

const field =
  "block mt-1 w-full min-w-0 rounded-lg border border-[var(--qp-border-strong)] bg-[var(--qp-surface)] px-2.5 text-[13px] text-[var(--qp-text)] focus:outline-[var(--qp-accent)]";
const button =
  "cursor-pointer rounded-lg border border-[var(--qp-border-strong)] bg-[var(--qp-surface)] px-3 font-medium hover:border-[var(--qp-accent)] disabled:cursor-default disabled:opacity-50";
const primary =
  "cursor-pointer rounded-lg bg-[var(--qp-accent)] px-4 font-semibold text-slate-950 hover:opacity-90 disabled:opacity-50";

interface Props {
  account?: AccountDto;
  accounts: AccountDto[];
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  onManage?: (id: string) => void;
  onClose: (message?: string, focusEmail?: string) => void;
}

function parseTransfer(raw: string) {
  const input = JSON.parse(raw);
  const result = syncQuotaBatchSchema.safeParse(input);
  if (
    !result.success ||
    result.data.source !== "chrome_extension" ||
    result.data.account?.emailHint !== result.data.accountKey ||
    !newAccountEmails(result.data.accountKey, []).length ||
    result.data.syncStatus !== "synced"
  ) {
    throw new Error("请使用 QuotaPilot 扩展的「复制当前页权益」");
  }
  const age = Date.now() - Date.parse(input.capturedAt);
  if (!Number.isFinite(age) || age < -60_000 || age > 15 * 60_000) {
    throw new Error("快照超过 15 分钟，请在用量页重新复制");
  }
  return result.data;
}

export function AccountPanel({
  account,
  accounts,
  adapter,
  bridgeStatus,
  onClose,
}: Props) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [raw, setRaw] = React.useState("");
  const [snapshotRaw, setSnapshotRaw] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<string[] | null>(null);
  const [checked, setChecked] = React.useState<string[]>([]);
  const [chromeProfiles, setChromeProfiles] = React.useState<ChromeProfileOption[]>([]);
  const [profileNotice, setProfileNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [cycle, setCycle] = React.useState(
    account?.expiryDate
      ? "expiry"
      : account?.renewalDate
        ? "renewal"
        : account?.billingDay
          ? "monthly"
          : "none",
  );
  const available = choices.filter(
    ([key]) => !account?.pools.some((p) => p.poolKey === key),
  );
  const [key, setKey] = React.useState(available[0]?.[0]);
  const option = available.find((item) => item[0] === key);
  const isDesktop = adapter.mode === "desktop";

  const snapshotSource = snapshotRaw.trim()
    ? snapshotRaw
    : raw.trimStart().startsWith("{")
      ? raw
      : "";
  const transfer = Boolean(adapter.onImportPage && snapshotSource);
  let preview = "";
  if (transfer) {
    try {
      const batch = parseTransfer(snapshotSource);
      preview = [
        batch.accountKey,
        batch.account?.planTier,
        ...batch.pools.map((p) => p.name ?? p.poolKey),
      ]
        .filter(Boolean)
        .join(" · ");
    } catch {
      /* Show actionable errors on submit. */
    }
  }

  React.useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  React.useEffect(() => {
    if (!account || !isDesktop || !adapter.onListChromeProfiles) return;
    let cancelled = false;
    void adapter
      .onListChromeProfiles()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setChromeProfiles(list);
      })
      .catch(() => {
        /* Silently fall back if Chrome Local State is unavailable. */
      });
    return () => {
      cancelled = true;
    };
  }, [account, isDesktop, adapter]);

  async function run(
    action: () => Promise<void> | void,
    message?: string,
    focusEmail?: string,
  ) {
    setError("");
    setBusy(true);
    try {
      await action();
      if (message !== undefined) onClose(message, focusEmail);
    } catch (err) {
      setError(
        err instanceof SyntaxError
          ? "粘贴内容不完整，请重新复制"
          : err instanceof Error
            ? err.message
            : "保存失败，请重试",
      );
    } finally {
      setBusy(false);
    }
  }

  const addEmails = () =>
    run(async () => {
      if (raw.trimStart().startsWith("{") && adapter.onImportPage) {
        const data = parseTransfer(raw);
        await adapter.onImportPage(data);
        onClose("已更新 " + data.accountKey, data.accountKey);
        return;
      }
      const emails = newAccountEmails([...checked, raw].join(" "), accounts);
      if (!emails.length) {
        throw new Error(
          checked.length || raw.trim()
            ? "所选邮箱已在面板中"
            : "请勾选账号或输入邮箱",
        );
      }
      if (!isDesktop && emails.length > 1) {
        throw new Error("网页版请每次输入一个邮箱");
      }
      await adapter.onAddEmails!(emails);
      onClose(
        `已添加 ${emails.length} 个账号，可在顶部切换查看`,
        emails[0],
      );
    });

  const importSnapshot = () =>
    run(async () => {
      const data = parseTransfer(snapshotRaw);
      await adapter.onImportPage!(data);
      onClose("已更新 " + data.accountKey, data.accountKey);
    });

  function saveAccount(form: FormData) {
    if (!account) return;
    void run(
      () =>
        adapter.onRenameAccount!(account, {
          name: String(form.get("name")).trim(),
          planTier: form.get("plan") as PlanTier,
          monthlyCost: form.get("cost") ? Number(form.get("cost")) : null,
          currency: String(form.get("currency")),
          billingDay: cycle === "monthly" ? Number(form.get("day")) : null,
          renewalDate: cycle === "renewal" ? String(form.get("date")) : null,
          expiryDate: cycle === "expiry" ? String(form.get("date")) : null,
        }),
      "账号与订阅已保存",
    );
  }

  function addQuota(form: FormData) {
    if (!account || !option) return;
    const [poolKey, name, category, unit, hours] = option;
    const value = Number(form.get("value"));
    const reset = String(form.get("reset") || "");
    const total = form.get("total") ? Number(form.get("total")) : null;
    if (total !== null && total < value) {
      return setError("总额度不能小于剩余额度");
    }
    if (reset && new Date(reset).getTime() <= Date.now()) {
      return setError("请选择未来的刷新时间");
    }
    const pool: ManualPoolInput = {
      poolKey,
      name,
      category,
      layer: "core",
      nextResetAt: reset ? new Date(reset).toISOString() : null,
      ...(hours
        ? {
            mode: "status",
            percentage: value,
            status: percentageToStatus(value),
            resetType: "rolling_cooldown",
            windowHours: hours,
            cooldownHours: hours,
          }
        : {
            mode: "numeric",
            unit,
            remainingValue: value,
            totalValue: total,
            resetType: "manual",
            quickStep: unit === "Credits" ? 50 : 1,
          }),
    };
    void run(() => adapter.onAddPool!(account, pool), name + " 已添加");
  }

  const connected = account && bridgeStatus?.localProfileIds?.includes(account.id);
  const sortedByOrder = React.useMemo(
    () =>
      sortAccountsForSwitcher(accounts, bridgeStatus).length > 0
        ? accounts.slice().sort((a, b) => a.sortOrder - b.sortOrder)
        : [],
    [accounts, bridgeStatus],
  );
  const currentOrderIndex = account
    ? sortedByOrder.findIndex((a) => a.id === account.id)
    : -1;

  const reorderCurrent = (direction: "up" | "down") => {
    if (!account || !adapter.onReorderAccount || currentOrderIndex < 0) return;
    const targetIdx =
      direction === "up" ? currentOrderIndex - 1 : currentOrderIndex + 1;
    if (targetIdx < 0 || targetIdx >= sortedByOrder.length) return;
    const nextIds = sortedByOrder.map((a) => a.id);
    const [moved] = nextIds.splice(currentOrderIndex, 1);
    nextIds.splice(targetIdx, 0, moved);
    void run(() => adapter.onReorderAccount!(account, direction, nextIds));
  };

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      aria-label={account ? "管理账号与权益" : "添加 Google 账号"}
      className={
        "fixed inset-0 m-auto max-h-[92dvh] w-[min(440px,94vw)] max-w-none overflow-y-auto rounded-2xl border border-[var(--qp-border-strong)] bg-[var(--qp-bg)] text-[12px] text-[var(--qp-text)] shadow-2xl backdrop:bg-black/50 " +
        (isDesktop
          ? "[&_button]:min-h-8 [&_input:not([type=checkbox])]:min-h-8 [&_select]:min-h-8"
          : "[&_button]:min-h-10 [&_input]:min-h-10 [&_select]:min-h-10")
      }
    >
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--qp-border)] bg-[var(--qp-chrome)] px-4 py-2.5">
        <h2 className="text-[14px] font-semibold">
          {account ? "管理账号与权益" : "添加 Google 账号"}
        </h2>
        <button
          type="button"
          aria-label="关闭"
          disabled={busy}
          className="cursor-pointer rounded-lg px-2 hover:bg-[var(--qp-surface-2)]"
          onClick={() => onClose()}
        >
          <X size={16} />
        </button>
      </header>

      <fieldset disabled={busy} className="min-w-0 space-y-3.5 p-4">
        {!account ? (
          <>
            {/* Step 1: Connect Chrome Auto-Sync (Desktop) */}
            {adapter.onOpenSource ? (
              <section className="space-y-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[13px]">
                    {bridgeStatus?.chromeConnected
                      ? "Chrome 扩展已连接"
                      : "连接日常 Chrome 自动同步"}
                  </strong>
                  <button
                    className={primary}
                    type="button"
                    onClick={() =>
                      void run(() => adapter.onOpenSource!("connect"))
                    }
                  >
                    {bridgeStatus?.chromeConnected ? "打开扩展页" : "连接 Chrome"}
                  </button>
                </div>
                <p className="leading-relaxed text-[var(--qp-text-secondary)]">
                  开启扩展「自动同步」后，日常打开 Google 用量或 Antigravity 页面即可自动建卡与更新，无需手工录入。
                </p>
              </section>
            ) : null}

            {/* Step 2: Pick from Chrome or enter email */}
            <section className="space-y-3 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3.5">
              {adapter.onListChromeEmails ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[13px]">从本机 Chrome 挑选邮箱</strong>
                    <button
                      type="button"
                      className={button}
                      onClick={() =>
                        void run(async () => {
                          setSuggestions(await adapter.onListChromeEmails!());
                          setChecked([]);
                        })
                      }
                    >
                      {suggestions ? "重新查找" : "查找账号"}
                    </button>
                  </div>
                  {suggestions ? (
                    <div className="max-h-32 overflow-auto rounded-lg border border-[var(--qp-border)] bg-[var(--qp-surface-2)] px-2.5 py-1">
                      {!suggestions.length ? (
                        <p className="py-2 text-[var(--qp-text-muted)]">
                          未找到 Chrome 登录邮箱，请在下方手动输入。
                        </p>
                      ) : (
                        suggestions.map((email) => {
                          const known = !newAccountEmails(email, accounts).length;
                          return (
                            <label
                              key={email}
                              className="flex min-h-8 cursor-pointer items-center gap-2"
                            >
                              <input
                                type="checkbox"
                                disabled={known}
                                checked={known || checked.includes(email)}
                                onChange={(e) =>
                                  setChecked(
                                    e.target.checked
                                      ? [...checked, email]
                                      : checked.filter((s) => s !== email),
                                  )
                                }
                              />
                              <span className="truncate">{email}</span>
                              {known ? (
                                <span className="ml-auto shrink-0 text-[var(--qp-text-muted)]">
                                  已添加
                                </span>
                              ) : null}
                            </label>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addEmails();
                }}
              >
                <label className="block font-medium">
                  输入 Google 账号邮箱
                  <textarea
                    rows={2}
                    className={field + " resize-none py-2 font-normal"}
                    value={raw}
                    onChange={(e) => {
                      setRaw(e.target.value);
                      setError("");
                    }}
                    placeholder={
                      isDesktop
                        ? "name@gmail.com（多个邮箱用空格或换行分隔）"
                        : "name@gmail.com"
                    }
                  />
                </label>
                <p className="text-[11px] text-[var(--qp-text-muted)]">
                  添加后可立即在顶部切换器中查看；完成 Chrome 同步或本机 CLI 登录后会自动更新额度。
                </p>
                <button type="submit" className={primary + " w-full"}>
                  添加到列表
                </button>
              </form>
            </section>

            {/* Collapsed advanced import / standalone login */}
            {(adapter.onConnectGoogle || adapter.onImportPage) ? (
              <details className="rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] px-3.5 py-2.5">
                <summary className="cursor-pointer font-medium text-[var(--qp-text-secondary)]">
                  高级方式（独立窗口登录 / 粘贴页面快照）
                </summary>
                <div className="mt-3 space-y-3">
                  {adapter.onConnectGoogle ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex-1">
                        <strong className="block">备用 · 独立窗口登录</strong>
                        <p className="mt-0.5 text-[11px] text-[var(--qp-text-muted)]">
                          会打开隔离 Chrome 窗口登录并抓包，完成后自动关闭。
                        </p>
                      </div>
                      <button
                        type="button"
                        className={button}
                        disabled={bridgeStatus?.collectorBusy}
                        onClick={() => void run(adapter.onConnectGoogle!, "")}
                      >
                        独立登录
                      </button>
                    </div>
                  ) : null}

                  {adapter.onImportPage ? (
                    <form
                      className="space-y-2 border-t border-[var(--qp-border)] pt-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void importSnapshot();
                      }}
                    >
                      <label className="block font-medium">
                        粘贴扩展复制的 JSON 快照
                        <textarea
                          rows={2}
                          className={field + " resize-none py-2 font-normal"}
                          value={snapshotRaw}
                          onChange={(e) => {
                            setSnapshotRaw(e.target.value);
                            setError("");
                          }}
                          placeholder="粘贴 QuotaPilot 扩展「复制当前页权益」导出的 JSON"
                        />
                      </label>
                      {preview ? (
                        <p className="break-words text-[11px] text-[var(--qp-accent)]">
                          {preview}
                        </p>
                      ) : null}
                      <button
                        type="submit"
                        disabled={!snapshotRaw.trim()}
                        className={button + " w-full"}
                      >
                        导入页面快照
                      </button>
                    </form>
                  ) : null}
                </div>
              </details>
            ) : null}
          </>
        ) : (
          <>
            {/* Manage Header: Identity + Relogin + Order */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: account.colorTag || "#06B6D4" }}
                />
                <strong
                  className="min-w-0 truncate text-[13px]"
                  title={account.emailHint ?? account.name}
                >
                  {account.emailHint || account.name}
                </strong>
              </div>

              <div className="flex items-center gap-1.5">
                {adapter.onReorderAccount && sortedByOrder.length > 1 ? (
                  <>
                    <button
                      type="button"
                      disabled={currentOrderIndex <= 0}
                      onClick={() => reorderCurrent("up")}
                      aria-label="上移账号顺序"
                      title="上移账号"
                      className={button + " px-2"}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={
                        currentOrderIndex < 0 ||
                        currentOrderIndex >= sortedByOrder.length - 1
                      }
                      onClick={() => reorderCurrent("down")}
                      aria-label="下移账号顺序"
                      title="下移账号"
                      className={button + " px-2"}
                    >
                      <ArrowDown size={13} />
                    </button>
                  </>
                ) : null}

                {adapter.onReloginAccount && connected ? (
                  <button
                    className={button + " shrink-0"}
                    type="button"
                    disabled={bridgeStatus?.collectorBusy}
                    onClick={() =>
                      void run(() => adapter.onReloginAccount!(account), "")
                    }
                  >
                    重新登录
                  </button>
                ) : null}
              </div>
            </div>

            {account.lastSyncError ? (
              <p className="break-words rounded-lg bg-amber-500/12 px-3 py-2 text-[11px] text-amber-400">
                {account.lastSyncError}
              </p>
            ) : null}

            {/* Unified Edit: Name, Color Swatches, Plan & Billing */}
            <section className="space-y-3 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[13px]">基本资料与订阅</strong>
                {adapter.onRenameAccount ? (
                  <div className="flex items-center gap-1.5" aria-label="账号色标">
                    {ACCOUNT_COLOR_SWATCHES.map((swatch) => {
                      const active =
                        account.colorTag.toLowerCase() === swatch.toLowerCase();
                      return (
                        <button
                          key={swatch}
                          type="button"
                          aria-label={`选择色标 ${swatch}`}
                          onClick={() =>
                            void run(() =>
                              adapter.onRenameAccount!(account, {
                                colorTag: swatch,
                              }),
                            )
                          }
                          className={
                            "rounded-full border border-white/20 transition-transform cursor-pointer " +
                            (isDesktop ? "h-5 w-5" : "h-7 w-7") +
                            (active ? " scale-110 ring-2 ring-[var(--qp-accent)]" : "")
                          }
                          style={{ backgroundColor: swatch }}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>

              <form
                className="grid grid-cols-2 gap-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveAccount(new FormData(e.currentTarget));
                }}
              >
                <label>
                  账号别名
                  <input
                    className={field}
                    name="name"
                    required
                    maxLength={60}
                    defaultValue={account.name}
                  />
                </label>
                <label>
                  套餐
                  <select
                    className={field}
                    name="plan"
                    defaultValue={account.planTier}
                  >
                    <option value="Custom">未识别 / 其他</option>
                    <option>AI Plus</option>
                    <option>AI Pro</option>
                    <option>AI Ultra</option>
                  </select>
                </label>
                <label>
                  订阅提醒
                  <select
                    className={field}
                    value={cycle}
                    onChange={(e) => setCycle(e.target.value)}
                  >
                    <option value="none">未设置</option>
                    <option value="monthly">每月续费</option>
                    <option value="renewal">指定日期续费</option>
                    <option value="expiry">到期不续费</option>
                  </select>
                </label>
                {cycle === "monthly" ? (
                  <label>
                    每月几号
                    <input
                      type="number"
                      name="day"
                      className={field}
                      min={1}
                      max={31}
                      required
                      defaultValue={account.billingDay ?? ""}
                    />
                  </label>
                ) : cycle === "none" ? (
                  <div />
                ) : (
                  <label className="min-w-0">
                    {cycle === "expiry" ? "到期日期" : "续费日期"}
                    <input
                      className={field}
                      name="date"
                      type="date"
                      required
                      defaultValue={
                        account.expiryDate || account.renewalDate || ""
                      }
                    />
                  </label>
                )}
                <label>
                  月费（可选）
                  <input
                    className={field}
                    name="cost"
                    type="number"
                    min="0"
                    max="100000"
                    step="0.01"
                    defaultValue={account.monthlyCost ?? ""}
                  />
                </label>
                <label>
                  币种
                  <select
                    name="currency"
                    className={field}
                    defaultValue={account.currency ?? "USD"}
                  >
                    <option>USD</option>
                    <option>CNY</option>
                  </select>
                </label>
                <button type="submit" className={primary + " col-span-2"}>
                  保存账号与订阅
                </button>
              </form>
            </section>

            {/* Chrome Profile Binding (Desktop) */}
            {isDesktop && adapter.onSetAccountChromeProfile ? (
              <section className="space-y-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[13px]">关联 Chrome 个人资料</strong>
                  {profileNotice ? (
                    <span className="text-[11px] text-[var(--qp-accent)]">
                      {profileNotice}
                    </span>
                  ) : null}
                </div>
                {(() => {
                  const boundDir =
                    bridgeStatus?.chromeProfileBindings?.[account.id] ?? "";
                  const hasBoundInList =
                    !boundDir ||
                    chromeProfiles.some((p) => p.directory === boundDir);
                  return (
                    <select
                      aria-label="关联 Chrome 个人资料"
                      className={field}
                      value={boundDir}
                      onChange={(e) => {
                        const next = e.target.value || null;
                        setProfileNotice("");
                        void run(async () => {
                          await adapter.onSetAccountChromeProfile!(
                            account.id,
                            next,
                          );
                          setProfileNotice(
                            next ? `已绑定 ${next}` : "已恢复自动匹配",
                          );
                        });
                      }}
                    >
                      <option value="">自动按邮箱匹配（推荐）</option>
                      {!hasBoundInList ? (
                        <option value={boundDir}>
                          {boundDir}（当前绑定）
                        </option>
                      ) : null}
                      {chromeProfiles.map((p) => (
                        <option key={p.directory} value={p.directory}>
                          {p.displayName} ({p.directory})
                          {p.email ? ` · ${p.email}` : ""}
                        </option>
                      ))}
                    </select>
                  );
                })()}
                <p className="text-[11px] text-[var(--qp-text-muted)]">
                  点击「打开用量页」或「切换 CLI」时会先聚焦对应 Chrome 资料窗口，减少切错账号。
                </p>
              </section>
            ) : null}

            {/* Open Official Pages */}
            {adapter.onOpenSource ? (
              <section className="space-y-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3.5">
                <strong className="block text-[13px]">
                  打开官方页面 · 按页面实际邮箱同步
                </strong>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries({
                    gemini: "Gemini 用量",
                    one: "Google One",
                    credits: "AI 积分",
                    flow: "Flow",
                    colab: "Colab",
                    cloud: "Cloud 赠金",
                    studio: "API 余额",
                    developer: "开发者权益",
                  }).map(([id, name]) => (
                    <button
                      key={id}
                      type="button"
                      className={button}
                      onClick={() =>
                        void run(() => adapter.onOpenSource!(id, account.id), "")
                      }
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--qp-text-muted)]">
                  仅查看页面以触发扩展同步，不会代为付费或领取。
                  {account.billingProvider
                    ? ` 此套餐由 ${account.billingProvider} 管理。`
                    : ""}
                </p>
              </section>
            ) : null}

            {/* Add Manual Pool */}
            {option && adapter.onAddPool ? (
              <details className="rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] px-3.5 py-2.5">
                <summary className="cursor-pointer font-medium text-[var(--qp-text-secondary)]">
                  补充未同步的额度项
                </summary>
                <form
                  className="mt-3 grid grid-cols-2 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addQuota(new FormData(e.currentTarget));
                  }}
                >
                  <label className="col-span-2 font-medium">
                    额度项目
                    <select
                      className={field}
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                    >
                      {available.map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label key={key}>
                    剩余（{option[3]}）
                    <input
                      className={field}
                      type="number"
                      min="0"
                      max={option[4] ? 100 : 10000000}
                      step={option[4] ? 1 : "any"}
                      name="value"
                      required
                    />
                  </label>
                  {!option[4] ? (
                    <label>
                      总额（可选）
                      <input
                        name="total"
                        className={field}
                        type="number"
                        min="0"
                        max="10000000"
                        step="any"
                      />
                    </label>
                  ) : null}
                  <label className="col-span-2">
                    下次刷新时间（可选）
                    <input
                      name="reset"
                      className={field}
                      type="datetime-local"
                    />
                  </label>
                  <button type="submit" className={button + " col-span-2"}>
                    添加此项额度
                  </button>
                </form>
              </details>
            ) : null}

            {/* Delete Account */}
            {adapter.onDeleteAccount ? (
              <div className="flex items-center justify-end gap-2 pt-1">
                {confirmDelete ? (
                  <span className="text-[11px] text-[var(--qp-text-muted)]">
                    确认移除账号、本地登录与额度记录？
                  </span>
                ) : null}
                <button
                  type="button"
                  className={button + " text-rose-500"}
                  onClick={() =>
                    confirmDelete
                      ? void run(
                          () => adapter.onDeleteAccount!(account),
                          "已移除账号",
                        )
                      : setConfirmDelete(true)
                  }
                >
                  {confirmDelete ? "确认移除" : "移除账号"}
                </button>
              </div>
            ) : null}
          </>
        )}
      </fieldset>

      {error ? (
        <div role="alert" className="sticky bottom-0 bg-rose-100 px-4 py-2 text-rose-900">
          {error}
        </div>
      ) : null}
      {busy ? (
        <div
          role="status"
          className="sticky bottom-0 bg-[var(--qp-surface)] px-4 py-2"
        >
          <Check className="mr-1 inline" size={13} />
          处理中…
        </div>
      ) : null}
    </dialog>
  );
}
