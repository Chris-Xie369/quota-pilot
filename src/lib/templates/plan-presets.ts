import type {
  PlanTier,
  PoolCategory,
  PoolMode,
  ResetType,
} from "@/types/quota";
import {
  computeInitialNextResetAt,
  getAppTimeZone,
  getZonedParts,
} from "@/lib/quota/reset-engine";

export interface PoolSeedInput {
  category: PoolCategory;
  layer: "core" | "optional";
  enabled: boolean;
  name: string;
  poolKey: string;
  mode: PoolMode;
  status?: "full" | "half" | "low" | "limited";
  percentage?: number;
  remainingValue?: number;
  totalValue?: number;
  unit?: string;
  quickStep?: number;
  quickStepSecondary?: number;
  resetType: ResetType;
  cooldownHours?: number;
  dailyResetTime?: string;
  resetDayOfMonth?: number;
  windowHours?: number;
  windowLabel?: string;
  nextResetAt?: Date | null;
  alertDaysBeforeReset: number;
  sortOrder: number;
  lastUpdatedBy: "manual" | "api" | "auto_reset";
}

export interface PlanPresetMeta {
  tier: PlanTier;
  label: string;
  summary: string;
  defaultCostUsd: number | null;
  defaultFlowCredits: number | null;
  defaultCloudCredit: number | null;
}

export const PLAN_PRESETS: Record<PlanTier, PlanPresetMeta> = {
  "AI Pro": {
    tier: "AI Pro",
    label: "Google AI Pro",
    summary: "Gemini + 2 Antigravity 子池 + Flow 1,000 + Cloud $10",
    defaultCostUsd: 19.99,
    defaultFlowCredits: 1000,
    defaultCloudCredit: 10,
  },
  "AI Ultra": {
    tier: "AI Ultra",
    label: "Google AI Ultra",
    summary: "Gemini + 2 Antigravity 子池 + Flow 10,000/25,000 + Cloud $100",
    defaultCostUsd: 249.99,
    defaultFlowCredits: 10000,
    defaultCloudCredit: 100,
  },
  "AI Plus": {
    tier: "AI Plus",
    label: "Google AI Plus",
    summary: "Gemini + 1 Antigravity 子池 + Flow 200",
    defaultCostUsd: 9.99,
    defaultFlowCredits: 200,
    defaultCloudCredit: null,
  },
  Custom: {
    tier: "Custom",
    label: "自定义空白模板",
    summary: "仅创建基础账号框架，自由添加额度池",
    defaultCostUsd: null,
    defaultFlowCredits: null,
    defaultCloudCredit: null,
  },
};

export function buildCoreTemplatePools(
  planTier: PlanTier,
  billingDay: number | null | undefined,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
  overrides?: {
    flowCreditsTotal?: number | null;
    cloudCreditTotal?: number | null;
  },
): PoolSeedInput[] {
  if (planTier === "Custom") {
    return [];
  }

  const resetDay =
    billingDay && billingDay >= 1 && billingDay <= 31
      ? billingDay
      : getZonedParts(now, timeZone).day;

  const monthlyResetAt = computeInitialNextResetAt(
    { resetType: "monthly_day", resetDayOfMonth: resetDay },
    now,
    timeZone,
  );

  const pools: PoolSeedInput[] = [
    {
      category: "gemini",
      layer: "core",
      enabled: true,
      name: "Gemini 网页端",
      poolKey: "gemini_web",
      mode: "status",
      status: "full",
      percentage: 100,
      resetType: "rolling_cooldown",
      cooldownHours: 5,
      windowHours: 5,
      windowLabel: "5h",
      nextResetAt: null,
      alertDaysBeforeReset: 0,
      sortOrder: 0,
      lastUpdatedBy: "manual",
    },
    {
      category: "antigravity",
      layer: "core",
      enabled: true,
      name: "Antigravity · Gemini 池",
      poolKey: "ag_gemini",
      mode: "status",
      status: "full",
      percentage: 100,
      resetType: "rolling_cooldown",
      cooldownHours: 5,
      windowHours: 5,
      windowLabel: "5h",
      nextResetAt: null,
      alertDaysBeforeReset: 0,
      sortOrder: 1,
      lastUpdatedBy: "manual",
    },
  ];

  if (planTier === "AI Pro" || planTier === "AI Ultra") {
    pools.push({
      category: "antigravity",
      layer: "core",
      enabled: true,
      name: "Antigravity · Claude/第三方池",
      poolKey: "ag_claude",
      mode: "status",
      status: "full",
      percentage: 100,
      resetType: "rolling_cooldown",
      cooldownHours: 5,
      windowHours: 5,
      windowLabel: "5h",
      nextResetAt: null,
      alertDaysBeforeReset: 0,
      sortOrder: 2,
      lastUpdatedBy: "manual",
    });
  }

  const preset = PLAN_PRESETS[planTier];
  const flowTotal = overrides?.flowCreditsTotal ?? preset.defaultFlowCredits;
  if (flowTotal && flowTotal > 0) {
    pools.push({
      category: "credits",
      layer: "core",
      enabled: true,
      name: "Google Flow Credits",
      poolKey: "flow_credits",
      mode: "numeric",
      percentage: 100,
      remainingValue: flowTotal,
      totalValue: flowTotal,
      unit: "Credits",
      quickStep: 50,
      quickStepSecondary: 100,
      resetType: "monthly_day",
      resetDayOfMonth: resetDay,
      windowHours: 720,
      windowLabel: "月度",
      nextResetAt: monthlyResetAt,
      alertDaysBeforeReset: 5,
      sortOrder: 3,
      lastUpdatedBy: "manual",
    });
  }

  const cloudTotal = overrides?.cloudCreditTotal ?? preset.defaultCloudCredit;
  if (cloudTotal && cloudTotal > 0) {
    pools.push({
      category: "cloud_credit",
      layer: "core",
      enabled: true,
      name: "Google Cloud 月度赠金",
      poolKey: "cloud_credit",
      mode: "numeric",
      percentage: 100,
      remainingValue: cloudTotal,
      totalValue: cloudTotal,
      unit: "USD",
      quickStep: 1,
      quickStepSecondary: 5,
      resetType: "monthly_day",
      resetDayOfMonth: resetDay,
      windowHours: 720,
      windowLabel: "月度",
      nextResetAt: monthlyResetAt,
      alertDaysBeforeReset: 5,
      sortOrder: 4,
      lastUpdatedBy: "manual",
    });
  }

  return pools;
}
