import { z } from "zod";

export const planTierSchema = z.enum(["AI Pro", "AI Ultra", "AI Plus", "Custom"]);

export const poolCategorySchema = z.enum([
  "gemini",
  "antigravity",
  "credits",
  "cloud_credit",
  "colab",
  "agent",
  "daily_feature",
  "custom",
]);

export const poolLayerSchema = z.enum(["core", "optional"]);
export const poolModeSchema = z.enum(["status", "numeric"]);
export const quotaStatusSchema = z.enum(["full", "half", "low", "limited"]);
export const resetTypeSchema = z.enum([
  "rolling_cooldown",
  "daily",
  "monthly_day",
  "manual",
]);
export const accountSyncStatusSchema = z.enum([
  "manual",
  "synced",
  "stale",
  "needs_login",
  "error",
]);

const optionalTrimmedString = z
  .string()
  .trim()
  .max(120)
  .nullish()
  .transform((v) => (v && v.length > 0 ? v : null));

const optionalPreserveUndefinedTrimmedString = z
  .union([z.string().trim().max(120), z.null()])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    return v && v.length > 0 ? v : null;
  });

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, "账号别名不能为空").max(60),
  emailHint: optionalTrimmedString,
  chromeProfile: optionalTrimmedString,
  colorTag: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, "颜色格式需为 #RRGGBB")
    .default("#3B82F6"),
  planTier: planTierSchema.default("AI Pro"),
  ecosystemTags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  billingDay: z.number().int().min(1).max(31).nullish(),
  renewalDate: z.string().date().nullish(),
  expiryDate: z.string().date().nullish(),
  monthlyCost: z.number().min(0).max(100_000).nullish(),
  currency: z.enum(["USD", "CNY"]).nullish().default("USD"),
  applyTemplate: z.boolean().default(true),
  flowCreditsTotal: z.number().positive().max(1_000_000).nullish(),
  enabledOptionalPoolKeys: z.array(z.string().trim().min(1).max(60)).default([]),
});

export const updateAccountSchema = z.object({
  name: z.string().trim().min(1, "账号别名不能为空").max(60).optional(),
  emailHint: optionalPreserveUndefinedTrimmedString,
  chromeProfile: optionalPreserveUndefinedTrimmedString,
  colorTag: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, "颜色格式需为 #RRGGBB")
    .optional(),
  planTier: planTierSchema.optional(),
  ecosystemTags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  billingDay: z.number().int().min(1).max(31).nullish(),
  renewalDate: z.string().date().nullish(),
  expiryDate: z.string().date().nullish(),
  monthlyCost: z.number().min(0).max(100_000).nullish(),
  currency: z.enum(["USD", "CNY"]).nullish(),
  enabledOptionalPoolKeys: z.array(z.string().trim().min(1).max(60)).optional(),
});

export const reorderAccountsSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1),
});

export const createPoolSchema = z.object({
  accountId: z.string().uuid(),
  category: poolCategorySchema.default("custom"),
  layer: poolLayerSchema.default("optional"),
  name: z.string().trim().min(1, "额度池名称不能为空").max(60),
  poolKey: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{2,48}$/)
    .optional(),
  mode: poolModeSchema,
  status: quotaStatusSchema.optional().default("full"),
  percentage: z.number().min(0).max(100).optional(),
  nextResetAt: z.string().datetime({ offset: true }).nullable().optional(),
  remainingValue: z.number().min(0).max(10_000_000).nullish(),
  totalValue: z.number().min(0).max(10_000_000).nullish(),
  unit: z.string().trim().max(20).nullish(),
  quickStep: z.number().positive().max(100_000).nullish(),
  quickStepSecondary: z.number().positive().max(100_000).nullish(),
  resetType: resetTypeSchema.default("rolling_cooldown"),
  cooldownHours: z.number().positive().max(720).nullish(),
  dailyResetTime: z
    .string()
    .trim()
    .regex(/^\d{1,2}:\d{2}$/)
    .nullish(),
  resetDayOfMonth: z.number().int().min(1).max(31).nullish(),
  windowHours: z.number().positive().max(8760).nullish(),
  windowLabel: z.string().trim().max(16).nullish(),
  alertDaysBeforeReset: z.number().int().min(0).max(30).optional(),
});

