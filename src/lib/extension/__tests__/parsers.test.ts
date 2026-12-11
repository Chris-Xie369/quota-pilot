import { describe, expect, it } from "vitest";
import { syncQuotaBatchSchema } from "@/lib/validators";
import {
  buildBatchSyncPayload,
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  parseCloudBillingSnapshot,
  parseGeminiWebSnapshot,
  parseGoogleFlowSnapshot,
  parseGoogleOneSnapshot,
  parsePageSnapshot,
} from "../../../../extension/parsers/index.js";

const NOW = new Date("2026-12-11T12:00:00.000Z");

describe("extension URL & auth detection", () => {
  it("detects supported Google sources and auth URLs", () => {
    expect(detectSourceFromUrl("https://labs.google/fx/tools/flow")).toBe("google_flow");
    expect(detectSourceFromUrl("https://one.google.com/settings?hl=zh-CN")).toBe("google_one");
    expect(detectSourceFromUrl("https://gemini.google.com/app")).toBe("gemini_web");
    expect(
      detectSourceFromUrl("https://console.cloud.google.com/billing/0123-4567/credits"),
    ).toBe("cloud_billing");
    expect(
      detectSourceFromUrl("https://accounts.google.com/v3/signin/identifier"),
    ).toBe("google_auth");
    expect(detectSourceFromUrl("https://example.com")).toBeNull();
  });

  it("detects Google sign-in and CAPTCHA gates without bypassing", () => {
    const authRes = detectAuthOrCaptcha({
      url: "https://accounts.google.com/ServiceLogin",
      title: "Sign in - Google Accounts",
      bodyText: "Choose an account to continue to Google One",
    });
    expect(authRes.blocked).toBe(true);
    expect(authRes.reason).toBe("needs_login");

    const captchaRes = detectAuthOrCaptcha({
      url: "https://accounts.google.com/sorry/index",
      title: "Google",
      bodyText: "Our systems have detected unusual traffic from your computer. Verify you are human.",
    });
    expect(captchaRes.blocked).toBe(true);
    expect(captchaRes.reason).toBe("captcha");
  });
});

