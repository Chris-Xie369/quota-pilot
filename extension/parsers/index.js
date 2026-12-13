import {
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  extractDetectedEmail,
  normalizeAccountKey,
} from "./common.js";
import { parseBalance, parseImageUsage } from "./balance.js";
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

// A user-triggered, local hand-off. Exclude page text, URLs and diagnostic records.
export function buildDesktopTransfer(snapshot) {
  const parsed = parsePageSnapshot(snapshot);
  const avatars = new Set((snapshot.accountHints || [])
    .filter(h => /Google\s*(?:account|账号|账户|帳戶|帳號)/i.test(h))
    .map(h => extractDetectedEmail({accountHints:[h]}, "gemini_web")).filter(Boolean));
  const avatar = avatars.size === 1 ? [...avatars][0] : null;
  if (parsed.blocked || !avatar || parsed.detectedEmail !== avatar) {
    throw new Error("无法确认当前账号，请在已登录的 Google 用量页重试");
  }
  if (!parsed.notice && !parsed.pools.length && !Object.keys(parsed.account).length) {
    throw new Error("此页没有读到额度或订阅，请打开 Gemini 用量或 Google One 订阅页");
  }
  const data = buildBatchSyncPayload({ accountKey: avatar, parsedResults: [parsed], source: "chrome_extension" });
  return JSON.stringify({ ...data, notice:parsed.notice, pageSource: parsed.source, capturedAt: snapshot.capturedAt || new Date().toISOString() });
}

export const SOURCE_META = {
  developer: { key:"developer", label:"开发者权益", url:"https://me.developers.google.com/benefits", priority:3, defaultEnabled:false },
  colab: { key:"colab", label:"Colab 计算单元", url:"https://colab.research.google.com/signup", priority:2, defaultEnabled:true },
  ai_studio: { key:"ai_studio", label:"AI Studio 预付余额", url:"https://aistudio.google.com/billing", priority:3, defaultEnabled:false },
  google_ai_credits: {
    key: "google_ai_credits",
    label: "Google AI Credits",
    url: "https://one.google.com/ai/activity",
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
    case "developer":
    case "colab":
    case "ai_studio":
      return { blocked:false, ...parseBalance(snapshot, source) };
    case "google_ai_credits":
      return { blocked: false, ...parseGoogleAiCreditsSnapshot(snapshot, now) };
    case "google_flow":
      return { blocked: false, ...parseGoogleFlowSnapshot(snapshot, now) };
    case "google_one":
      return { blocked: false, ...parseGoogleOneSnapshot(snapshot, now) };
    case "gemini_web": {
      const result = parseGeminiWebSnapshot(snapshot, now);
      const image = parseImageUsage(snapshot);
      if (image) {
        result.matched = true;
        result.pools.push(image);
        result.summary = result.pools.length === 1 ? image.name : result.summary + " · " + image.name;
      }
      return { blocked: false, ...result };
    }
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
    if (!res || typeof res !== "object" || res.blocked) continue;
    if (res.detectedEmail && normalizedKey.includes("@") && normalizeAccountKey(res.detectedEmail) !== normalizedKey) {
      throw new Error("多个页面的登录账号不一致，已停止同步");
    }

    if (res.account && typeof res.account === "object") {
      if (res.account.planTier) mergedAccount.planTier = res.account.planTier;
      if (res.account.monthlyCost !== undefined) {
        mergedAccount.monthlyCost = res.account.monthlyCost;
      }
      if (res.account.currency) mergedAccount.currency = res.account.currency;
      if (res.account.billingDay !== undefined) {
        mergedAccount.billingDay = res.account.billingDay;
      }
      if (res.account.renewalDate) mergedAccount.renewalDate = res.account.renewalDate;
      if (res.account.expiryDate) mergedAccount.expiryDate = res.account.expiryDate;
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
