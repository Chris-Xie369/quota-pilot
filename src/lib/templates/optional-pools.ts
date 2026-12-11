import type {
  PlanTier,
  PoolCategory,
  PoolMode,
  ResetType,
} from "@/types/quota";
import {
  computeInitialNextResetAt,
  getAppTimeZone,
} from "@/lib/quota/reset-engine";
import type { PoolSeedInput } from "@/lib/templates/plan-presets";

export interface OptionalPoolTemplate {
  poolKey: string;
  name: string;
  description: string;
  category: PoolCategory;
  mode: PoolMode;
  unit?: string;
  quickStep?: number;
  quickStepSecondary?: number;
  resetType: ResetType;
  cooldownHours?: number;
  dailyResetTime?: string;
  sortOrder: number;
  tierTotals?: Partial<Record<PlanTier, number>>;
  defaultTotal?: number;
}

export const OPTIONAL_POOL_TEMPLATES: OptionalPoolTemplate[] = [
  {
    poolKey: "colab_cu",
    name: "Google Colab 算力",
    description: "计算单元余额追踪（手动）",
    category: "colab",
    mode: "numeric",
    unit: "CU",
    quickStep: 10,
    quickStepSecondary: 25,
    resetType: "manual",
    sortOrder: 10,
    tierTotals: { "AI Pro": 100, "AI Ultra": 500, "AI Plus": 50, Custom: 100 },
    defaultTotal: 100,
  },
  {
    poolKey: "jules_agent",
    name: "Jules / Spark 智能体",
    description: "4 档状态 + 冷却倒计时",
    category: "agent",
    mode: "status",
    resetType: "rolling_cooldown",
    cooldownHours: 24,
    sortOrder: 11,
  },
  {
    poolKey: "image_gen",
    name: "图片生成与编辑 (Nano Banana 3)",
    description: "每日刷新计数（Plus 50 / Pro 100 / Ultra 1000）",
    category: "daily_feature",
    mode: "numeric",
    unit: "次",
    quickStep: 5,
    quickStepSecondary: 20,
    resetType: "daily",
    dailyResetTime: "00:00",
    sortOrder: 12,
    tierTotals: { "AI Plus": 50, "AI Pro": 100, "AI Ultra": 1000, Custom: 100 },
    defaultTotal: 100,
  },
  {
    poolKey: "veo_video",
    name: "Veo 视频生成",
    description: "每日刷新计数（Pro 3 / Ultra 5）",
    category: "daily_feature",
    mode: "numeric",
    unit: "次",
    quickStep: 1,
    resetType: "daily",
    dailyResetTime: "00:00",
    sortOrder: 13,
    tierTotals: { "AI Plus": 1, "AI Pro": 3, "AI Ultra": 5, Custom: 3 },
    defaultTotal: 3,
  },
  {
    poolKey: "deep_research",
    name: "Deep Research 深度研究",
    description: "每日刷新计数（Pro 20 / Ultra 200）",
    category: "daily_feature",
    mode: "numeric",
    unit: "次",
    quickStep: 1,
    quickStepSecondary: 5,
    resetType: "daily",
    dailyResetTime: "00:00",
    sortOrder: 14,
    tierTotals: { "AI Plus": 5, "AI Pro": 20, "AI Ultra": 200, Custom: 20 },
    defaultTotal: 20,
  },
  {
    poolKey: "notebooklm_daily",
    name: "NotebookLM 每日额度",
    description: "4 档状态 + 每日刷新",
    category: "daily_feature",
    mode: "status",
    resetType: "daily",
    dailyResetTime: "00:00",
    sortOrder: 15,
  },
];

export const OPTIONAL_TEMPLATE_MAP = new Map(
  OPTIONAL_POOL_TEMPLATES.map((tpl) => [tpl.poolKey, tpl]),
);

export function buildOptionalTemplatePool(
  poolKey: string,
  planTier: PlanTier,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): PoolSeedInput | null {
  const tpl = OPTIONAL_TEMPLATE_MAP.get(poolKey);
  if (!tpl) return null;

  const nextResetAt = computeInitialNextResetAt(
    {
      resetType: tpl.resetType,
      dailyResetTime: tpl.dailyResetTime,
    },
    now,
    timeZone,
  );

  const windowHours =
    tpl.resetType === "daily"
      ? 24
      : tpl.resetType === "rolling_cooldown"
        ? (tpl.cooldownHours ?? 5)
        : undefined;
  const windowLabel =
    tpl.resetType === "daily"
      ? "每日"
      : tpl.resetType === "rolling_cooldown"
        ? `${tpl.cooldownHours ?? 5}h`
        : undefined;

  if (tpl.mode === "status") {
    return {
      category: tpl.category,
      layer: "optional",
      enabled: true,
      name: tpl.name,
      poolKey: tpl.poolKey,
      mode: "status",
      status: "full",
      percentage: 100,
      resetType: tpl.resetType,
      cooldownHours: tpl.cooldownHours,
      dailyResetTime: tpl.dailyResetTime,
      windowHours,
      windowLabel,
      nextResetAt,
      alertDaysBeforeReset: 0,
      sortOrder: tpl.sortOrder,
      lastUpdatedBy: "manual",
    };
  }

  const total = tpl.tierTotals?.[planTier] ?? tpl.defaultTotal ?? 100;
  return {
    category: tpl.category,
    layer: "optional",
    enabled: true,
    name: tpl.name,
    poolKey: tpl.poolKey,
    mode: "numeric",
    percentage: 100,
    remainingValue: total,
    totalValue: total,
    unit: tpl.unit,
    quickStep: tpl.quickStep,
    quickStepSecondary: tpl.quickStepSecondary,
    resetType: tpl.resetType,
    dailyResetTime: tpl.dailyResetTime,
    windowHours,
    windowLabel,
    nextResetAt,
    alertDaysBeforeReset: 0,
    sortOrder: tpl.sortOrder,
    lastUpdatedBy: "manual",
  };
}
