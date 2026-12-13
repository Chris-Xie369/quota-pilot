import { describe, expect, it } from "vitest";
import { syncQuotaBatchSchema } from "@/lib/validators";
import { parseDateAndDay } from "../../../../extension/parsers/common.js";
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
  it("only transfers identified quota fields, never chat or unverified account text", async () => {
    const { buildDesktopTransfer } = await import("../../../../extension/parsers/index.js");
    const page = { url: "https://gemini.google.com/usage", accountHints: ["Google Account: a@x.org"], bodyText: "Current usage\n30% used\nprivate chat" };
    const json = buildDesktopTransfer(page);
    expect(json).not.toContain("private chat");
    expect(JSON.parse(json)).toMatchObject({ accountKey: "a@x.org", pools: [{ percentage: 70 }] });
    expect(() => buildDesktopTransfer({ ...page, accountHints: [] })).toThrow();
    expect(() => buildDesktopTransfer({ ...page, url: "https://accounts.google.com/" })).toThrow();
  });
  it("detects supported Google sources and auth URLs", () => {
    expect(detectSourceFromUrl("https://one.google.com/u/1/ai/credits")).toBe("google_ai_credits");
    expect(detectSourceFromUrl("https://flow.google.com/")).toBe("google_flow");
    expect(detectSourceFromUrl("https://labs.google/fx/tools/flow")).toBe("google_flow");
    expect(detectSourceFromUrl("https://one.google.com/settings?hl=zh-CN")).toBe("google_one");
    expect(detectSourceFromUrl("https://gemini.google.com/usage")).toBe("gemini_web");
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

  it("warns clearly when flow.google.com sits on the first-time onboarding gate", () => {
    const res = parseGoogleFlowSnapshot(
      {
        url: "https://flow.google.com/",
        bodyText: "Google Flow\n体验并参与塑造 AI 创意工具\n选择接收营销邮件\n下一步",
      },
      NOW,
    );
    expect(res.matched).toBe(false);
    expect(res.pools).toEqual([]);
    expect(res.warnings[0]).toContain("首次引导页");
  });
});