export const updatePoolSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  enabled: z.boolean().optional(),
  status: quotaStatusSchema.optional(),
  percentage: z.number().min(0).max(100).optional(),
  remainingValue: z.number().min(0).max(10_000_000).optional(),
  totalValue: z.number().min(0).max(10_000_000).optional(),
  delta: z.number().min(-10_000_000).max(10_000_000).optional(),
  unit: z.string().trim().max(20).nullish(),
  quickStep: z.number().positive().max(100_000).nullish(),
  quickStepSecondary: z.number().positive().max(100_000).nullish(),
  resetType: resetTypeSchema.optional(),
  cooldownHours: z.number().positive().max(720).nullish(),
  dailyResetTime: z
    .string()
    .trim()
    .regex(/^\d{1,2}:\d{2}$/)
    .nullish(),
  resetDayOfMonth: z.number().int().min(1).max(31).nullish(),
  windowHours: z.number().positive().max(8760).nullish(),
  windowLabel: z.string().trim().max(16).nullish(),
  nextResetAt: z.string().datetime({ offset: true }).nullable().optional(),
  adjustMinutes: z.number().int().min(-43_200).max(43_200).optional(),
  alertDaysBeforeReset: z.number().int().min(0).max(30).optional(),
});

export const updateSettingsSchema = z.object({
  defaultResetAlertDays: z.number().int().min(0).max(30).optional(),
  billingAlertDays: z.number().int().min(0).max(30).optional(),
  expiringSoonHours: z.number().int().min(1).max(24).optional(),
});

export const loginSchema = z.object({
  passcode: z.string().min(1, "请输入访问口令"),
});

const backupPoolSchema = z.object({
  id: z.string().uuid().optional(),
  category: poolCategorySchema,
  layer: poolLayerSchema,
  enabled: z.boolean(),
  name: z.string().trim().min(1).max(60),
  poolKey: z.string().trim().min(1).max(60),
  mode: poolModeSchema,
  status: quotaStatusSchema.nullable().optional(),
  percentage: z.number().min(0).max(100).nullable().optional(),
  remainingValue: z.number().min(0).max(10_000_000).nullable().optional(),
  totalValue: z.number().min(0).max(10_000_000).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  quickStep: z.number().positive().max(100_000).nullable().optional(),
  quickStepSecondary: z.number().positive().max(100_000).nullable().optional(),
  resetType: resetTypeSchema,
  cooldownHours: z.number().positive().max(720).nullable().optional(),
  dailyResetTime: z.string().max(10).nullable().optional(),
  resetDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  windowHours: z.number().positive().max(8760).nullable().optional(),
  windowLabel: z.string().max(16).nullable().optional(),
  nextResetAt: z.string().datetime({ offset: true }).nullable().optional(),
  alertDaysBeforeReset: z.number().int().min(0).max(30).default(0),
  alertDismissedCycle: z.string().max(16).nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  lastUpdatedBy: z.enum(["manual", "api", "auto_reset"]).default("manual"),
});

const backupAccountSchema = z.object({
  id: z.string().uuid().optional(),
  accountKey: z.string().trim().max(120).nullable().optional(),
  name: z.string().trim().min(1).max(60),
  emailHint: z.string().max(120).nullable().optional(),
  chromeProfile: z.string().max(120).nullable().optional(),
  colorTag: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default("#3B82F6"),
  planTier: planTierSchema,
  ecosystemTags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  billingDay: z.number().int().min(1).max(31).nullable().optional(),
  renewalDate: z.string().date().nullish(),
  expiryDate: z.string().date().nullish(),
  monthlyCost: z.number().min(0).max(100_000).nullable().optional(),
  currency: z.enum(["USD", "CNY"]).nullable().optional(),
  billingProvider: optionalPreserveUndefinedTrimmedString,
  billingAlertDismissedCycle: z.string().max(16).nullable().optional(),
  lastSyncedAt: z.string().datetime({ offset: true }).nullable().optional(),
  syncStatus: accountSyncStatusSchema.optional().default("manual"),
  lastSyncError: z.string().max(240).nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  pools: z.array(backupPoolSchema),
});

export const backupPayloadSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  exportedAt: z.string().optional(),
  settings: z
    .object({
      defaultResetAlertDays: z.number().int().min(0).max(30),
      billingAlertDays: z.number().int().min(0).max(30),
      expiringSoonHours: z.number().int().min(1).max(24),
    })
    .optional(),
  accounts: z.array(backupAccountSchema),
});

