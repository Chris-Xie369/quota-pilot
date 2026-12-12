import { isRealPoolSource, type AccountRingMetrics } from "@/lib/quota/hud-metrics";
import { comparePoolDisplayOrder } from "@/lib/quota/pace";
import { formatCurrency, getDaysUntilBilling } from "@/lib/utils";
import type {
  AccountDto,
  AlertItem,
  PlanTier,
  QuotaPoolDto,
  QuotaStatus,
  RecommendationItem,
} from "@/types/quota";

export type HudFilterMode = "all" | "gemini" | "agy" | "benefits";
export type HudThemeMode = "dark" | "light" | "system";

export interface DesktopBridgeStatus {
  collectorBusy?: boolean;
  collectorAvailable?: boolean;
  refreshingAccountId?: string | null;
  refreshProgressLabel?: string | null;
  pinned?: boolean;
  shortcut?: string;
  autostartEnabled?: boolean;
  autoRefreshEnabled?: boolean;
  intervalMinutes?: number;
  maxConcurrency?: number;
  includeCloudBilling?: boolean;
  trayShowRemaining?: boolean;
  agyHooksInstalled?: boolean;
  agyActiveEmail?: string | null;
  agyBoundAccountId?: string | null;
  hasPendingAgySnapshot?: boolean;
  pendingAgySummary?: string | null;
  agyConflictWarning?: string | null;
  cloudSyncUrl?: string;
  cloudSyncApiKey?: string;
  cloudSyncApiKeySet?: boolean;
  cloudSyncState?: "idle" | "syncing" | "synced" | "offline" | "disabled";
  lastCloudSyncAt?: string | null;
  lastCloudSyncError?: string | null;
}

export interface PoolCalibrationPatch {
  status?: QuotaStatus;
  percentage?: number;
  remainingValue?: number;
  delta?: number;
  nextResetAt?: string | null;
  adjustMinutes?: number;
}

export interface AccountRenamePatch {
  name?: string;
  colorTag?: string;
  emailHint?: string | null;
  planTier?: PlanTier;
}

export interface DesktopConfigPatch {
  theme?: HudThemeMode;
  hotkey?: string;
  autostartEnabled?: boolean;
  autoRefreshEnabled?: boolean;
  intervalMinutes?: number;
  maxConcurrency?: number;
  includeCloudBilling?: boolean;
  trayShowRemaining?: boolean;
  agyBoundAccountId?: string | null;
  cloudSyncUrl?: string;
  cloudSyncApiKey?: string;
}

export interface WebSettingsPatch {
  defaultResetAlertDays?: number;
  billingAlertDays?: number;
  expiringSoonHours?: number;
}

export interface HudHostAdapter {
  mode: "desktop" | "web";
  onRefreshAll?: () => Promise<void> | void;
  onRefreshAccount?: (account: AccountDto) => Promise<void> | void;
  onConnectGoogle?: () => Promise<void> | void;
  onReloginAccount?: (account: AccountDto) => Promise<void> | void;
  onCopyEmail?: (email: string, account: AccountDto) => Promise<void> | void;
  onUpdatePool?: (
    pool: QuotaPoolDto,
    patch: PoolCalibrationPatch,
  ) => Promise<void> | void;
  onRenameAccount?: (
    account: AccountDto,
    patch: AccountRenamePatch,
  ) => Promise<void> | void;
  onDeleteAccount?: (account: AccountDto) => Promise<void> | void;
  onReorderAccount?: (
    account: AccountDto,
    direction: "up" | "down",
    orderedIds: string[],
  ) => Promise<void> | void;
  onCleanupManualPools?: () => Promise<{ removedCount?: number } | void> | void;
  onDismissAlert?: (alert: AlertItem) => Promise<void> | void;
  onTogglePin?: () => Promise<void> | void;
  onChangeTheme?: (theme: HudThemeMode) => Promise<void> | void;
  onInstallAgyHooks?: (forceReplace?: boolean) => Promise<void> | void;
  onUninstallAgyHooks?: () => Promise<void> | void;
  onBindPendingAgy?: (accountId: string) => Promise<void> | void;
  onSaveDesktopConfig?: (patch: DesktopConfigPatch) => Promise<void> | void;
  onSaveWebSettings?: (patch: WebSettingsPatch) => Promise<void> | void;
  onPushCloudNow?: () => Promise<void> | void;
  onPullCloudNow?: () => Promise<void> | void;
  onExportBackup?: () => Promise<string | void> | void;
  onImportBackup?: (rawJson: string) => Promise<void> | void;
  onLock?: () => Promise<void> | void;
}

export interface BillingSummaryResult {
  text: string;
  urgent: boolean;
}

export interface PilotCallout {
  sceneKey: string;
  prefix: string;
  accountId: string;
  accountName: string;
  emailHint: string | null;
  colorTag: string;
  expiringSoon: boolean;
  percentage: number;
  label: string;
}

export interface HudThemeTokens {
  bg: string;
  surface: string;
  surface2: string;
  chrome: string;
  accent: string;
  accentSoft: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  track: string;
  tick: string;
}

