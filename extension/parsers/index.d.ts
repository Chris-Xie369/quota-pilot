export type CollectorSource =
  | "developer"
  | "colab"
  | "ai_studio"
  | "google_ai_credits"
  | "google_flow"
  | "google_one"
  | "gemini_web"
  | "cloud_billing";

export interface PageSnapshot {
  url: string;
  title?: string;
  bodyText: string;
  accountHints?: string[];
  alertTexts?: string[];
  capturedAt?: string;
}

export interface ParsedPoolPayload {
  poolKey: string;
  category?: string;
  layer?: string;
  name?: string;
  mode?: string;
  status?: string;
  percentage?: number;
  remainingValue?: number;
  totalValue?: number;
  unit?: string;
  quickStep?: number;
  quickStepSecondary?: number;
  resetType?: string;
  cooldownHours?: number;
  dailyResetTime?: string;
  resetDayOfMonth?: number;
  windowHours?: number;
  windowLabel?: string;
  nextResetAt?: string;
  [key: string]: unknown;
}

export interface ParsedSourceResult {
  source: CollectorSource | "google_auth" | null;
  matched: boolean;
  blocked: boolean;
  blockReason?: "needs_login" | "captcha";
  detectedEmail: string | null;
  account: {
    planTier?: "AI Pro" | "AI Ultra" | "AI Plus" | "Custom";
    monthlyCost?: number;
    currency?: "USD" | "CNY";
    billingDay?: number;
    renewalDate?: string;
    expiryDate?: string;
    billingProvider?: string;
  };
  pools: ParsedPoolPayload[];
  summary: string;
  warnings: string[];
}

export const SOURCE_META: Record<
  CollectorSource,
  {
    key: CollectorSource;
    label: string;
    url: string;
    priority: number;
    defaultEnabled: boolean;
  }
>;

export function normalizeAccountKey(value: string): string;
export function detectSourceFromUrl(
  rawUrl: string,
): CollectorSource | "google_auth" | null;
export function detectAuthOrCaptcha(snapshot: PageSnapshot): {
  blocked: boolean;
  reason?: "needs_login" | "captcha";
  message?: string;
};
export function extractDetectedEmail(
  snapshot: PageSnapshot,
  source: CollectorSource | "google_auth" | null,
): string | null;
export function parseGoogleAiCreditsSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): Omit<ParsedSourceResult, "blocked">;
export function parseGoogleFlowSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): Omit<ParsedSourceResult, "blocked">;
export function parseGoogleOneSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): Omit<ParsedSourceResult, "blocked">;
export function parseGeminiWebSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): Omit<ParsedSourceResult, "blocked">;
export function parseCloudBillingSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): Omit<ParsedSourceResult, "blocked">;
export function buildDesktopTransfer(snapshot: PageSnapshot): string;
export function parsePageSnapshot(
  snapshot: PageSnapshot,
  now?: Date,
): ParsedSourceResult;
export function buildBatchSyncPayload(params: {
  accountKey: string;
  chromeProfile?: string | null;
  parsedResults: ParsedSourceResult[];
  source?: string;
  syncStatus?: "manual" | "synced" | "stale" | "needs_login" | "error";
  syncError?: string | null;
}): Record<string, unknown>;