export const syncQuotaSchema = z
  .object({
    mode: z.literal("single").optional(),
    accountId: z.string().uuid().optional(),
    accountName: z.string().trim().min(1).max(60).optional(),
    poolKey: z.string().trim().min(1).max(60),
    status: quotaStatusSchema.optional(),
    percentage: z.number().min(0).max(100).optional(),
    remainingValue: z.number().min(0).max(10_000_000).optional(),
    nextResetAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .refine((data) => Boolean(data.accountId || data.accountName), {
    message: "必须提供 accountId 或 accountName",
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.percentage !== undefined ||
      data.remainingValue !== undefined ||
      data.nextResetAt !== undefined,
    {
      message: "至少提供 status、percentage、remainingValue 或 nextResetAt 之一",
    },
  );

export const syncBatchPoolSchema = z.object({
  poolKey: z.string().trim().min(1).max(60),
  category: poolCategorySchema.optional(),
  layer: poolLayerSchema.optional(),
  name: z.string().trim().min(1).max(60).optional(),
  mode: poolModeSchema.optional(),
  status: quotaStatusSchema.optional(),
  percentage: z.number().min(0).max(100).optional(),
  remainingValue: z.number().min(0).max(10_000_000).optional(),
  totalValue: z.number().min(0).max(10_000_000).optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  quickStep: z.number().positive().max(100_000).nullable().optional(),
  quickStepSecondary: z.number().positive().max(100_000).nullable().optional(),
  resetType: resetTypeSchema.optional(),
  cooldownHours: z.number().positive().max(720).nullable().optional(),
  dailyResetTime: z
    .string()
    .trim()
    .regex(/^\d{1,2}:\d{2}$/)
    .nullable()
    .optional(),
  resetDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  windowHours: z.number().positive().max(8760).nullable().optional(),
  windowLabel: z.string().trim().max(16).nullable().optional(),
  nextResetAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const syncQuotaBatchSchema = z.object({
  mode: z.literal("batch"),
  accountKey: z.string().trim().min(1, "accountKey 不能为空").max(120),
  source: z.string().trim().max(40).optional(),
  account: z
    .object({
      defaultName: z.string().trim().min(1).max(60).optional(),
      emailHint: optionalPreserveUndefinedTrimmedString,
      chromeProfile: optionalPreserveUndefinedTrimmedString,
      planTier: planTierSchema.optional(),
      billingProvider: optionalPreserveUndefinedTrimmedString,
      monthlyCost: z.number().min(0).max(100_000).nullable().optional(),
      currency: z.enum(["USD", "CNY"]).nullable().optional(),
      billingDay: z.number().int().min(1).max(31).nullable().optional(),
      renewalDate: z.string().date().nullish(),
      expiryDate: z.string().date().nullish(),
    })
    .optional(),
  syncStatus: accountSyncStatusSchema.optional().default("synced"),
  syncError: z.string().trim().max(240).nullable().optional(),
  pools: z.array(syncBatchPoolSchema).max(40).default([]),
});

export const syncSnapshotPoolSchema = syncBatchPoolSchema.extend({
  id: z.string().uuid().optional(),
  enabled: z.boolean().optional(),
  status: quotaStatusSchema.nullable().optional(),
  percentage: z.number().min(0).max(100).nullable().optional(),
  remainingValue: z.number().min(0).max(10_000_000).nullable().optional(),
  totalValue: z.number().min(0).max(10_000_000).nullable().optional(),
  alertDaysBeforeReset: z.number().int().min(0).max(30).optional(),
  alertDismissedCycle: z.string().max(16).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  lastUpdatedBy: z.enum(["manual", "api", "auto_reset"]).optional(),
});

export const syncSnapshotAccountSchema = z.object({
  id: z.string().uuid().optional(),
  accountKey: optionalPreserveUndefinedTrimmedString,
  name: z.string().trim().min(1, "账号别名不能为空").max(60),
  emailHint: optionalPreserveUndefinedTrimmedString,
  chromeProfile: optionalPreserveUndefinedTrimmedString,
  colorTag: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, "颜色格式需为 #RRGGBB")
    .default("#3B82F6"),
  planTier: planTierSchema.default("AI Pro"),
  ecosystemTags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  billingProvider: optionalPreserveUndefinedTrimmedString,
  monthlyCost: z.number().min(0).max(100_000).nullable().optional(),
  currency: z.enum(["USD", "CNY"]).nullable().optional(),
  billingDay: z.number().int().min(1).max(31).nullable().optional(),
  renewalDate: z.string().date().nullish(),
  expiryDate: z.string().date().nullish(),
  billingAlertDismissedCycle: z.string().max(16).nullable().optional(),
  lastSyncedAt: z.string().datetime({ offset: true }).nullable().optional(),
  syncStatus: accountSyncStatusSchema.optional().default("synced"),
  lastSyncError: z.string().trim().max(240).nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  pools: z.array(syncSnapshotPoolSchema).max(60).default([]),
});

export const syncSnapshotSchema = z.object({
  mode: z.literal("snapshot_sync"),
  source: z.string().trim().max(40).optional(),
  pruneMissingPools: z.boolean().default(true),
  pruneMissingAccounts: z.boolean().default(false),
  confirmEmptyPrune: z.boolean().default(false),
  accounts: z.array(syncSnapshotAccountSchema).max(100),
});

export type SyncSnapshotInput = z.infer<typeof syncSnapshotSchema>;