const DARK_COCKPIT_TOKENS: HudThemeTokens = {
  bg: "#0D1119",
  surface: "#131924",
  surface2: "#192130",
  chrome: "#0A0D14",
  accent: "#06B6D4",
  accentSoft: "rgba(6, 182, 212, 0.16)",
  border: "rgba(148, 163, 184, 0.14)",
  borderStrong: "rgba(148, 163, 184, 0.28)",
  text: "#F1F5F9",
  textSecondary: "#CBD5E1",
  textMuted: "#94A3B8",
  track: "rgba(148, 163, 184, 0.16)",
  tick: "#FFFFFF",
};

const LIGHT_COCKPIT_TOKENS: HudThemeTokens = {
  bg: "#F6F8FB",
  surface: "#FFFFFF",
  surface2: "#EEF2F7",
  chrome: "#EFF3F8",
  accent: "#0891B2",
  accentSoft: "rgba(8, 145, 178, 0.12)",
  border: "rgba(15, 23, 42, 0.10)",
  borderStrong: "rgba(15, 23, 42, 0.22)",
  text: "#0F172A",
  textSecondary: "#334155",
  textMuted: "#64748B",
  track: "rgba(15, 23, 42, 0.10)",
  tick: "#0F172A",
};

export function getHudThemeTokens(resolvedTheme: "dark" | "light"): HudThemeTokens {
  return resolvedTheme === "light" ? LIGHT_COCKPIT_TOKENS : DARK_COCKPIT_TOKENS;
}

const BENEFIT_CATEGORIES = new Set(["credits", "cloud_credit", "colab"]);
const BENEFIT_POOL_KEYS = new Set([
  "ai_credits",
  "ag_ai_credits",
  "flow_credits",
  "cloud_credit",
  "colab_cu",
]);

function isBenefitPool(pool: QuotaPoolDto): boolean {
  return BENEFIT_CATEGORIES.has(pool.category) || BENEFIT_POOL_KEYS.has(pool.poolKey);
}

/**
 * Filter and sort an account's quota pools for the active Radar Telemetry HUD tab.
 * Excludes Credits/Cloud/Colab from telemetry bar tabs ("all" | "gemini" | "agy").
 */
export function filterAccountPoolsForHudTab(
  pools: QuotaPoolDto[],
  filter: HudFilterMode,
): QuotaPoolDto[] {
  const enabled = pools.filter((pool) => pool.enabled);

  if (filter === "benefits") {
    return enabled
      .filter((pool) => isBenefitPool(pool))
      .slice()
      .sort(comparePoolDisplayOrder);
  }

  const telemetryPools = enabled.filter(
    (pool) =>
      !isBenefitPool(pool) &&
      (pool.layer === "core" || isRealPoolSource(pool)),
  );

  const filtered = telemetryPools.filter((pool) => {
    if (filter === "gemini") return pool.category === "gemini";
    if (filter === "agy") return pool.category === "antigravity";
    return true;
  });

  return filtered.slice().sort(comparePoolDisplayOrder);
}

/**
 * Format compact billing/renewal text and urgency flag (<= 7 days) for the HUD Benefits column.
 */
export function formatBillingSummary(
  account: Pick<
    AccountDto,
    "billingProvider" | "billingDay" | "monthlyCost" | "currency"
  >,
  now: Date = new Date(),
): BillingSummaryResult | null {
  const provider = account.billingProvider?.trim() || null;
  const costText = formatCurrency(account.monthlyCost, account.currency);
  const days = getDaysUntilBilling(account.billingDay, now);
  const urgent = days !== null && days <= 7;

  if (provider && costText === null) {
    return {
      text: provider === "运营商代付" ? "运营商代付" : `代付 · ${provider}`,
      urgent,
    };
  }

  if (days !== null) {
    const dayPart = days === 0 ? "今日续费" : `${days}d 续费`;
    return {
      text: costText ? `${dayPart} · ${costText}` : dayPart,
      urgent,
    };
  }

  if (costText) {
    return {
      text: provider ? `${costText}/月 · ${provider}` : `${costText}/月`,
      urgent: false,
    };
  }

  return null;
}

function buildPilotCallout(
  item: RecommendationItem,
  accounts: AccountDto[],
  prefix: string,
): PilotCallout | null {
  if (!item.best) return null;
  const best = item.best;
  const matched = accounts.find((acc) => acc.id === best.accountId);
  return {
    sceneKey: item.sceneKey,
    prefix,
    accountId: best.accountId,
    accountName: best.accountName,
    emailHint: matched?.emailHint ?? null,
    colorTag: best.colorTag,
    expiringSoon: best.expiringSoon,
    percentage: best.percentage,
    label: `${prefix}→${best.accountName}`,
  };
}

function defaultScenePrefix(sceneKey: string, multiAgy: boolean): string {
  if (sceneKey.startsWith("gemini")) return "Gem";
  if (sceneKey.startsWith("ag_")) {
    if (!multiAgy) return "AG";
    if (sceneKey.includes("claude")) return "AG·Cld";
    return "AG·Gem";
  }
  return sceneKey;
}

