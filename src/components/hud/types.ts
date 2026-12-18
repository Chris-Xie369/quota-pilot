import {
  computeAccountRingMetrics,
  isRealPoolSource,
  type AccountRingMetrics,
} from "@/lib/quota/hud-metrics";
import { comparePoolDisplayOrder } from "@/lib/quota/pace";
import { formatCurrency } from "@/lib/utils";
import { subscriptionDue } from "@/lib/quota/alerts";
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

export interface ChromeProfileOption {
  directory: string;
  displayName: string;
  email?: string | null;
}

export interface AppUpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion?: string | null;
  notes?: string | null;
  publishedAt?: string | null;
}

export interface AppUpdateProgress {
  stage: "downloading" | "installing" | "restarting";
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
}

export interface DesktopBridgeStatus {
  appVersion?: string | null;
  chromeNotices?: Record<string, string>;
  verifiedGoogleIds?: string[];
  agyVerifiedId?: string | null;
  /** Verification history never selects the local client. */
  agyVerifiedIds?: string[];
  agyCheckedAt?: Record<string, string>;
  agyPolling?: boolean;
  agyLoginBusy?: boolean;
  agyLoginNoBrowser?: boolean;
  agyLoginUrl?: string | null;
  agyPollError?: string | null;
  chromeConnected?: boolean;
  chromeProfileBindings?: Record<string, string>;
  lastGeminiWebId?: string | null;
  collectorBusy?: boolean;
  collectorError?: string | null;
  localProfileIds?: string[];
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
  agyBindingConfirmed?: boolean;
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

export type ManualPoolInput = Pick<QuotaPoolDto, "poolKey" | "category" | "name" | "mode" | "resetType" | "layer"> &
  Partial<Pick<QuotaPoolDto, "percentage" | "status" | "cooldownHours" | "windowHours" | "remainingValue" | "totalValue" | "quickStep" | "unit" | "nextResetAt">>;

export interface AccountRenamePatch {
  billingDay?: number | null;
  renewalDate?: string | null;
  expiryDate?: string | null;
  monthlyCost?: number | null;
  currency?: string;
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
  selectedAccountId?: string | null;
  agyLoginNoBrowser?: boolean;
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
  onOpenSource?: (source: string, accountId?: string) => Promise<void>;
  onListChromeEmails?: () => Promise<string[]>;
  onImportPage?: (batch: unknown) => Promise<void>;
  onAddEmails?: (emails: string[]) => Promise<void>;
  onAddPool?: (account: AccountDto, pool: ManualPoolInput) => Promise<void>;
  onCancelCollector?: () => Promise<void>;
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
  onMinimizeWindow?: () => Promise<void> | void;
  onCloseToTray?: () => Promise<void> | void;
  onStartWindowDrag?: () => Promise<void> | void;
  onSelectAccount?: (accountId: string) => Promise<void> | void;
  onTriggerAgyLogin?: (
    targetEmail?: string | null,
    accountId?: string | null,
  ) => Promise<void> | void;
  onSubmitAgyLoginCode?: (code: string) => Promise<void> | void;
  onCancelAgyLogin?: () => Promise<void> | void;
  onListChromeProfiles?: () => Promise<ChromeProfileOption[]>;
  onSetAccountChromeProfile?: (
    accountId: string,
    profileDir: string | null,
  ) => Promise<void> | void;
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
  appUpdate?: AppUpdateInfo | null;
  appUpdateProgress?: AppUpdateProgress | null;
  onCheckAppUpdate?: () => Promise<AppUpdateInfo | null>;
  onInstallAppUpdate?: () => Promise<void>;
  onDismissAppUpdate?: () => void;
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
  bg: "#0F131A",
  surface: "#161B24",
  surface2: "#1D2431",
  chrome: "#0C1017",
  accent: "#06B6D4",
  accentSoft: "rgba(6, 182, 212, 0.14)",
  border: "rgba(148, 163, 184, 0.12)",
  borderStrong: "rgba(148, 163, 184, 0.24)",
  text: "#F1F5F9",
  textSecondary: "#CBD5E1",
  textMuted: "#94A3B8",
  track: "rgba(148, 163, 184, 0.15)",
  tick: "#FFFFFF",
};

const LIGHT_COCKPIT_TOKENS: HudThemeTokens = {
  bg: "#F5F7FA",
  surface: "#FFFFFF",
  surface2: "#EEF2F6",
  chrome: "#F0F3F7",
  accent: "#0891B2",
  accentSoft: "rgba(8, 145, 178, 0.11)",
  border: "rgba(15, 23, 42, 0.08)",
  borderStrong: "rgba(15, 23, 42, 0.18)",
  text: "#0F172A",
  textSecondary: "#334155",
  textMuted: "#64748B",
  track: "rgba(15, 23, 42, 0.09)",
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
  return pool.poolKey === "nano_banana" || BENEFIT_CATEGORIES.has(pool.category) || BENEFIT_POOL_KEYS.has(pool.poolKey);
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
    const hasGrants = enabled.some(p => p.poolKey.startsWith("cloud_grant_") && p.remainingValue != null);
    return enabled
      .filter(p => !(hasGrants && p.poolKey === "cloud_credit") && !((p.poolKey.startsWith("cloud_grant_") || p.poolKey.startsWith("colab_expiry_")) && p.remainingValue == null))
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
    "billingProvider" | "billingDay" | "monthlyCost" | "currency" | "renewalDate" | "expiryDate"
  >,
  now: Date = new Date(),
): BillingSummaryResult | null {
  const provider = account.billingProvider?.trim() || null;
  const costText = formatCurrency(account.monthlyCost, account.currency);
  const days = subscriptionDue(account, now)?.days ?? null;
  if (days !== null && days < 0) {
    return { text: account.expiryDate ? "已到期" : "续费待核实", urgent: true };
  }
  const urgent = days !== null && days <= 7;

  if (account.expiryDate && days !== null) {
    return { text: days === 0 ? "今日到期" : `${days}d 到期`, urgent };
  }
  if (days === null && provider && costText === null) {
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

export function hasVerifiedSource(account: AccountDto, bridge?: DesktopBridgeStatus): boolean {
  if (bridge?.agyVerifiedId === account.id || bridge?.agyVerifiedIds?.includes(account.id)) return true;
  if (account.syncStatus === "needs_login") return false;
  if (bridge?.verifiedGoogleIds) return bridge.verifiedGoogleIds.includes(account.id);
  return account.syncStatus === "synced" && !!account.lastSyncedAt &&
    !!(account.accountKey?.includes("@") || account.emailHint?.includes("@"));
}

export type AccountConnectionState = "cli_live" | "synced" | "needs_login" | "pending";

export function getAccountConnectionState(
  account: AccountDto,
  bridge?: DesktopBridgeStatus,
): { state: AccountConnectionState; label: string } {
  if (bridge?.agyVerifiedId === account.id) {
    return { state: "cli_live", label: "本机 CLI" };
  }
  if (account.syncStatus === "needs_login") {
    return { state: "needs_login", label: "需重登" };
  }
  if (hasVerifiedSource(account, bridge)) {
    return { state: "synced", label: "已同步" };
  }
  return { state: "pending", label: "待同步" };
}

export function sortAccountsForSwitcher(
  accounts: AccountDto[],
  bridge?: DesktopBridgeStatus,
): AccountDto[] {
  const rank = (account: AccountDto): number => {
    if (bridge?.agyVerifiedId === account.id) return 0;
    if (hasVerifiedSource(account, bridge)) return 1;
    if (account.syncStatus === "needs_login") return 2;
    return 3;
  };
  return accounts
    .slice()
    .sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);
}

export function resolveActiveAccountId(params: {
  accounts: AccountDto[];
  selectedId: string | null;
  prevAgyVerifiedId: string | null;
  bridge?: DesktopBridgeStatus;
}): string | null {
  const { accounts, selectedId, prevAgyVerifiedId, bridge } = params;
  if (accounts.length === 0) return null;

  const hasId = (id: string | null | undefined): id is string =>
    Boolean(id && accounts.some((a) => a.id === id));

  const nextAgyId = bridge?.agyVerifiedId ?? null;
  if (nextAgyId && nextAgyId !== prevAgyVerifiedId && hasId(nextAgyId)) {
    return nextAgyId;
  }

  if (hasId(selectedId)) {
    return selectedId;
  }

  if (hasId(nextAgyId)) {
    return nextAgyId;
  }

  if (hasId(bridge?.lastGeminiWebId)) {
    return bridge!.lastGeminiWebId!;
  }

  return sortAccountsForSwitcher(accounts, bridge)[0]?.id ?? null;
}

export function resolveAgDisplayAccount(params: {
  selectedAccount: AccountDto;
  agyLiveAccount: AccountDto | null;
  viewMode: "live" | "selected";
}): { account: AccountDto; isLive: boolean; canToggle: boolean } {
  const { selectedAccount, agyLiveAccount, viewMode } = params;
  const canToggle = Boolean(
    agyLiveAccount && agyLiveAccount.id !== selectedAccount.id,
  );
  if (agyLiveAccount && (viewMode === "live" || !canToggle)) {
    return { account: agyLiveAccount, isLive: true, canToggle };
  }
  return { account: selectedAccount, isLive: false, canToggle };
}

export function resolveAgyActionLabel(params: {
  isCurrentCli: boolean;
  hasHistory: boolean;
}): "切换 CLI" | "登录 CLI" | null {
  if (params.isCurrentCli) return null;
  return params.hasHistory ? "切换 CLI" : "登录 CLI";
}

function getAccountAgMetrics(
  account: AccountDto,
  now: Date,
): { bottleneckPct: number; agAutoReset: boolean } | null {
  const agPools = filterAccountPoolsForHudTab(account.pools, "agy");
  if (agPools.length === 0) return null;
  const metrics = computeAccountRingMetrics({ ...account, pools: agPools }, now);
  const agAutoReset = agPools.some((pool) => pool.lastUpdatedBy === "auto_reset");
  return {
    bottleneckPct: metrics.bottleneckPct,
    agAutoReset,
  };
}

export function resolveRecommendedSpareAccountId(
  accounts: AccountDto[],
  bridge?: DesktopBridgeStatus,
  now: Date = new Date(),
): string | null {
  const cliAccount = accounts.find((acc) => bridge?.agyVerifiedId === acc.id);
  if (!cliAccount) return null;
  const cliMetrics = getAccountAgMetrics(cliAccount, now);
  if (!cliMetrics || cliMetrics.bottleneckPct >= 40) return null;

  let bestId: string | null = null;
  let bestPct = -1;
  for (const acc of accounts) {
    if (acc.id === cliAccount.id || acc.syncStatus === "needs_login") continue;
    const m = getAccountAgMetrics(acc, now);
    if (
      !m ||
      m.bottleneckPct < 50 ||
      m.bottleneckPct <= cliMetrics.bottleneckPct
    ) {
      continue;
    }
    if (m.bottleneckPct > bestPct) {
      bestPct = m.bottleneckPct;
      bestId = acc.id;
    }
  }
  return bestId;
}

export function getAccountSwitcherSummary(
  account: AccountDto,
  bridge?: DesktopBridgeStatus,
  now: Date = new Date(),
  recommendedSpareId?: string | null,
): {
  bottleneckPct: number | null;
  agAutoReset: boolean;
  isRecommended: boolean;
} {
  const corePools = filterAccountPoolsForHudTab(account.pools, "all");
  const agPools = filterAccountPoolsForHudTab(account.pools, "agy");
  const metrics =
    corePools.length > 0
      ? computeAccountRingMetrics({ ...account, pools: corePools }, now)
      : null;
  const agAutoReset = agPools.some((pool) => pool.lastUpdatedBy === "auto_reset");
  const targetRecommended =
    recommendedSpareId !== undefined ? recommendedSpareId : null;
  return {
    bottleneckPct: metrics ? metrics.bottleneckPct : null,
    agAutoReset,
    isRecommended: Boolean(targetRecommended && targetRecommended === account.id),
  };
}

export function resolveClientAccounts(
  accounts: AccountDto[], markedGemini: string, bridge: DesktopBridgeStatus,
) {
  const gemini = accounts.find(a => a.id === (markedGemini || bridge.lastGeminiWebId))?.id ?? "";
  if (bridge.hasPendingAgySnapshot) return { gemini, agy: "", agySource: "待确认" };
  const email = normalizeIdentityEmail(bridge.agyActiveEmail);
  const reported = email && accounts.find(a =>
    normalizeIdentityEmail(a.accountKey?.includes("@") ? a.accountKey : a.emailHint) === email);
  if (reported) return { gemini, agy: reported.id, agySource: "上报" };
  const bound = bridge.agyBindingConfirmed && accounts.find(a => a.id === bridge.agyBoundAccountId);
  return { gemini, agy: bound ? bound.id : "", agySource: bound ? "指定" : "未指定" };
}

export function newAccountEmails(raw: string, accounts: AccountDto[]): string[] {
  const known = new Set(accounts.flatMap(a => [a.emailHint, a.accountKey]).map(normalizeIdentityEmail));
  const entries = raw.trim().toLowerCase().split(/[\s,，;；]+/).filter(Boolean);
  if (entries.some(e => e.length > 120 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(e))) {
    throw new Error("请检查邮箱格式，例如 name@gmail.com");
  }
  return [...new Set(entries)].filter(e => !known.has(e));
}

/**
 * Determine whether an account represents the currently active live Antigravity session.
 * The Google web login status is independent of an explicitly chosen AG account.
 */
export function isAccountAgyLive(
  account: Pick<AccountDto, "id" | "accountKey" | "emailHint" | "syncStatus">,
  bridgeStatus?: Pick<DesktopBridgeStatus, "agyActiveEmail" | "agyBoundAccountId" | "hasPendingAgySnapshot" | "agyBindingConfirmed">,
): boolean {
  if (bridgeStatus?.hasPendingAgySnapshot) return false;
  const activeEmail = normalizeIdentityEmail(bridgeStatus?.agyActiveEmail);
  if (activeEmail) {
    return normalizeIdentityEmail(account.accountKey?.includes("@") ? account.accountKey : account.emailHint) === activeEmail;
  }
  return Boolean(
    bridgeStatus?.agyBoundAccountId &&
      account.id === bridgeStatus.agyBoundAccountId &&
      (bridgeStatus.agyBindingConfirmed ?? account.syncStatus === "synced"),
  );
}

/**
 * Determine whether an individual telemetry pool should render as live real-time data
 * rather than a dimmed non-live snapshot.
 */
export function isHudPoolLive(
  pool: Pick<QuotaPoolDto, "category" | "lastUpdatedBy">,
  account: Pick<AccountDto, "id" | "accountKey" | "emailHint" | "syncStatus">,
  bridgeStatus?: Pick<DesktopBridgeStatus, "agyActiveEmail" | "agyBoundAccountId" | "hasPendingAgySnapshot" | "agyBindingConfirmed">,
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