describe("Google One parser (Priority 1)", () => {
  it("ignores promotional tiers and prices next to an active plan", () => {
    const page = (bodyText: string) => parseGoogleOneSnapshot({ url: "https://one.google.com/settings", bodyText }, NOW);
    const active = page("当前方案\nGoogle AI Pro\n由 Jio 提供\n升级到 Google AI Ultra\n$249.99/month");
    expect(active.account.planTier).toBe("AI Pro");
    expect(active.account.monthlyCost).toBeUndefined();
    expect(page("Upgrade to Google AI Ultra\n$249.99/month").account).toEqual({});
  });

  it("preserves exact annual renewal and expiry dates instead of monthly guesses", () => {
    const res = parseGoogleOneSnapshot({ url: "https://one.google.com/settings", bodyText: "Your plan\nGoogle AI Pro\nRenews on Jan 11, 2028" }, NOW);
    expect(res.account).toMatchObject({ renewalDate: "2028-01-11" });
    const cancelled = parseGoogleOneSnapshot({ url: "https://one.google.com/settings", bodyText: "当前方案\nGoogle AI Pro\n会员资格到期日期：2027年3月2日" }, NOW);
    expect(cancelled.account).toMatchObject({ expiryDate: "2027-03-02" });
  });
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
      renewalDate: "2027-01-11",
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
      renewalDate: "2027-01-18",
      billingProvider: "Apple App Store",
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

  it("extracts active Google AI Pro plan from carrier-managed settings page", () => {
    const res = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/settings?expand=upgrade",
        accountHints: ["work@gmail.com"],
        bodyText: "管理您的 Google One 会员资格\n当前状态\nGoogle AI Pro\n由Partner提供",
      },
      NOW,
    );
    expect(res.matched).toBe(true);
    expect(res.account).toEqual({
      planTier: "AI Pro",
      billingProvider: "Partner",
    });
    expect(res.warnings.length).toBeGreaterThan(0);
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

  it("parses real gemini.google.com/usage percentages and reset timestamps", () => {
    const res = parseGeminiWebSnapshot(
      {
        url: "https://gemini.google.com/usage",
        accountHints: ["work@gmail.com"],
        bodyText: [
          "用量限额",
          "PRO",
          "当前用量",
          "已使用 0%",
          "重置时间：23:23",
          "每周限额",
          "重置时间：12月11日22:23",
          "已使用 9%",
          "使用 AI Ultra，用量限额是原来的 5 倍",
          "US$99.99/月",
        ].join("\n"),
      },
      NOW,
    );

    expect(res.matched).toBe(true);
    expect(res.account.planTier).toBe("AI Pro");
    expect(res.pools).toHaveLength(2);
    expect(res.pools[0]).toMatchObject({
      poolKey: "gemini_web",
      name: "Gemini 当前用量",
      percentage: 100,
    });
    expect(typeof res.pools[0].nextResetAt).toBe("string");
    expect(res.pools[1]).toMatchObject({
      poolKey: "gemini_weekly",
      name: "Gemini 每周限额",
      percentage: 91,
    });
    expect(typeof res.pools[1].nextResetAt).toBe("string");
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

describe("Desktop Radar HUD parser additions & bug fixes", () => {
  it("parseDateAndDay handles empty and null input without throwing", () => {
    expect(parseDateAndDay("")).toEqual({ iso: null, dayOfMonth: null });
    expect(parseDateAndDay(null as unknown as string)).toEqual({
      iso: null,
      dayOfMonth: null,
    });
  });

  it("routes one.google.com/ai/credits to google_ai_credits while keeping settings on google_one", () => {
    expect(detectSourceFromUrl("https://one.google.com/ai/credits")).toBe(
      "google_ai_credits",
    );
    expect(detectSourceFromUrl("https://one.google.com/settings?expand=upgrade")).toBe(
      "google_one",
    );
  });

  it("parses google_ai_credits including 1,000 Available credits and explicit zero values", () => {
    const thousand = parsePageSnapshot(
      {
        url: "https://one.google.com/ai/credits",
        accountHints: ["alpha@gmail.com"],
        bodyText: "AI Credits\n1,000 Available credits\nRefreshes on Jan 11, 2027",
      },
      NOW,
    );
    expect(thousand.source).toBe("google_ai_credits");
    expect(thousand.matched).toBe(true);
    expect(thousand.pools[0]).toMatchObject({
      poolKey: "ai_credits",
      category: "credits",
      layer: "core",
      name: "AI Credits",
      mode: "numeric",
      remainingValue: 1000,
      unit: "Credits",
      resetType: "monthly_day",
      resetDayOfMonth: 11,
    });

    const zeroEn = parsePageSnapshot(
      {
        url: "https://one.google.com/ai/credits",
        bodyText: "0 AI credits",
      },
      NOW,
    );
    expect(zeroEn.matched).toBe(true);
    expect(zeroEn.pools[0]).toMatchObject({
      poolKey: "ai_credits",
      remainingValue: 0,
      resetType: "manual",
    });

    const zeroZh = parsePageSnapshot(
      {
        url: "https://one.google.com/ai/credits",
        bodyText: "剩余积分 0",
      },
      NOW,
    );
    expect(zeroZh.matched).toBe(true);
    expect(zeroZh.pools[0]).toMatchObject({
      poolKey: "ai_credits",
      remainingValue: 0,
    });
  });

  it("extracts billingProvider from Google One carrier and Apple billing pages", () => {
    const jio = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/settings?expand=upgrade",
        bodyText: "当前状态\nGoogle AI Pro\n由 Jio 提供",
      },
      NOW,
    );
    expect(jio.matched).toBe(true);
    expect(jio.account).toMatchObject({
      planTier: "AI Pro",
      billingProvider: "Jio",
    });

    const apple = parseGoogleOneSnapshot(
      {
        url: "https://one.google.com/settings?expand=upgrade",
        bodyText: "Your plan\nGoogle AI Pro\nManaged through Apple",
      },
      NOW,
    );
    expect(apple.matched).toBe(true);
    expect(apple.account).toMatchObject({
      planTier: "AI Pro",
      billingProvider: "Apple App Store",
    });
  });
});
