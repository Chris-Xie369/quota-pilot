"use client";

import * as React from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PRESET_ECOSYSTEM_TAGS } from "@/lib/templates/ecosystem-tags";
import { OPTIONAL_POOL_TEMPLATES } from "@/lib/templates/optional-pools";
import { PLAN_PRESETS } from "@/lib/templates/plan-presets";
import { cn } from "@/lib/utils";
import type {
  AccountDto,
  PlanTier,
  PoolCategory,
  PoolMode,
  QuotaPoolDto,
  ResetType,
} from "@/types/quota";

const COLOR_SWATCHES = [
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
];

const PLAN_TIERS: PlanTier[] = ["AI Pro", "AI Ultra", "AI Plus", "Custom"];

interface AccountDialogProps {
  open: boolean;
  mode: "create" | "edit";
  account: AccountDto | null;
  onClose: () => void;
  onSuccess: (updatedOrCreated: AccountDto, action: "create" | "edit") => void;
  onDeleted: (accountId: string) => void;
  onPoolMutated: (accountId: string) => Promise<void>;
}

export function AccountDialog({
  open,
  mode,
  account,
  onClose,
  onSuccess,
  onDeleted,
  onPoolMutated,
}: AccountDialogProps) {
  const [name, setName] = React.useState("");
  const [planTier, setPlanTier] = React.useState<PlanTier>("AI Pro");
  const [colorTag, setColorTag] = React.useState("#3B82F6");
  const [chromeProfile, setChromeProfile] = React.useState("");
  const [emailHint, setEmailHint] = React.useState("");
  const [billingDay, setBillingDay] = React.useState("");
  const [monthlyCost, setMonthlyCost] = React.useState("");
  const [currency, setCurrency] = React.useState<"USD" | "CNY">("USD");
  const [flowCreditsTotal, setFlowCreditsTotal] = React.useState("10000");
  const [ecosystemTags, setEcosystemTags] = React.useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = React.useState("");
  const [enabledOptionalKeys, setEnabledOptionalKeys] = React.useState<string[]>([]);

  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = React.useState(false);

  // Add custom / Antigravity sub-pool form (edit mode)
  const [showAddPool, setShowAddPool] = React.useState(false);
  const [newPoolCategory, setNewPoolCategory] =
    React.useState<PoolCategory>("custom");
  const [newPoolName, setNewPoolName] = React.useState("");
  const [newPoolMode, setNewPoolMode] = React.useState<PoolMode>("status");
  const [newPoolTotal, setNewPoolTotal] = React.useState("100");
  const [newPoolUnit, setNewPoolUnit] = React.useState("次");
  const [newPoolResetType, setNewPoolResetType] =
    React.useState<ResetType>("rolling_cooldown");
  const [newPoolCooldownHours, setNewPoolCooldownHours] = React.useState("5");
  const [newPoolDailyTime, setNewPoolDailyTime] = React.useState("00:00");
  const [newPoolResetDay, setNewPoolResetDay] = React.useState("1");

  // Inline pool editor state
  const [editingPoolId, setEditingPoolId] = React.useState<string | null>(null);
  const [editPoolName, setEditPoolName] = React.useState("");
  const [editPoolTotal, setEditPoolTotal] = React.useState("");
  const [editPoolResetType, setEditPoolResetType] =
    React.useState<ResetType>("rolling_cooldown");
  const [editPoolCooldown, setEditPoolCooldown] = React.useState("5");
  const [editPoolDailyTime, setEditPoolDailyTime] = React.useState("00:00");
  const [editPoolResetDay, setEditPoolResetDay] = React.useState("1");

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setConfirmDeleteAccount(false);
    setShowAddPool(false);
    setEditingPoolId(null);

    if (mode === "edit" && account) {
      setName(account.name);
      setPlanTier(account.planTier);
      setColorTag(account.colorTag || "#3B82F6");
      setChromeProfile(account.chromeProfile ?? "");
      setEmailHint(account.emailHint ?? "");
      setBillingDay(account.billingDay ? String(account.billingDay) : "");
      setMonthlyCost(
        account.monthlyCost !== null && account.monthlyCost !== undefined
          ? String(account.monthlyCost)
          : "",
      );
      setCurrency(account.currency === "CNY" ? "CNY" : "USD");
      setEcosystemTags(account.ecosystemTags);

      const optionalSet = new Set(OPTIONAL_POOL_TEMPLATES.map((t) => t.poolKey));
      setEnabledOptionalKeys(
        account.pools
          .filter((p) => optionalSet.has(p.poolKey) && p.enabled)
          .map((p) => p.poolKey),
      );
    } else {
      setName("");
      setPlanTier("AI Pro");
      setColorTag("#3B82F6");
      setChromeProfile("");
      setEmailHint("");
      setBillingDay("");
      setMonthlyCost(String(PLAN_PRESETS["AI Pro"].defaultCostUsd ?? ""));
      setCurrency("USD");
      setFlowCreditsTotal("10000");
      setEcosystemTags([]);
      setEnabledOptionalKeys([]);
    }
  }, [open, mode, account]);

  if (!open) return null;

  const handlePlanChange = (nextTier: PlanTier) => {
    setPlanTier(nextTier);
    if (mode === "create") {
      const preset = PLAN_PRESETS[nextTier];
      setMonthlyCost(
        preset.defaultCostUsd !== null ? String(preset.defaultCostUsd) : "",
      );
      if (nextTier === "AI Ultra") {
        setFlowCreditsTotal("10000");
      }
    }
  };

  const toggleEcosystemTag = (tag: string) => {
    setEcosystemTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleAddCustomTag = () => {
    const trimmed = customTagInput.trim();
    if (!trimmed) return;
    if (!ecosystemTags.includes(trimmed) && ecosystemTags.length < 8) {
      setEcosystemTags((prev) => [...prev, trimmed]);
    }
    setCustomTagInput("");
  };

  const toggleOptionalPool = (poolKey: string) => {
    setEnabledOptionalKeys((prev) =>
      prev.includes(poolKey)
        ? prev.filter((k) => k !== poolKey)
        : [...prev, poolKey],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg("请输入账号别名");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const parsedBillingDay = billingDay.trim() ? Number(billingDay) : null;
      const parsedCost = monthlyCost.trim() ? Number(monthlyCost) : null;

      if (mode === "create") {
        const res = await fetch("/api/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            planTier,
            colorTag,
            chromeProfile: chromeProfile.trim() || null,
            emailHint: emailHint.trim() || null,
            billingDay: parsedBillingDay,
            monthlyCost: parsedCost,
            currency,
            ecosystemTags,
            applyTemplate: true,
            flowCreditsTotal:
              planTier === "AI Ultra" ? Number(flowCreditsTotal) || 10000 : null,
            enabledOptionalPoolKeys: enabledOptionalKeys,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "创建失败");
        }
        onSuccess(data.account, "create");
        onClose();
      } else if (account) {
        const res = await fetch(`/api/accounts/${account.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            planTier,
            colorTag,
            chromeProfile: chromeProfile.trim() || null,
            emailHint: emailHint.trim() || null,
            billingDay: parsedBillingDay,
            monthlyCost: parsedCost,
            currency,
            ecosystemTags,
            enabledOptionalPoolKeys: enabledOptionalKeys,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "保存失败");
        }
        onSuccess(data.account, "edit");
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!account) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/accounts/${account.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "删除失败");
      onDeleted(account.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除失败");
    } finally {
      setSubmitting(false);
    }
  };

  const openAddAntigravityPreset = () => {
    setShowAddPool(true);
    setNewPoolCategory("antigravity");
    setNewPoolName("Antigravity · 扩展子池");
    setNewPoolMode("status");
    setNewPoolResetType("rolling_cooldown");
    setNewPoolCooldownHours("5");
  };

  const handleCreatePool = async () => {
    if (!account || !newPoolName.trim()) {
      setErrorMsg("请填写新增额度池名称");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const total = newPoolMode === "numeric" ? Number(newPoolTotal) || 100 : null;
      const res = await fetch("/api/pools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: account.id,
          category: newPoolCategory,
          layer: newPoolCategory === "antigravity" ? "core" : "optional",
          name: newPoolName.trim(),
          mode: newPoolMode,
          status: "full",
          totalValue: total,
          remainingValue: total,
          unit: newPoolMode === "numeric" ? newPoolUnit.trim() || "次" : null,
          quickStep: newPoolMode === "numeric" ? 1 : null,
          resetType: newPoolResetType,
          cooldownHours:
            newPoolResetType === "rolling_cooldown"
              ? Number(newPoolCooldownHours) || 5
              : null,
          dailyResetTime:
            newPoolResetType === "daily" ? newPoolDailyTime || "00:00" : null,
          resetDayOfMonth:
            newPoolResetType === "monthly_day"
              ? Number(newPoolResetDay) || 1
              : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "新增额度池失败");
      setShowAddPool(false);
      setNewPoolName("");
      await onPoolMutated(account.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "新增额度池失败");
    } finally {
      setSubmitting(false);
    }
  };

  const startEditPool = (pool: QuotaPoolDto) => {
    setEditingPoolId(pool.id);
    setEditPoolName(pool.name);
    setEditPoolTotal(pool.totalValue !== null ? String(pool.totalValue) : "");
    setEditPoolResetType(pool.resetType);
    setEditPoolCooldown(pool.cooldownHours ? String(pool.cooldownHours) : "5");
    setEditPoolDailyTime(pool.dailyResetTime ?? "00:00");
    setEditPoolResetDay(pool.resetDayOfMonth ? String(pool.resetDayOfMonth) : "1");
  };

  const handleSavePoolEdit = async (pool: QuotaPoolDto) => {
    if (!account || !editPoolName.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/pools/${pool.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editPoolName.trim(),
          ...(pool.mode === "numeric" && editPoolTotal.trim()
            ? { totalValue: Number(editPoolTotal) }
            : {}),
          resetType: editPoolResetType,
          cooldownHours:
            editPoolResetType === "rolling_cooldown"
              ? Number(editPoolCooldown) || 5
              : null,
          dailyResetTime:
            editPoolResetType === "daily" ? editPoolDailyTime || "00:00" : null,
          resetDayOfMonth:
            editPoolResetType === "monthly_day"
              ? Number(editPoolResetDay) || 1
              : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存额度池失败");
      setEditingPoolId(null);
      await onPoolMutated(account.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存额度池失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePool = async (poolId: string) => {
    if (!account) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/pools/${poolId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "删除额度池失败");
      await onPoolMutated(account.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除额度池失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div>
            <h2 className="text-base font-bold text-[var(--foreground)]">
              {mode === "create" ? "添加 Google AI 账号" : `编辑账号 · ${account?.name}`}
            </h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              {mode === "create"
                ? "选择套餐档位后自动预填第一层核心权益池"
                : "可修改基础信息、生态标签与第二层扩展权益池"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {errorMsg ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          ) : null}

          {/* 基础信息 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">账号别名 *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：主号-工作"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">套餐档位</label>
              <select
                value={planTier}
                onChange={(e) => handlePlanChange(e.target.value as PlanTier)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {PLAN_TIERS.map((tier) => (
                  <option key={tier} value={tier}>
                    {PLAN_PRESETS[tier].label}
                  </option>
                ))}
              </select>
              {mode === "create" ? (
                <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  {PLAN_PRESETS[planTier].summary}
                </p>
              ) : null}
            </div>

            {mode === "create" && planTier === "AI Ultra" ? (
              <div className="sm:col-span-2 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium">
                    Ultra 月度 Flow Credits 总额度
                  </span>
                  <div className="flex items-center gap-1.5">
                    {["10000", "25000"].map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setFlowCreditsTotal(val)}
                        className={cn(
                          "rounded px-2.5 py-1 text-xs font-medium border cursor-pointer",
                          flowCreditsTotal === val
                            ? "border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300"
                            : "border-[var(--border)] bg-[var(--card)]",
                        )}
                      >
                        {Number(val).toLocaleString()}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      value={flowCreditsTotal}
                      onChange={(e) => setFlowCreditsTotal(e.target.value)}
                      className="w-24 rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            <div>
              <label className="mb-1 block text-xs font-medium">
                Chrome Profile 备注
              </label>
              <input
                type="text"
                value={chromeProfile}
                onChange={(e) => setChromeProfile(e.target.value)}
                placeholder="例如：Work · 蓝标"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">脱敏邮箱提示</label>
              <input
                type="text"
                value={emailHint}
                onChange={(e) => setEmailHint(e.target.value)}
                placeholder="例如：work***@gmail.com"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">卡片标识色</label>
              <div className="flex items-center gap-2">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setColorTag(swatch)}
                    aria-label={`选择颜色 ${swatch}`}
                    className={cn(
                      "h-7 w-7 rounded-full border-2 transition-transform cursor-pointer",
                      colorTag.toLowerCase() === swatch.toLowerCase()
                        ? "scale-110 border-slate-900 dark:border-white"
                        : "border-transparent opacity-80 hover:opacity-100",
                    )}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
                <input
                  type="color"
                  value={colorTag}
                  onChange={(e) => setColorTag(e.target.value)}
                  className="h-7 w-9 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium">扣费日</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={billingDay}
                  onChange={(e) => setBillingDay(e.target.value)}
                  placeholder="1-31"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">月费</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={monthlyCost}
                  onChange={(e) => setMonthlyCost(e.target.value)}
                  placeholder="19.99"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">币种</label>
                <select
                  value={currency}
                  onChange={(e) =>
                    setCurrency(e.target.value === "CNY" ? "CNY" : "USD")
                  }
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-2 text-sm focus:border-blue-500 focus:outline-none"
                >
                  <option value="USD">USD</option>
                  <option value="CNY">CNY</option>
                </select>
              </div>
            </div>
          </div>

          {/* 第三层：生态标签 */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-[var(--foreground)]">
              生态身份标签（用于续费决策）
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_ECOSYSTEM_TAGS.map((tag) => {
                const active = ecosystemTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleEcosystemTag(tag)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer",
                      active
                        ? "border-blue-500 bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300"
                        : "border-[var(--border)] bg-[var(--muted)]/50 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                    )}
                  >
                    {tag}
                  </button>
                );
              })}
              {ecosystemTags
                .filter(
                  (t) =>
                    !(PRESET_ECOSYSTEM_TAGS as readonly string[]).includes(t),
                )
                .map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleEcosystemTag(tag)}
                    className="rounded-md border border-blue-500 bg-blue-500/15 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 cursor-pointer"
                  >
                    {tag} ×
                  </button>
                ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomTag();
                  }
                }}
                placeholder="输入自定义短标签，如 📱 家庭组"
                className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddCustomTag}
              >
                添加标签
              </Button>
            </div>
          </div>

          {/* 第二层：按需开启的内置扩展池 */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-[var(--foreground)]">
              第二层 · 按需开启内置扩展权益池
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {OPTIONAL_POOL_TEMPLATES.map((tpl) => {
                const checked = enabledOptionalKeys.includes(tpl.poolKey);
                return (
                  <label
                    key={tpl.poolKey}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors",
                      checked
                        ? "border-blue-500/50 bg-blue-500/5"
                        : "border-[var(--border)] bg-[var(--muted)]/30 hover:bg-[var(--muted)]/60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOptionalPool(tpl.poolKey)}
                      className="mt-0.5 h-4 w-4 accent-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--foreground)]">
                        {tpl.name}
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {tpl.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 编辑模式：现有池规则微调 & 新增自定义/AG子池 */}
          {mode === "edit" && account ? (
            <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  额度池配置与自定义子池（共 {account.pools.filter((p) => p.enabled).length} 个已启用）
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={openAddAntigravityPreset}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    追加 Antigravity 子池
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setShowAddPool((prev) => !prev);
                      setNewPoolCategory("custom");
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    自定义池
                  </Button>
                </div>
              </div>

              {showAddPool ? (
                <div className="space-y-2.5 rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 text-xs">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={newPoolName}
                      onChange={(e) => setNewPoolName(e.target.value)}
                      placeholder="池名称，如 Antigravity · GPT 池"
                      className="sm:col-span-2 rounded border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5"
                    />
                    <select
                      value={newPoolMode}
                      onChange={(e) =>
                        setNewPoolMode(e.target.value as PoolMode)
                      }
                      className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                    >
                      <option value="status">状态型（4档胶囊）</option>
                      <option value="numeric">数值型（进度条）</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <select
                      value={newPoolResetType}
                      onChange={(e) =>
                        setNewPoolResetType(e.target.value as ResetType)
                      }
                      className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                    >
                      <option value="rolling_cooldown">滚动冷却</option>
                      <option value="daily">每日重置</option>
                      <option value="monthly_day">每月清零</option>
                      <option value="manual">纯手动</option>
                    </select>

                    {newPoolResetType === "rolling_cooldown" ? (
                      <input
                        type="number"
                        min={1}
                        step="0.5"
                        value={newPoolCooldownHours}
                        onChange={(e) =>
                          setNewPoolCooldownHours(e.target.value)
                        }
                        placeholder="冷却小时"
                        className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                      />
                    ) : null}

                    {newPoolResetType === "daily" ? (
                      <input
                        type="time"
                        value={newPoolDailyTime}
                        onChange={(e) => setNewPoolDailyTime(e.target.value)}
                        className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                      />
                    ) : null}

                    {newPoolResetType === "monthly_day" ? (
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={newPoolResetDay}
                        onChange={(e) => setNewPoolResetDay(e.target.value)}
                        placeholder="每月几号"
                        className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                      />
                    ) : null}

                    {newPoolMode === "numeric" ? (
                      <>
                        <input
                          type="number"
                          min={1}
                          value={newPoolTotal}
                          onChange={(e) => setNewPoolTotal(e.target.value)}
                          placeholder="总额"
                          className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                        />
                        <input
                          type="text"
                          value={newPoolUnit}
                          onChange={(e) => setNewPoolUnit(e.target.value)}
                          placeholder="单位"
                          className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1.5"
                        />
                      </>
                    ) : null}
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowAddPool(false)}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={submitting}
                      onClick={handleCreatePool}
                    >
                      确认添加池
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                {account.pools
                  .filter((p) => p.enabled)
                  .map((pool) => {
                    const isEditingThis = editingPoolId === pool.id;
                    return (
                      <div
                        key={pool.id}
                        className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 px-3 py-2 text-xs"
                      >
                        {isEditingThis ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <input
                                type="text"
                                value={editPoolName}
                                onChange={(e) =>
                                  setEditPoolName(e.target.value)
                                }
                                className="sm:col-span-2 rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                              />
                              {pool.mode === "numeric" ? (
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={editPoolTotal}
                                  onChange={(e) =>
                                    setEditPoolTotal(e.target.value)
                                  }
                                  placeholder="总额度"
                                  className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                                />
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={editPoolResetType}
                                onChange={(e) =>
                                  setEditPoolResetType(
                                    e.target.value as ResetType,
                                  )
                                }
                                className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                              >
                                <option value="rolling_cooldown">滚动冷却</option>
                                <option value="daily">每日重置</option>
                                <option value="monthly_day">每月清零</option>
                                <option value="manual">纯手动</option>
                              </select>
                              {editPoolResetType === "rolling_cooldown" ? (
                                <input
                                  type="number"
                                  min={0.5}
                                  step="0.5"
                                  value={editPoolCooldown}
                                  onChange={(e) =>
                                    setEditPoolCooldown(e.target.value)
                                  }
                                  className="w-20 rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                                />
                              ) : null}
                              {editPoolResetType === "daily" ? (
                                <input
                                  type="time"
                                  value={editPoolDailyTime}
                                  onChange={(e) =>
                                    setEditPoolDailyTime(e.target.value)
                                  }
                                  className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                                />
                              ) : null}
                              {editPoolResetType === "monthly_day" ? (
                                <input
                                  type="number"
                                  min={1}
                                  max={31}
                                  value={editPoolResetDay}
                                  onChange={(e) =>
                                    setEditPoolResetDay(e.target.value)
                                  }
                                  className="w-20 rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1"
                                />
                              ) : null}
                              <div className="ml-auto flex gap-1.5">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setEditingPoolId(null)}
                                >
                                  取消
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={submitting}
                                  onClick={() => handleSavePoolEdit(pool)}
                                >
                                  保存池
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium text-[var(--foreground)]">
                                {pool.name}
                              </span>
                              <span className="ml-2 text-[11px] text-[var(--muted-foreground)]">
                                ({pool.poolKey} · {pool.resetType})
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditPool(pool)}
                                className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 hover:bg-[var(--muted)] cursor-pointer"
                              >
                                修改
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePool(pool.id)}
                                title="删除此池"
                                className="rounded border border-rose-500/30 px-2 py-0.5 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                              >
                                删除
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
            {mode === "edit" && account ? (
              confirmDeleteAccount ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-rose-600 dark:text-rose-400">
                    确认永久删除此账号？
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={handleDeleteAccount}
                    className="border-rose-500/50 text-rose-600 hover:bg-rose-500/10"
                  >
                    确认删除
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmDeleteAccount(false)}
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDeleteAccount(true)}
                  className="text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                  删除账号
                </Button>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                取消
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting
                  ? "保存中..."
                  : mode === "create"
                    ? "立即创建"
                    : "保存修改"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
