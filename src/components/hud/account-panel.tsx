"use client";

import * as React from "react";
import { Check, X } from "lucide-react";
import { percentageToStatus } from "@/lib/quota/pace";
import { syncQuotaBatchSchema } from "@/lib/validators";
import type { AccountDto, PlanTier, PoolCategory } from "@/types/quota";
import { hasVerifiedSource, newAccountEmails, type DesktopBridgeStatus, type HudHostAdapter, type ManualPoolInput } from "./types";

const choices: Array<[string, string, PoolCategory, string, number?]> = [
  ["gemini_web", "Gemini · 当前", "gemini", "%", 5],
  ["gemini_weekly", "Gemini · 每周", "gemini", "%", 168],
  ["ag_gemini", "Antigravity · Gemini", "antigravity", "%", 5],
  ["ag_gemini_weekly", "Antigravity · Gemini 每周", "antigravity", "%", 168],
  ["ag_claude", "Antigravity · Claude", "antigravity", "%", 5],
  ["ag_claude_weekly", "Antigravity · Claude 每周", "antigravity", "%", 168],
  ["ai_credits", "Google AI 积分", "credits", "Credits"],
  ["flow_credits", "Google Flow", "credits", "Credits"],
  ["colab_cu", "Colab 计算单元", "colab", "CU"],
  ["cloud_credit", "Cloud 赠金", "cloud_credit", "USD"],
  ["api_credit", "API 赠金", "cloud_credit", "USD"],
];

const field = "block mt-1 w-full min-w-0 rounded-lg border border-[var(--qp-border-strong)] bg-[var(--qp-surface)] px-2 text-[13px] text-[var(--qp-text)] focus:outline-[var(--qp-accent)]";
const button = "cursor-pointer rounded-lg border border-[var(--qp-border-strong)] bg-[var(--qp-surface)] px-3 font-medium hover:border-[var(--qp-accent)] disabled:cursor-default disabled:opacity-50";
const primary = "cursor-pointer rounded-lg bg-cyan-700 px-4 font-semibold text-white hover:bg-cyan-800 disabled:opacity-50";

interface Props {
  account?: AccountDto;
  accounts: AccountDto[];
  adapter: HudHostAdapter;
  bridgeStatus?: DesktopBridgeStatus;
  onManage: (id: string) => void;
  onClose: (message?: string) => void;
}

function parseTransfer(raw: string) {
  const input = JSON.parse(raw);
  const result = syncQuotaBatchSchema.safeParse(input);
  if (!result.success || result.data.source !== "chrome_extension" ||
      result.data.account?.emailHint !== result.data.accountKey ||
      !newAccountEmails(result.data.accountKey, []).length || result.data.syncStatus !== "synced") {
    throw new Error("请使用 QuotaPilot 扩展的「复制当前页权益」");
  }
  const age = Date.now() - Date.parse(input.capturedAt);
  if (!Number.isFinite(age) || age < -60_000 || age > 15 * 60_000) {
    throw new Error("快照超过 15 分钟，请在用量页重新复制");
  }
  return result.data;
}