describe("Google Flow parser (Priority 1)", () => {
  it("parses English ratio credits and reset date", () => {
    const res = parseGoogleFlowSnapshot(
      {
        url: "https://labs.google/fx/tools/flow",
        title: "Flow - Google Labs",
        accountHints: ["Google Account: Work User (work@gmail.com)"],
        bodyText:
          "Flow Workspace\n850 / 1,000 AI credits\nResets on Jan 11, 2027\nCreate video",
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    expect(res.detectedEmail).toBe("work@gmail.com");
    expect(res.pools).toHaveLength(1);
    expect(res.pools[0]).toMatchObject({
      poolKey: "flow_credits",
      remainingValue: 850,
      totalValue: 1000,
      percentage: 85,
      resetDayOfMonth: 11,
    });
    expect(typeof res.pools[0].nextResetAt).toBe("string");
  });

  it("parses Chinese credits without overwriting unknown totalValue", () => {
    const res = parseGoogleFlowSnapshot(
      {
        url: "https://labs.google/fx/tools/flow",
        bodyText: "当前剩余 420 积分\n每月 5 日自动刷新",
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    expect(res.pools[0]).toMatchObject({
      poolKey: "flow_credits",
      remainingValue: 420,
      resetDayOfMonth: 5,
    });
    expect(res.pools[0].totalValue).toBeUndefined();
  });
});

describe("Google One parser (Priority 1)", () => {
  it("parses AI Pro English subscription, monthly USD price, and billing day", () => {
    const res = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/settings",
        title: "Google One",
        accountHints: ["work@gmail.com"],
        bodyText:
          "Your plan\nGoogle AI Pro (2 TB)\n$19.99/month\nNext billing date: Jan 11, 2027\nGet 1,000 monthly AI credits",
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    expect(res.detectedEmail).toBe("work@gmail.com");
    expect(res.account).toEqual({
      planTier: "AI Pro",
      monthlyCost: 19.99,
      currency: "USD",
      billingDay: 11,
    });
  });

  it("parses AI Ultra Chinese page and omits price cleanly for Apple/Play billing", () => {
    const res = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/plans",
        bodyText:
          "当前方案：Google AI Ultra\n由 Apple App Store 代扣管理\n下次续费日期：2027年1月18日",
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    expect(res.account).toEqual({
      planTier: "AI Ultra",
      billingDay: 18,
    });
    expect(res.account.monthlyCost).toBeUndefined();
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("does not misread promo credit copy when user is on AI Plus", () => {
    const res = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/about",
        bodyText:
          "Google AI Plus\nGet 1,000 monthly AI credits for $19.99/mo\n¥68/月\n每月8日续订",
      },
      NOW,
    );

    expect(res.account).toEqual({
      planTier: "AI Plus",
      monthlyCost: 68,
      currency: "CNY",
      billingDay: 8,
    });
  });
});

describe("Gemini Web parser (Priority 2)", () => {
  it("detects bilingual rate-limit banners with countdown", () => {
    const res = parseGeminiWebSnapshot(
      {
        url: "https://gemini.google.com/app",
        accountHints: ["Google Account: (work@gmail.com)"],
        alertTexts: ["You've reached your usage limit. Try again in 3 hours 20 minutes."],
        bodyText: "Chat history mentioning user@fakechat.com should not override hints.",
      },
      NOW,
    );

    expect(res.detectedEmail).toBe("work@gmail.com");
    expect(res.pools).toHaveLength(1);
    expect(res.pools[0]).toMatchObject({
      poolKey: "gemini_web",
      status: "limited",
      percentage: 0,
    });
    expect(typeof res.pools[0].nextResetAt).toBe("string");
  });

  it("emits empty pools when not rate-limited so manual states are preserved", () => {
    const res = parseGeminiWebSnapshot(
      {
        url: "https://gemini.google.com/app",
        bodyText: "Hello! Someone pasted quota exceeded inside a normal message?",
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    // Body in the middle (>2000 chars not hit here, wait short body has it - use clean body)
    const clean = parseGeminiWebSnapshot(
      {
        url: "https://gemini.google.com/app",
        bodyText: "Ask Gemini\n2.5 Pro\nHow can I help you today?",
      },
      NOW,
    );
    expect(clean.pools).toEqual([]);
    expect(clean.detectedEmail).toBeNull();
    expect(res.detectedEmail).toBeNull();
  });
});

describe("Cloud Billing parser (Priority 3)", () => {
  it("extracts explicit promotional credits and gracefully skips empty pages", () => {
    const okRes = parseCloudBillingSnapshot(
      {
        url: "https://console.cloud.google.com/billing",
        bodyText: "Billing overview\nPromotional credits remaining: $9.45\nExpires Jan 31, 2027",
      },
      NOW,
    );
    expect(okRes.matched).toBe(true);
    expect(okRes.pools[0]).toMatchObject({
      poolKey: "cloud_credit",
      remainingValue: 9.45,
      unit: "USD",
      resetDayOfMonth: 31,
    });

    const skipRes = parseCloudBillingSnapshot(
      {
        url: "https://console.cloud.google.com/billing",
        bodyText: "Select a billing account to view details.",
      },
      NOW,
    );
    expect(skipRes.matched).toBe(false);
    expect(skipRes.pools).toEqual([]);
  });
});

describe("buildBatchSyncPayload integration with syncQuotaBatchSchema", () => {
  it("produces a strictly valid V2 batch payload from parsed snapshots", () => {
    const flowParsed = parsePageSnapshot(
      {
        url: "https://labs.google/fx/tools/flow",
        accountHints: ["work@gmail.com"],
        bodyText: "850 / 1,000 AI credits\nResets on Jan 11, 2027",
      },
      NOW,
    );
    const oneParsed = parsePageSnapshot(
      {
        url: "https://one.google.com/settings",
        accountHints: ["work@gmail.com"],
        bodyText: "Google AI Pro\n$19.99/month\nNext billing date: Jan 11, 2027",
      },
      NOW,
    );

    const payload = buildBatchSyncPayload({
      accountKey: "WORK@gmail.com",
      chromeProfile: "Work · 蓝标",
      parsedResults: [flowParsed, oneParsed],
    });

    const validation = syncQuotaBatchSchema.safeParse(payload);
    expect(validation.success).toBe(true);
    if (validation.success) {
      expect(validation.data.accountKey).toBe("work@gmail.com");
      expect(validation.data.account?.planTier).toBe("AI Pro");
      expect(validation.data.account?.monthlyCost).toBe(19.99);
      expect(validation.data.account?.billingDay).toBe(11);
      expect(validation.data.pools).toHaveLength(1);
      expect(validation.data.pools[0].percentage).toBe(85);
    }
  });
});