/**
 * Select up to 2 top pilot recommendation pills (preferring 1 Gemini Web + 1 Antigravity)
 * and resolve each account's emailHint for 1-click copy.
 */
export function pickPilotCallouts(
  recommendations: RecommendationItem[],
  accounts: AccountDto[] = [],
): PilotCallout[] {
  const live = recommendations.filter((item) => item.best !== null);
  if (live.length === 0) return [];

  const geminiPick =
    live.find((item) => item.sceneKey === "gemini_web") ??
    live
      .filter((item) => item.sceneKey.startsWith("gemini"))
      .sort((a, b) => Number(b.best?.expiringSoon) - Number(a.best?.expiringSoon))[0] ??
    null;

  const agCandidates = live.filter((item) => item.sceneKey.startsWith("ag_"));
  const agPick =
    agCandidates.find((item) => item.best?.expiringSoon) ??
    agCandidates.find((item) => item.sceneKey === "ag_gemini") ??
    agCandidates.find((item) => item.sceneKey === "ag_claude") ??
    agCandidates[0] ??
    null;

  if (geminiPick && agPick) {
    const first = buildPilotCallout(geminiPick, accounts, "Gem");
    const second = buildPilotCallout(agPick, accounts, "AG");
    return [first, second].filter((c): c is PilotCallout => c !== null);
  }

  const fallbackPicks = live.slice(0, 2);
  const agCount = fallbackPicks.filter((i) => i.sceneKey.startsWith("ag_")).length;
  return fallbackPicks
    .map((item) =>
      buildPilotCallout(
        item,
        accounts,
        defaultScenePrefix(item.sceneKey, agCount > 1),
      ),
    )
    .filter((c): c is PilotCallout => c !== null);
}

function normalizeIdentityEmail(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Determine whether an account represents the currently active live Antigravity session.
 * Checks agyActiveEmail against both accountKey and emailHint case-insensitively,
 * falling back to agyBoundAccountId only when agyActiveEmail is absent and syncStatus is "synced".
 */
export function isAccountAgyLive(
  account: Pick<AccountDto, "id" | "accountKey" | "emailHint" | "syncStatus">,
  bridgeStatus?: Pick<DesktopBridgeStatus, "agyActiveEmail" | "agyBoundAccountId">,
): boolean {
  const activeEmail = normalizeIdentityEmail(bridgeStatus?.agyActiveEmail);
  if (activeEmail) {
    return (
      normalizeIdentityEmail(account.accountKey) === activeEmail ||
      normalizeIdentityEmail(account.emailHint) === activeEmail
    );
  }
  return Boolean(
    bridgeStatus?.agyBoundAccountId &&
      account.id === bridgeStatus.agyBoundAccountId &&
      account.syncStatus === "synced",
  );
}

/**
 * Determine whether an individual telemetry pool should render as live real-time data
 * rather than a dimmed non-live snapshot.
 */
export function isHudPoolLive(
  pool: Pick<QuotaPoolDto, "category" | "lastUpdatedBy">,
  account: Pick<AccountDto, "id" | "accountKey" | "emailHint" | "syncStatus">,
  bridgeStatus?: Pick<DesktopBridgeStatus, "agyActiveEmail" | "agyBoundAccountId">,
): boolean {
  if (!isRealPoolSource(pool)) {
    return false;
  }
  if (pool.category === "antigravity") {
    return isAccountAgyLive(account, bridgeStatus);
  }
  return account.syncStatus === "synced";
}

/**
 * Parse a numeric text input preserving explicit 0 while rejecting empty,
 * whitespace, non-finite, or out-of-range values.
 */
export function parseFiniteNumberInput(
  raw: string,
  options?: { min?: number; max?: number; round?: boolean },
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  const value = options?.round ? Math.round(parsed) : parsed;
  if (options?.min !== undefined && value < options.min) return null;
  if (options?.max !== undefined && value > options.max) return null;
  return value;
}

/**
 * Resolve outer 7d ring color strictly from outerWeeklyPct (never bottleneck severity).
 */
export function resolveOuterRingColor(metrics: AccountRingMetrics): string {
  if (!metrics.hasLiveData && metrics.outerWeeklyPct === 100) {
    return "#64748B";
  }
  if (metrics.outerWeeklyPct <= 15) {
    return "#F43F5E";
  }
  if (metrics.outerWeeklyPct < 35) {
    return "#F59E0B";
  }
  return "#10B981";
}

/**
 * Resolve inner 5h ring color strictly from innerShortPct.
 */
export function resolveInnerRingColor(
  metrics: AccountRingMetrics,
  isDark: boolean,
): string {
  if (!metrics.hasLiveData && metrics.innerShortPct === 100) {
    return "#94A3B8";
  }
  if (metrics.innerShortPct <= 15) {
    return "#F43F5E";
  }
  if (metrics.innerShortPct < 35) {
    return "#F59E0B";
  }
  return isDark ? "#06B6D4" : "#0891B2";
}