export function AccountPanel({ account, accounts, adapter, bridgeStatus, onManage, onClose }: Props) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [raw, setRaw] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<string[] | null>(null);
  const [checked, setChecked] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [cycle, setCycle] = React.useState(account?.expiryDate ? "expiry" : account?.renewalDate ? "renewal" : account?.billingDay ? "monthly" : "none");
  const available = choices.filter(([key]) => !account?.pools.some(p => p.poolKey === key));
  const [key, setKey] = React.useState(available[0]?.[0]);
  const option = available.find(item => item[0] === key);
  const isDesktop = adapter.mode === "desktop";
  const transfer = !!adapter.onImportPage && raw.trimStart().startsWith("{");
  let preview = "";
  if (transfer) {
    try {
      const batch = parseTransfer(raw);
      preview = [batch.accountKey, batch.account?.planTier, ...batch.pools.map(p => p.name ?? p.poolKey)].filter(Boolean).join(" · ");
    } catch { /* Show actionable errors on submit. */ }
  }

  React.useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function run(action: () => Promise<void> | void, message?: string) {
    setError("");
    setBusy(true);
    try {
      await action();
      if (message !== undefined) onClose(message);
    } catch (err) {
      setError(err instanceof SyntaxError ? "粘贴内容不完整，请重新复制" : err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  const add = () => run(async () => {
    if (transfer) {
      const data = parseTransfer(raw);
      await adapter.onImportPage!(data);
      onClose("已更新 " + data.accountKey);
      return;
    }
    const emails = newAccountEmails([...checked, raw].join(" "), accounts);
    if (!emails.length) throw new Error(checked.length || raw.trim() ? "所选邮箱已在面板中" : "请勾选账号或输入邮箱");
    if (!isDesktop && emails.length > 1) throw new Error("网页版请每次输入一个邮箱");
    await adapter.onAddEmails!(emails);
    onClose("已保存 " + emails.length + " 个邮箱，认证后才会显示");
  });

  function saveAccount(form: FormData) {
    if (!account) return;
    void run(() => adapter.onRenameAccount!(account, {
      name: String(form.get("name")).trim(),
      planTier: form.get("plan") as PlanTier,
      monthlyCost: form.get("cost") ? Number(form.get("cost")) : null,
      currency: String(form.get("currency")),
      billingDay: cycle === "monthly" ? Number(form.get("day")) : null,
      renewalDate: cycle === "renewal" ? String(form.get("date")) : null,
      expiryDate: cycle === "expiry" ? String(form.get("date")) : null,
    }), "账号与订阅已保存");
  }

  function addQuota(form: FormData) {
    if (!account || !option) return;
    const [poolKey, name, category, unit, hours] = option;
    const value = Number(form.get("value"));
    const reset = String(form.get("reset") || "");
    const total = form.get("total") ? Number(form.get("total")) : null;
    if (total !== null && total < value) return setError("总额度不能小于剩余额度");
    if (reset && new Date(reset).getTime() <= Date.now()) return setError("请选择未来的刷新时间");
    const pool: ManualPoolInput = {
      poolKey, name, category, layer: "core",
      nextResetAt: reset ? new Date(reset).toISOString() : null,
      ...(hours ? {
        mode: "status", percentage: value, status: percentageToStatus(value),
        resetType: "rolling_cooldown", windowHours: hours, cooldownHours: hours,
      } : {
        mode: "numeric", unit, remainingValue: value, totalValue: total,
        resetType: "manual", quickStep: unit === "Credits" ? 50 : 1,
      }),
    };
    void run(() => adapter.onAddPool!(account, pool), name + " 已添加");
  }

  const connected = account && bridgeStatus?.localProfileIds?.includes(account.id);
  return (
    <dialog ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      aria-label={account ? "账号与权益" : "添加 Google 账号"}
      className={"fixed inset-0 m-auto max-h-[96dvh] w-[min(464px,96vw)] max-w-none overflow-y-auto rounded-2xl border border-[var(--qp-border)] bg-[var(--qp-bg)] text-[12px] text-[var(--qp-text)] shadow-xl backdrop:bg-black/45 " +
        (isDesktop ? "[&_button]:min-h-8 [&_input:not([type=checkbox])]:min-h-8 [&_select]:min-h-8" : "[&_button]:min-h-10 [&_input]:min-h-10 [&_select]:min-h-10")}>
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--qp-border)] bg-[var(--qp-chrome)] px-4 py-2">
        <h2 className="text-sm font-semibold">{account ? "账号与权益" : "添加 Google 账号"}</h2>
        <button type="button" aria-label="关闭" disabled={busy} className="cursor-pointer rounded-lg px-2 hover:bg-[var(--qp-surface-2)]" onClick={() => onClose()}><X size={16} /></button>
      </header>
      <fieldset disabled={busy} className="min-w-0 space-y-3 p-4">
        {adapter.onOpenSource && <section className="space-y-2 rounded-xl border border-[var(--qp-border)] bg-[var(--qp-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-[13px]">{bridgeStatus?.chromeConnected ? "Chrome 扩展已连接" : "使用日常 Chrome 自动同步"}</strong>
            <button className={primary} type="button" onClick={() => void run(() => adapter.onOpenSource!("connect",account?.id))}>
              {bridgeStatus?.chromeConnected ? "连接其他资料" : "连接 Chrome"}
            </button>
          </div>
          <p className="leading-5 text-[var(--qp-text-secondary)]">首次连接会打开扩展管理页和文件夹。打开「开发者模式」，点「加载已解压的扩展程序」，选择打开的 extension 文件夹，再点扩展中的「启用自动同步」。每个 Chrome 个人资料只需一次。</p>
          {account && <>
            <p className="font-semibold">打开官方页面 · 按页面实际邮箱同步</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries({gemini:"Gemini 用量",one:"Google One",credits:"AI 积分",flow:"Flow",colab:"Colab",cloud:"Cloud 赠金",studio:"API 余额",developer:"开发者权益"}).map(([id,name]) =>
                <button key={id} type="button" className={button} onClick={() => void run(() => adapter.onOpenSource!(id,account.id),"")}>{name}</button>)}
            </div>
            <p className="text-[var(--qp-text-muted)]">账单页请核对账号与项目。仅查看，不会代为付费或领取。{account.billingProvider ? "此套餐由 " + account.billingProvider + " 管理。" : ""}</p>
          </>}
        </section>}
        {!account ? <>
          {accounts.some(a=>!hasVerifiedSource(a,bridgeStatus)) && <div className="space-y-1">
            <strong>未认证账号 · 仅在这里管理</strong>
            {accounts.filter(a=>!hasVerifiedSource(a,bridgeStatus)).map(a=><button key={a.id} className={button+" block w-full truncate text-left"}
              type="button" onClick={()=>onManage(a.id)}>{a.emailHint || a.name} · 连接</button>)}
          </div>}
          {adapter.onListChromeEmails && <section className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[13px]">从本机 Chrome 选择</strong>
              <button type="button" className={button} onClick={() => void run(async () => {
                setSuggestions(await adapter.onListChromeEmails!());
                setChecked([]);
              })}>{suggestions ? "重新查找" : "查找账号"}</button>
            </div>
            <p className="text-[var(--qp-text-muted)]">只读取 Chrome 个人资料中的邮箱，不会打开窗口。网页里登录的其他邮箱可直接粘贴。</p>
            {suggestions && <div className="max-h-32 overflow-auto rounded-lg bg-[var(--qp-surface)] px-2">
              {!suggestions.length && <p className="py-2">没有找到邮箱，请在下方输入。</p>}
              {suggestions.map(email => {
                const known = !newAccountEmails(email, accounts).length;
                return <label key={email} className="flex min-h-8 cursor-pointer items-center gap-2">
                  <input type="checkbox" disabled={known || transfer} checked={known || checked.includes(email)}
                    onChange={e => setChecked(e.target.checked ? [...checked, email] : checked.filter(s => s !== email))} />
                  <span className="truncate">{email}</span>
                  {known && <span className="ml-auto shrink-0 text-[var(--qp-text-muted)]">已添加</span>}
                </label>;
              })}
            </div>}
          </section>}
          <form className="space-y-2" onSubmit={e => { e.preventDefault(); void add(); }}>
            <label className="block font-medium">{isDesktop ? "粘贴邮箱或扩展复制的权益" : "Google 账号邮箱"}
              <textarea rows={2} className={field + " resize-none py-2 font-normal"} value={raw} onChange={e => { setRaw(e.target.value); setError(""); }}
                placeholder={isDesktop ? "可一次粘贴多个邮箱，用空格或换行分隔" : "name@gmail.com"} />
            </label>
            {preview && <p className="break-words text-[var(--qp-accent)]">{preview} · 将更新同一邮箱的对应项目</p>}
            <p className="text-[var(--qp-text-muted)]">{isDesktop ? "仅保存邮箱不会显示在总览。启用扩展后，首次认证同步会自动建卡。" : "仅保存邮箱不会显示在总览。请通过扩展或桌面端同步。"}</p>
            <button type="submit" className={primary + " w-full"}>{transfer ? "确认导入本页权益" : "添加到面板"}</button>
          </form>
          {adapter.onConnectGoogle && <section className="flex items-center gap-3 border-t border-[var(--qp-border)] pt-3">
            <div className="flex-1"><strong>备用方式</strong><p className="mt-1 text-[var(--qp-text-muted)]">会打开独立窗口，请登录并等待窗口自动关闭。</p></div>
            <button type="button" className={button} disabled={bridgeStatus?.collectorBusy} onClick={() => void run(adapter.onConnectGoogle!, "")}>独立登录</button>
          </section>}
        </> : <>
          <div className="flex items-center justify-between gap-2">
            <strong className="min-w-0 truncate" title={account.emailHint ?? account.name}>{account.emailHint || account.name}</strong>
            {adapter.onReloginAccount && connected && <button className={button + " shrink-0"} type="button" disabled={bridgeStatus?.collectorBusy}
              onClick={() => void run(() => adapter.onReloginAccount!(account), "")}>{connected ? "重新登录" : "独立登录并同步"}</button>}
          </div>
          {account.lastSyncError && <p className="break-words text-amber-600">{account.lastSyncError}</p>}
          <details open={!isDesktop}><summary className="mb-2 cursor-pointer font-medium">高级设置 · 编辑账号与手动校准</summary>
          <form className="grid grid-cols-2 gap-2" onSubmit={e => { e.preventDefault(); saveAccount(new FormData(e.currentTarget)); }}>
            <label>账号别名<input className={field} name="name" required maxLength={60} defaultValue={account.name}/></label>
            <label>套餐<select className={field} name="plan" defaultValue={account.planTier}>
              <option value="Custom">未识别 / 其他</option><option>AI Plus</option><option>AI Pro</option><option>AI Ultra</option>
            </select></label>
            <label>订阅提醒<select className={field} value={cycle} onChange={e => setCycle(e.target.value)}>
              <option value="none">未设置</option><option value="monthly">每月续费</option><option value="renewal">指定日期续费</option><option value="expiry">到期不续费</option>
            </select></label>
            {cycle === "monthly" ? <label>每月几号<input type="number" name="day" className={field} min={1} max={31} required defaultValue={account.billingDay ?? ""}/></label>
              : cycle === "none" ? <div/> : <label className="min-w-0">{cycle === "expiry" ? "到期日期" : "续费日期"}<input className={field} name="date" type="date" required defaultValue={account.expiryDate || account.renewalDate || ""}/></label>}
            <label>月费（可选）<input className={field} name="cost" type="number" min="0" max="100000" step="0.01" defaultValue={account.monthlyCost ?? ""}/></label>
            <label>币种<select name="currency" className={field} defaultValue={account.currency ?? "USD"}><option>USD</option><option>CNY</option></select></label>
            <button type="submit" className={primary + " col-span-2"}>保存账号与订阅</button>
          </form>
          {option && adapter.onAddPool && <form className="grid grid-cols-2 gap-2 border-t border-[var(--qp-border)] pt-2" onSubmit={e => { e.preventDefault(); addQuota(new FormData(e.currentTarget)); }}>
            <label className="col-span-2 font-medium">补充未同步的额度<select className={field} value={key} onChange={e => setKey(e.target.value)}>
              {available.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label key={key}>剩余（{option[3]}）<input className={field} type="number" min="0" max={option[4] ? 100 : 10000000} step={option[4] ? 1 : "any"} name="value" required/></label>
            {!option[4] && <label>总额（可选）<input name="total" className={field} type="number" min="0" max="10000000" step="any"/></label>}
            <label className="col-span-2">下次刷新时间（可选）<input name="reset" className={field} type="datetime-local"/></label>
            <button type="submit" className={button + " col-span-2"}>添加此项额度</button>
          </form>}
          </details>
          {adapter.onDeleteAccount && <div className="flex items-center justify-end gap-2 border-t border-[var(--qp-border)] pt-2">
            {confirmDelete && <span>移除账号、本地登录与额度记录？</span>}
            <button type="button" className={button + " text-rose-500"} onClick={() => confirmDelete ? void run(() => adapter.onDeleteAccount!(account), "已移除账号") : setConfirmDelete(true)}>{confirmDelete ? "确认移除" : "移除账号"}</button>
          </div>}
        </>}
      </fieldset>
      {error && <div role="alert" className="sticky bottom-0 bg-rose-100 px-4 py-2 text-rose-900">{error}</div>}
      {busy && <div role="status" className="sticky bottom-0 bg-[var(--qp-surface)] px-4 py-2"><Check className="mr-1 inline" size={13}/>处理中…</div>}
    </dialog>
  );
}
