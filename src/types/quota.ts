export type PlanTier = "AI Pro" | "AI Ultra" | "AI Plus" | "Custom";

export type PoolCategory =
  | "gemini"
  | "antigravity"
  | "credits"
  | "cloud_credit"
  | "colab"
  | "agent"
  | "daily_feature"
  | "custom";

export type PoolLayer = "core" | "optional";
export type PoolMode = "status" | "numeric";
export type QuotaStatus = "full" | "half" | "low" | "limited";
export type ResetType = "rolling_cooldown" | "daily" | "monthly_day" | "manual";
export type UpdateSource = "manual" | "api" | "auto_reset";
export type AccountSyncStatus =
  | "manual"
  | "synced"
  | "stale"
  | "needs_login"
  | "error";

export interface QuotaPoolDto {
  id: string;
  accountId: string;
  category: PoolCategory;
  layer: PoolLayer;
  enabled: boolean;
  name: string;
  poolKey: string;
  mode: PoolMode;
  status: QuotaStatus | null;
  percentage: number | null;
  remainingValue: number | null;
  totalValue: number | null;
  unit: string | null;
  quickStep: number | null;
  quickStepSecondary: number | null;
  resetType: ResetType;
  cooldownHours: number | null;
  dailyResetTime: string | null;
  resetDayOfMonth: number | null;
  windowHours: number | null;
  windowLabel: string | null;
  nextResetAt: string | null;
  alertDaysBeforeReset: number;
  alertDismissedCycle: string | null;
  sortOrder: number;
  lastUpdatedBy: UpdateSource;
  updatedAt: string;
}

export interface AccountDto {
  id: string;
  accountKey: string | null;
  name: string;
  emailHint: string | null;
  chromeProfile: string | null;
  colorTag: string;
  planTier: PlanTier;
  ecosystemTags: string[];
  billingDay: number | null;
  renewalDate?: string | null;
  expiryDate?: string | null;
  monthlyCost: number | null;
  currency: string | null;
  billingProvider: string | null;
  billingAlertDismissedCycle: string | null;
  lastSyncedAt: string | null;
  syncStatus: AccountSyncStatus;
  lastSyncError: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  pools: QuotaPoolDto[];
}

export interface AppSettingDto {
  id: string;
  defaultResetAlertDays: number;
  billingAlertDays: number;
  expiringSoonHours: number;
  updatedAt: string;
}

export interface RecommendationCandidate {
  accountId: string;
  accountName: string;
  colorTag: string;
  chromeProfile: string | null;
  poolId: string;
  poolKey: string;
  poolName: string;
  status: QuotaStatus | null;
  percentage: number;
  nextResetAt: string | null;
  expiringSoon: boolean;
}

export interface RecommendationItem {
  sceneKey: string;
  sceneLabel: string;
  best: RecommendationCandidate | null;
  fastestRecovery: {
    accountName: string;
    colorTag: string;
    chromeProfile: string | null;
    nextResetAt: string;
  } | null;
}

export interface AlertItem {
  id: string;
  kind: "reset_expiring" | "billing_due";
  severity: "warning" | "danger";
  accountId: string;
  accountName: string;
  colorTag: string;
  poolId?: string;
  poolName?: string;
  title: string;
  detail: string;
  ecosystemTags?: string[];
}

export interface DashboardData {
  accounts: AccountDto[];
  recommendations: RecommendationItem[];
  alerts: AlertItem[];
  settings: AppSettingDto;
  serverTime: string;
}

export interface CollectorDiagnosticItem {
  source: string | null;
  url: string;
  detectedEmail: string | null;
  matched: boolean;
  blocked: boolean;
  summary: string;
  warnings: string[];
  bodyPreview: string;
  capturedAt: string;
}

export interface CollectorStatusResponse {
  availability: {
    available: boolean;
    chromePath: string | null;
    reason?: string;
  };
  agyAvailability?: {
    available: boolean;
    agyPath: string | null;
    reason?: string;
  };
  config: {
    autoRefreshEnabled: boolean;
    intervalMinutes: number;
    includeCloudBilling: boolean;
    agyBoundAccountId?: string | null;
  };
  boundAccountIds: string[];
  job: {
    busy: boolean;
    jobKind: "connect" | "relogin" | "refresh_one" | "refresh_all" | null;
    phase:
      | "idle"
      | "launching"
      | "waiting_login"
      | "collecting"
      | "saving"
      | "done"
      | "needs_login"
      | "error"
      | "cancelled";
    message: string;
    targetAccountId: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    lastResult: {
      ok: boolean;
      accountId?: string;
      email?: string;
      summary?: string;
      error?: string;
    } | null;
    lastDiagnostics: CollectorDiagnosticItem[];
  };
}
