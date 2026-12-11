import {
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  extractDetectedEmail,
  normalizeAccountKey,
} from "./common.js";
import { parseCloudBillingSnapshot } from "./cloud-billing.js";
import { parseGeminiWebSnapshot } from "./gemini-web.js";
import { parseGoogleAiCreditsSnapshot } from "./google-ai-credits.js";
import { parseGoogleFlowSnapshot } from "./google-flow.js";
import { parseGoogleOneSnapshot } from "./google-one.js";

export {
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  extractDetectedEmail,
  normalizeAccountKey,
  parseCloudBillingSnapshot,
  parseGeminiWebSnapshot,
  parseGoogleAiCreditsSnapshot,
  parseGoogleFlowSnapshot,
  parseGoogleOneSnapshot,
};

export const SOURCE_META = {
  google_ai_credits: {
    key: "google_ai_credits",
    label: "Google AI Credits",
    url: "https://one.google.com/ai/credits",
    priority: 1,
    defaultEnabled: true,
  },
  google_flow: {
    key: "google_flow",
    label: "Google Flow",
    url: "https://flow.google.com/",
    priority: 2,
    defaultEnabled: false,
  },
  google_one: {
    key: "google_one",
    label: "Google One",
    url: "https://one.google.com/settings?expand=upgrade",
    priority: 1,
    defaultEnabled: true,
  },
  gemini_web: {
    key: "gemini_web",
    label: "Gemini 用量",
    url: "https://gemini.google.com/usage",
    priority: 1,
    defaultEnabled: true,
  },
  cloud_billing: {
    key: "cloud_billing",
    label: "Cloud Billing",
    url: "https://console.cloud.google.com/billing",
    priority: 3,
    defaultEnabled: false,
  },
};

/**
 * Parse a DOM/text snapshot captured from a Google page.
 */
export function parsePageSnapshot(snapshot, now = new Date()) {
  const url = typeof snapshot?.url === "string" ? snapshot.url : "";
  const source = detectSourceFromUrl(url);
  const authCheck = detectAuthOrCaptcha(snapshot);

  if (authCheck.blocked) {
    return {
      source: source || "google_auth",
      matched: false,
      blocked: true,
      blockReason: authCheck.reason,
      detectedEmail: extractDetectedEmail(snapshot, source),
      account: {},
      pools: [],
      summary: authCheck.message,
      warnings: [authCheck.message],
    };
  }

  switch (source) {
    case "google_ai_credits":
      return { blocked: false, ...parseGoogleAiCreditsSnapshot(snapshot, now) };
    case "google_flow":
      return { blocked: false, ...parseGoogleFlowSnapshot(snapshot, now) };
    case "google_one":
      return { blocked: false, ...parseGoogleOneSnapshot(snapshot, now) };
    case "gemini_web":
      return { blocked: false, ...parseGeminiWebSnapshot(snapshot, now) };
    case "cloud_billing":
      return { blocked: false, ...parseCloudBillingSnapshot(snapshot, now) };
    default:
      return {
        source: null,
        matched: false,
        blocked: false,
        detectedEmail: null,
        account: {},
        pools: [],
        summary: "当前页面不在支持的 Google 数据源范围内",
        warnings: ["当前 URL 不属于 AI Credits / Flow / Google One / Gemini / Cloud Billing"],
      };
  }
}

/**
 * Merge one or more parsed source results into a valid V2 POST /api/v1/quota/sync batch payload.
 */
export function buildBatchSyncPayload({
  accountKey,
  chromeProfile,
  parsedResults,
  source = "chrome_extension",
  syncStatus = "synced",
  syncError = null,
}) {
  const normalizedKey = normalizeAccountKey(accountKey);
  if (!normalizedKey) {
    throw new Error("accountKey 不能为空");
  }

  const mergedAccount = {
    emailHint: normalizedKey,
  };
  if (typeof chromeProfile === "string" && chromeProfile.trim()) {
    mergedAccount.chromeProfile = chromeProfile.trim();
  }

  const poolMap = new Map();

  for (const res of parsedResults || []) {
    if (!res || typeof res !== "object") continue;

    if (res.account && typeof res.account === "object") {
      if (res.account.planTier) mergedAccount.planTier = res.account.planTier;
      if (res.account.monthlyCost !== undefined) {
        mergedAccount.monthlyCost = res.account.monthlyCost;
      }
      if (res.account.currency) mergedAccount.currency = res.account.currency;
      if (res.account.billingDay !== undefined) {
        mergedAccount.billingDay = res.account.billingDay;
      }
      if (res.account.billingProvider) {
        mergedAccount.billingProvider = res.account.billingProvider;
      }
    }

    if (Array.isArray(res.pools)) {
      for (const pool of res.pools) {
        if (!pool || !pool.poolKey) continue;
        const existing = poolMap.get(pool.poolKey) || {};
        poolMap.set(pool.poolKey, { ...existing, ...pool });
      }
    }
  }

  return {
    mode: "batch",
    accountKey: normalizedKey,
    source,
    account: mergedAccount,
    syncStatus,
    syncError,
    pools: Array.from(poolMap.values()),
  };
}
