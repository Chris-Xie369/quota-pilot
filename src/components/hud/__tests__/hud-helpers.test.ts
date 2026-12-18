import { describe, expect, it } from "vitest";
import {
  filterAccountPoolsForHudTab,
  formatBillingSummary,
  getAccountConnectionState,
  getAccountSwitcherSummary,
  isAccountAgyLive,
  isHudPoolLive,
  parseFiniteNumberInput,
  pickPilotCallouts,
  resolveActiveAccountId,
  resolveAgDisplayAccount,
  resolveAgyActionLabel,
  resolveOuterRingColor,
  resolveRecommendedSpareAccountId,
  sortAccountsForSwitcher,
} from "@/components/hud/types";
import type {
  AccountDto,
  QuotaPoolDto,
  RecommendationItem,
} from "@/types/quota";

function makePool(overrides: Partial<QuotaPoolDto>): QuotaPoolDto {
  return {
    id: overrides.id ?? "pool-1",
    accountId: overrides.accountId ?? "acc-1",
    category: overrides.category ?? "gemini",
    layer: overrides.layer ?? "core",
    enabled: overrides.enabled ?? true,
    name: overrides.name ?? "Gemini 网页端",
    poolKey: overrides.poolKey ?? "gemini_web",
    mode: overrides.mode ?? "status",
    status: overrides.status ?? "full",
    percentage: overrides.percentage ?? 100,
    remainingValue: overrides.remainingValue ?? null,
    totalValue: overrides.totalValue ?? null,
    unit: overrides.unit ?? null,
    quickStep: overrides.quickStep ?? null,
    quickStepSecondary: overrides.quickStepSecondary ?? null,
    resetType: overrides.resetType ?? "rolling_cooldown",
    cooldownHours: overrides.cooldownHours ?? 5,
    dailyResetTime: overrides.dailyResetTime ?? null,
    resetDayOfMonth: overrides.resetDayOfMonth ?? null,
    windowHours: overrides.windowHours ?? 5,
    windowLabel: overrides.windowLabel ?? "5h",
    nextResetAt: overrides.nextResetAt ?? null,
    alertDaysBeforeReset: overrides.alertDaysBeforeReset ?? 0,
    alertDismissedCycle: overrides.alertDismissedCycle ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    lastUpdatedBy: overrides.lastUpdatedBy ?? "api",
    updatedAt: overrides.updatedAt ?? "2026-12-11T00:00:00.000Z",
  };
}

function makeAccount(overrides: Partial<AccountDto>): AccountDto {
  return {
    id: overrides.id ?? "acc-1",
    accountKey: overrides.accountKey ?? "alpha@gmail.com",
    name: overrides.name ?? "主力号",
    emailHint: overrides.emailHint ?? "alpha@gmail.com",
    chromeProfile: overrides.chromeProfile ?? null,
    colorTag: overrides.colorTag ?? "#06B6D4",
    planTier: overrides.planTier ?? "AI Pro",
    ecosystemTags: overrides.ecosystemTags ?? [],
    billingDay: overrides.billingDay ?? null,
    monthlyCost: overrides.monthlyCost ?? null,
    currency: overrides.currency ?? "USD",
    billingProvider: overrides.billingProvider ?? null,
    billingAlertDismissedCycle: overrides.billingAlertDismissedCycle ?? null,
    lastSyncedAt: overrides.lastSyncedAt ?? "2026-12-11T00:00:00.000Z",
    syncStatus: overrides.syncStatus ?? "synced",
    lastSyncError: overrides.lastSyncError ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    createdAt: overrides.createdAt ?? "2026-12-11T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-11T00:00:00.000Z",
    pools: overrides.pools ?? [],
  };
}

describe("filterAccountPoolsForHudTab", () => {
  it("keeps separately verified AG accounts visible without switching the local client", async () => {
    const {hasVerifiedSource, resolveClientAccounts} = await import("../types");
    const accounts = ["a","b","c","d"].map(id => makeAccount({
      id, accountKey:id+"@example.org", emailHint:id+"@example.org", syncStatus:"manual",
    }));
    for (const ids of [["c","b"],["b","c"],["c","b","b"]]) {
      const bridge = {verifiedGoogleIds:[], agyVerifiedId:"a", agyVerifiedIds:ids,
        agyActiveEmail:"a@example.org", agyBoundAccountId:"a", agyBindingConfirmed:true};
      const visible = accounts.filter(a => hasVerifiedSource(a,bridge));
      expect(visible.map(a => a.id)).toEqual(["a","b","c"]);
      expect(resolveClientAccounts(visible, "", bridge).agy).toBe("a");
      expect(resolveClientAccounts(visible, "", {...bridge,hasPendingAgySnapshot:true}).agySource).toBe("待确认");
      const disconnected = {verifiedGoogleIds:[], agyVerifiedIds:ids};
      expect(resolveClientAccounts(visible, "", disconnected).agy).toBe("");
    }
  });
  it("shows verified accounts only, never treating a saved email or binding as login", async () => {
    const { hasVerifiedSource } = await import("../types");
    const manual = makeAccount({syncStatus:"manual",pools:[makePool({lastUpdatedBy:"manual"})]});
    expect(hasVerifiedSource(manual,{agyBoundAccountId:manual.id})).toBe(false);
    expect(hasVerifiedSource(makeAccount({syncStatus:"needs_login"}),{})).toBe(false);
    expect(hasVerifiedSource(makeAccount({syncStatus:"synced"}),{verifiedGoogleIds:[]})).toBe(false);
    expect(hasVerifiedSource(makeAccount({syncStatus:"synced"}),{verifiedGoogleIds:[manual.id]})).toBe(true);
    expect(hasVerifiedSource(manual,{agyVerifiedId:manual.id})).toBe(true);
  });
  it("keeps enabled core/real non-benefit pools in priority order for 'all', 'gemini', and 'agy'", () => {
    const pools: QuotaPoolDto[] = [
      makePool({
        id: "p-cloud",
        category: "cloud_credit",
        poolKey: "cloud_credit",
        name: "Cloud 赠金",
        mode: "numeric",
        remainingValue: 10,
        totalValue: 10,
        unit: "USD",
      }),
      makePool({
        id: "p-credits",
        category: "credits",
        poolKey: "ai_credits",
        name: "AI Credits",
        mode: "numeric",
        remainingValue: 1000,
        totalValue: 1000,
        unit: "Credits",
      }),
      makePool({
        id: "p-ag-claude",
        category: "antigravity",
        poolKey: "ag_claude",
        name: "AG Claude",
      }),
      makePool({
        id: "p-gemini-weekly",
        category: "gemini",
        poolKey: "gemini_weekly",
        name: "Gemini 7d",
        windowHours: 168,
        windowLabel: "7d",
      }),
      makePool({
        id: "p-gemini-web",
        category: "gemini",
        poolKey: "gemini_web",
        name: "Gemini 5h",
      }),
      makePool({
        id: "p-ag-gemini",
        category: "antigravity",
        poolKey: "ag_gemini",
        name: "AG Gemini",
      }),
      makePool({
        id: "p-colab",
        category: "colab",
        layer: "optional",
        poolKey: "colab_cu",
        name: "Colab CU",
        lastUpdatedBy: "manual",
      }),
      makePool({
        id: "p-manual-opt",
        category: "daily_feature",
        layer: "optional",
        poolKey: "image_gen",
        name: "图片生成",
        lastUpdatedBy: "manual",
      }),
      makePool({
        id: "p-disabled",
        category: "gemini",
        poolKey: "gemini_disabled",
        name: "已禁用池",
        enabled: false,
      }),
    ];

    const allKeys = filterAccountPoolsForHudTab(pools, "all").map((p) => p.poolKey);
    expect(allKeys).toEqual([
      "gemini_web",
      "gemini_weekly",
      "ag_gemini",
      "ag_claude",
    ]);

    const geminiKeys = filterAccountPoolsForHudTab(pools, "gemini").map(
      (p) => p.poolKey,
    );
    expect(geminiKeys).toEqual(["gemini_web", "gemini_weekly"]);

    const agyKeys = filterAccountPoolsForHudTab(pools, "agy").map((p) => p.poolKey);
    expect(agyKeys).toEqual(["ag_gemini", "ag_claude"]);

    const benefitKeys = filterAccountPoolsForHudTab(pools, "benefits").map(
      (p) => p.poolKey,
    );
    expect(benefitKeys).toEqual(["ai_credits", "cloud_credit", "colab_cu"]);
  });

  it("returns empty array when account has zero pools matching the filter", () => {
    const geminiOnly = [
      makePool({
        id: "p-1",
        category: "gemini",
        poolKey: "gemini_web",
      }),
    ];

    expect(filterAccountPoolsForHudTab(geminiOnly, "agy")).toEqual([]);
    expect(filterAccountPoolsForHudTab([], "all")).toEqual([]);
  });

  it("includes optional telemetry pools updated by auto_reset as real pools", () => {
    const pools = [
      makePool({
        id: "p-opt-reset",
        category: "gemini",
        layer: "optional",
        poolKey: "gemini_pro_optional",
        name: "Gemini Optional",
        lastUpdatedBy: "auto_reset",
      }),
      makePool({
        id: "p-opt-manual",
        category: "gemini",
        layer: "optional",
        poolKey: "gemini_manual_optional",
        name: "Gemini Manual",
        lastUpdatedBy: "manual",
      }),
    ];

    expect(filterAccountPoolsForHudTab(pools, "all").map((p) => p.id)).toEqual([
      "p-opt-reset",
    ]);
  });
});

describe("formatBillingSummary", () => {
  it("keeps new account emails unique and excludes both saved keys and email hints", async () => {
    const { newAccountEmails } = await import("../types");
    expect(newAccountEmails("a@x.org， B@x.org\nb@x.org; C@x.org", [
      makeAccount({ accountKey: "A@x.org", emailHint: "c@x.org" }),
    ])).toEqual(["b@x.org"]);
    expect(() => newAccountEmails("bad address", [])).toThrow();
  });
  it("shows the date before the provider, without rolling a fixed expiry into another month", () => {
    const a = makeAccount({ billingProvider: "Jio", billingDay: 13 });
    expect(formatBillingSummary(a, new Date("2026-12-10T12:00:00"))?.text).toContain("3d 续费");
    expect(formatBillingSummary({ ...a, expiryDate: "2026-12-09" }, new Date("2026-12-10T12:00:00"))?.text).toContain("已到期");
  });
  const now = new Date("2026-12-10T12:00:00");

  it("formats carrier/store billing provider when monthlyCost is null", () => {
    const jioAccount = makeAccount({
      billingProvider: "Jio",
      monthlyCost: null,
      billingDay: null,
    });

    expect(formatBillingSummary(jioAccount, now)).toEqual({
      text: "代付 · Jio",
      urgent: false,
    });
  });

  it("formats upcoming renewal countdown with cost and flags <= 7 days as urgent", () => {
    const urgentAccount = makeAccount({
      billingDay: 15,
      monthlyCost: 99.99,
      currency: "USD",
    });
    expect(formatBillingSummary(urgentAccount, now)).toEqual({
      text: "5d 续费 · $99.99",
      urgent: true,
    });

    const boundaryUrgent = makeAccount({
      billingDay: 17,
      monthlyCost: 19.99,
      currency: "USD",
    });
    expect(formatBillingSummary(boundaryUrgent, now)).toEqual({
      text: "7d 续费 · $19.99",
      urgent: true,
    });

    const relaxedAccount = makeAccount({
      billingDay: 18,
      monthlyCost: 19.99,
      currency: "USD",
    });
    expect(formatBillingSummary(relaxedAccount, now)).toEqual({
      text: "8d 续费 · $19.99",
      urgent: false,
    });
  });

  it("returns null when no billing day, cost, or provider is configured", () => {
    const emptyBilling = makeAccount({
      billingProvider: null,
      billingDay: null,
      monthlyCost: null,
    });

    expect(formatBillingSummary(emptyBilling, now)).toBeNull();
  });
});

describe("pickPilotCallouts", () => {
  const accounts: AccountDto[] = [
    makeAccount({
      id: "acc-main",
      name: "主力号",
      emailHint: "alpha@gmail.com",
      colorTag: "#06B6D4",
    }),
    makeAccount({
      id: "acc-alt",
      name: "备用号",
      emailHint: "dev@gmail.com",
      colorTag: "#10B981",
    }),
    makeAccount({
      id: "acc-studio",
      name: "工作室",
      emailHint: "studio@gmail.com",
      colorTag: "#8B5CF6",
    }),
  ];

  it("caps output at 2 pills, preferring Gemini Web + Antigravity and resolving emailHint", () => {
    const recommendations: RecommendationItem[] = [
      {
        sceneKey: "ag_gemini",
        sceneLabel: "Antigravity · Gemini",
        best: {
          accountId: "acc-main",
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          poolId: "pool-ag-gem",
          poolKey: "ag_gemini",
          poolName: "Antigravity · Gemini",
          status: "full",
          percentage: 92,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "ag_claude",
        sceneLabel: "Antigravity · Claude",
        best: {
          accountId: "acc-studio",
          accountName: "工作室",
          colorTag: "#8B5CF6",
          chromeProfile: null,
          poolId: "pool-ag-cld",
          poolKey: "ag_claude",
          poolName: "Antigravity · Claude",
          status: "full",
          percentage: 85,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "gemini_web",
        sceneLabel: "Gemini 网页端",
        best: {
          accountId: "acc-alt",
          accountName: "备用号",
          colorTag: "#10B981",
          chromeProfile: null,
          poolId: "pool-gem",
          poolKey: "gemini_web",
          poolName: "Gemini 网页端",
          status: "full",
          percentage: 88,
          nextResetAt: "2026-12-10T15:00:00.000Z",
          expiringSoon: true,
        },
        fastestRecovery: null,
      },
    ];

    const pills = pickPilotCallouts(recommendations, accounts);
    expect(pills).toHaveLength(2);
    expect(pills[0]).toMatchObject({
      sceneKey: "gemini_web",
      prefix: "Gem",
      accountId: "acc-alt",
      accountName: "备用号",
      emailHint: "dev@gmail.com",
      expiringSoon: true,
      label: "Gem→备用号",
    });
    expect(pills[1]).toMatchObject({
      sceneKey: "ag_gemini",
      prefix: "AG",
      accountId: "acc-main",
      accountName: "主力号",
      emailHint: "alpha@gmail.com",
      expiringSoon: false,
      label: "AG→主力号",
    });
  });

  it("ignores scenes with null best recommendation and handles single or AG-only pools", () => {
    const agOnly: RecommendationItem[] = [
      {
        sceneKey: "gemini_web",
        sceneLabel: "Gemini 网页端",
        best: null,
        fastestRecovery: {
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          nextResetAt: "2026-12-10T14:00:00.000Z",
        },
      },
      {
        sceneKey: "ag_gemini",
        sceneLabel: "Antigravity · Gemini",
        best: {
          accountId: "acc-main",
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          poolId: "pool-ag-gem",
          poolKey: "ag_gemini",
          poolName: "Antigravity · Gemini",
          status: "full",
          percentage: 90,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "ag_claude",
        sceneLabel: "Antigravity · Claude",
        best: {
          accountId: "acc-alt",
          accountName: "备用号",
          colorTag: "#10B981",
          chromeProfile: null,
          poolId: "pool-ag-cld",
          poolKey: "ag_claude",
          poolName: "Antigravity · Claude",
          status: "half",
          percentage: 60,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
    ];

    const pills = pickPilotCallouts(agOnly, accounts);
    expect(pills).toHaveLength(2);
    expect(pills.map((p) => p.sceneKey)).toEqual(["ag_gemini", "ag_claude"]);
    expect(pills[0].emailHint).toBe("alpha@gmail.com");
    expect(pills[1].emailHint).toBe("dev@gmail.com");
  });
});

describe("isAccountAgyLive & isHudPoolLive", () => {
  it("keeps the Gemini selection independent when Antigravity reports another email or lacks identity", async () => {
    const { resolveClientAccounts } = await import("../types");
    const accounts = [
      makeAccount({ id: "a", accountKey: "a@x.org", emailHint: "a@x.org" }),
      makeAccount({ id: "b", accountKey: "b@x.org", emailHint: "b@x.org" }),
    ];
    expect(resolveClientAccounts(accounts, "a", { agyActiveEmail: "B@x.org", agyBoundAccountId: "a" }))
      .toMatchObject({ gemini: "a", agy: "b", agySource: "上报" });
    expect(resolveClientAccounts(accounts, "a", { hasPendingAgySnapshot: true, agyActiveEmail: "a@x.org" }))
      .toMatchObject({ gemini: "a", agy: "", agySource: "待确认" });
    expect(resolveClientAccounts(accounts, "missing", { agyBoundAccountId: "b", agyBindingConfirmed: true }))
      .toMatchObject({ gemini: "", agy: "b", agySource: "指定" });
  });
  it("matches agyActiveEmail against accountKey or emailHint case-insensitively and marks other accounts non-live", () => {
    const activeByHint = makeAccount({
      id: "acc-1",
      accountKey: null,
      emailHint: " Alpha@gmail.com ",
      syncStatus: "synced",
    });
    const inactiveOther = makeAccount({
      id: "acc-2",
      accountKey: "dev@gmail.com",
      emailHint: "dev@gmail.com",
      syncStatus: "synced",
    });

    const bridge = {
      agyActiveEmail: "alpha@gmail.com",
      agyBoundAccountId: "acc-2",
    };

    expect(isAccountAgyLive(activeByHint, bridge)).toBe(true);
    expect(isAccountAgyLive(inactiveOther, bridge)).toBe(false);

    const agPool = makePool({
      category: "antigravity",
      poolKey: "ag_gemini",
      lastUpdatedBy: "api",
    });
    expect(isHudPoolLive(agPool, activeByHint, bridge)).toBe(true);
    expect(isHudPoolLive(agPool, inactiveOther, bridge)).toBe(false);
  });

  it("falls back to agyBoundAccountId only when agyActiveEmail is absent and syncStatus is synced, and checks syncStatus for Gemini pools", () => {
    const boundSynced = makeAccount({
      id: "acc-bound",
      syncStatus: "synced",
    });
    const boundNeedsLogin = makeAccount({
      id: "acc-bound",
      syncStatus: "needs_login",
    });
    const staleAccount = makeAccount({
      id: "acc-stale",
      syncStatus: "stale",
    });

    const agPool = makePool({
      category: "antigravity",
      poolKey: "ag_gemini",
      lastUpdatedBy: "api",
    });
    const gemPool = makePool({
      category: "gemini",
      poolKey: "gemini_web",
      lastUpdatedBy: "api",
    });
    const manualGemPool = makePool({
      category: "gemini",
      poolKey: "gemini_web",
      lastUpdatedBy: "manual",
    });

    expect(
      isHudPoolLive(agPool, boundSynced, {
        agyActiveEmail: null,
        agyBoundAccountId: "acc-bound",
      }),
    ).toBe(true);
    expect(
      isHudPoolLive(agPool, boundNeedsLogin, {
        agyActiveEmail: null,
        agyBoundAccountId: "acc-bound",
      }),
    ).toBe(false);

    expect(isHudPoolLive(gemPool, boundSynced, {})).toBe(true);
    expect(isHudPoolLive(gemPool, staleAccount, {})).toBe(false);
    expect(isHudPoolLive(gemPool, boundNeedsLogin, {})).toBe(false);
    expect(isHudPoolLive(manualGemPool, boundSynced, {})).toBe(false);

    // auto_reset pools count as live when the underlying account/session is live
    const autoResetGemPool = makePool({
      category: "gemini",
      poolKey: "gemini_web",
      lastUpdatedBy: "auto_reset",
    });
    const autoResetAgPool = makePool({
      category: "antigravity",
      poolKey: "ag_gemini",
      lastUpdatedBy: "auto_reset",
    });
    expect(isHudPoolLive(autoResetGemPool, boundSynced, {})).toBe(true);
    expect(isHudPoolLive(autoResetGemPool, staleAccount, {})).toBe(false);
    expect(
      isHudPoolLive(autoResetAgPool, boundSynced, {
        agyActiveEmail: null,
        agyBoundAccountId: "acc-bound",
      }),
    ).toBe(true);
    expect(
      isHudPoolLive(autoResetAgPool, boundSynced, {
        agyActiveEmail: "other@gmail.com",
        agyBoundAccountId: "acc-bound",
      }),
    ).toBe(false);
  });
});

describe("parseFiniteNumberInput", () => {
  it("preserves explicit 0 while rejecting empty, whitespace, non-numeric, and out-of-range inputs", () => {
    expect(parseFiniteNumberInput("0", { min: 0, max: 30, round: true })).toBe(0);
    expect(parseFiniteNumberInput(" 42.6 ", { min: 0, max: 100, round: true })).toBe(43);
    expect(parseFiniteNumberInput("", { min: 0, max: 100 })).toBeNull();
    expect(parseFiniteNumberInput("   ", { min: 0, max: 100 })).toBeNull();
    expect(parseFiniteNumberInput("abc", { min: 0, max: 100 })).toBeNull();
    expect(parseFiniteNumberInput("-1", { min: 0, max: 100 })).toBeNull();
    expect(parseFiniteNumberInput("101", { min: 0, max: 100 })).toBeNull();
  });
});

describe("resolveOuterRingColor", () => {
  it("bases outer 7d ring color strictly on outerWeeklyPct rather than overall bottleneck severity", () => {
    expect(
      resolveOuterRingColor({
        outerWeeklyPct: 85,
        innerShortPct: 10,
        bottleneckPct: 10,
        severity: "danger",
        hasLiveData: true,
      }),
    ).toBe("#10B981");

    expect(
      resolveOuterRingColor({
        outerWeeklyPct: 25,
        innerShortPct: 80,
        bottleneckPct: 25,
        severity: "warning",
        hasLiveData: true,
      }),
    ).toBe("#F59E0B");

    expect(
      resolveOuterRingColor({
        outerWeeklyPct: 15,
        innerShortPct: 80,
        bottleneckPct: 15,
        severity: "danger",
        hasLiveData: true,
      }),
    ).toBe("#F43F5E");

    expect(
      resolveOuterRingColor({
        outerWeeklyPct: 100,
        innerShortPct: 100,
        bottleneckPct: 100,
        severity: "healthy",
        hasLiveData: false,
      }),
    ).toBe("#64748B");
  });
});

describe("single-account switcher helpers", () => {
  it("reports connection state badge per account source", () => {
    const cliAcc = makeAccount({ id: "a1", syncStatus: "manual" });
    const syncedAcc = makeAccount({ id: "a2", syncStatus: "synced" });
    const needsLoginAcc = makeAccount({ id: "a3", syncStatus: "needs_login" });
    const pendingAcc = makeAccount({ id: "a4", syncStatus: "manual" });

    const bridge = {
      agyVerifiedId: "a1",
      verifiedGoogleIds: ["a2"],
    };

    expect(getAccountConnectionState(cliAcc, bridge)).toEqual({
      state: "cli_live",
      label: "本机 CLI",
    });
    expect(getAccountConnectionState(syncedAcc, bridge)).toEqual({
      state: "synced",
      label: "已同步",
    });
    expect(getAccountConnectionState(needsLoginAcc, bridge)).toEqual({
      state: "needs_login",
      label: "需重登",
    });
    expect(getAccountConnectionState(pendingAcc, bridge)).toEqual({
      state: "pending",
      label: "待同步",
    });
  });

  it("sorts switcher accounts by CLI active -> verified -> needs_login -> pending", () => {
    const accounts = [
      makeAccount({ id: "pending-1", sortOrder: 0, syncStatus: "manual" }),
      makeAccount({ id: "relogin-1", sortOrder: 1, syncStatus: "needs_login" }),
      makeAccount({ id: "synced-2", sortOrder: 3, syncStatus: "synced" }),
      makeAccount({ id: "synced-1", sortOrder: 2, syncStatus: "synced" }),
      makeAccount({ id: "cli-active", sortOrder: 4, syncStatus: "manual" }),
    ];
    const bridge = {
      agyVerifiedId: "cli-active",
      verifiedGoogleIds: ["synced-1", "synced-2"],
    };

    expect(sortAccountsForSwitcher(accounts, bridge).map((a) => a.id)).toEqual([
      "cli-active",
      "synced-1",
      "synced-2",
      "relogin-1",
      "pending-1",
    ]);
  });

  it("auto-follows only on agyVerifiedId edge changes and preserves manual browsing otherwise", () => {
    const accounts = [
      makeAccount({ id: "a", sortOrder: 0, syncStatus: "synced" }),
      makeAccount({ id: "b", sortOrder: 1, syncStatus: "synced" }),
      makeAccount({ id: "c", sortOrder: 2, syncStatus: "manual" }),
    ];

    // Edge change: CLI switched from "a" -> "b", should follow to "b"
    expect(
      resolveActiveAccountId({
        accounts,
        selectedId: "a",
        prevAgyVerifiedId: "a",
        bridge: { agyVerifiedId: "b", verifiedGoogleIds: ["a", "b"] },
      }),
    ).toBe("b");

    // User manually browsed to "c" while CLI stayed on "b": must NOT snap back to "b"
    expect(
      resolveActiveAccountId({
        accounts,
        selectedId: "c",
        prevAgyVerifiedId: "b",
        bridge: { agyVerifiedId: "b", verifiedGoogleIds: ["a", "b"] },
      }),
    ).toBe("c");

    // Selected account removed: fall back cleanly to CLI verified, then lastGeminiWebId, then top sorted
    expect(
      resolveActiveAccountId({
        accounts,
        selectedId: "deleted-id",
        prevAgyVerifiedId: "b",
        bridge: { agyVerifiedId: "b", verifiedGoogleIds: ["a", "b"] },
      }),
    ).toBe("b");
    expect(
      resolveActiveAccountId({
        accounts,
        selectedId: "deleted-id",
        prevAgyVerifiedId: null,
        bridge: { lastGeminiWebId: "a", verifiedGoogleIds: ["a", "b"] },
      }),
    ).toBe("a");
    expect(resolveActiveAccountId({ accounts: [], selectedId: "a", prevAgyVerifiedId: null })).toBeNull();
  });

  it("decouples Antigravity live card from selected Google account unless explicitly toggled", () => {
    const cliAcc = makeAccount({ id: "cli-a", emailHint: "alpha@gmail.com" });
    const googleAcc = makeAccount({ id: "google-b", emailHint: "dev@gmail.com" });

    // Same account: live, no toggle needed
    expect(
      resolveAgDisplayAccount({
        selectedAccount: cliAcc,
        agyLiveAccount: cliAcc,
        viewMode: "live",
      }),
    ).toEqual({ account: cliAcc, isLive: true, canToggle: false });

    // Different account in "live" mode: locks Antigravity card onto cliAcc with toggle available
    expect(
      resolveAgDisplayAccount({
        selectedAccount: googleAcc,
        agyLiveAccount: cliAcc,
        viewMode: "live",
      }),
    ).toEqual({ account: cliAcc, isLive: true, canToggle: true });

    // Explicitly toggled to "selected": shows googleAcc snapshot with toggle back to live
    expect(
      resolveAgDisplayAccount({
        selectedAccount: googleAcc,
        agyLiveAccount: cliAcc,
        viewMode: "selected",
      }),
    ).toEqual({ account: googleAcc, isLive: false, canToggle: true });

    // No active CLI account: falls back to selected Google account snapshot
    expect(
      resolveAgDisplayAccount({
        selectedAccount: googleAcc,
        agyLiveAccount: null,
        viewMode: "live",
      }),
    ).toEqual({ account: googleAcc, isLive: false, canToggle: false });
  });

  it("computes Antigravity card top-right action label from CLI status and history", () => {
    expect(resolveAgyActionLabel({ isCurrentCli: true, hasHistory: true })).toBeNull();
    expect(resolveAgyActionLabel({ isCurrentCli: true, hasHistory: false })).toBeNull();
    expect(resolveAgyActionLabel({ isCurrentCli: false, hasHistory: true })).toBe("切换 CLI");
    expect(resolveAgyActionLabel({ isCurrentCli: false, hasHistory: false })).toBe("登录 CLI");
  });

  it("recommends the highest spare account when active CLI drops below 40% and surfaces auto_reset state", () => {
    const cliLow = makeAccount({
      id: "cli-low",
      syncStatus: "synced",
      pools: [
        makePool({
          id: "p-cli",
          accountId: "cli-low",
          category: "antigravity",
          poolKey: "ag_gemini",
          percentage: 25,
          windowHours: 5,
          lastUpdatedBy: "api",
        }),
      ],
    });
    const spareNeedsLogin = makeAccount({
      id: "spare-bad",
      syncStatus: "needs_login",
      pools: [
        makePool({
          id: "p-bad",
          accountId: "spare-bad",
          category: "antigravity",
          poolKey: "ag_gemini",
          percentage: 100,
          windowHours: 5,
          lastUpdatedBy: "auto_reset",
        }),
      ],
    });
    const spareMid = makeAccount({
      id: "spare-mid",
      syncStatus: "synced",
      pools: [
        makePool({
          id: "p-mid",
          accountId: "spare-mid",
          category: "antigravity",
          poolKey: "ag_gemini",
          percentage: 70,
          windowHours: 5,
          lastUpdatedBy: "api",
        }),
      ],
    });
    const spareBest = makeAccount({
      id: "spare-best",
      syncStatus: "synced",
      pools: [
        makePool({
          id: "p-best",
          accountId: "spare-best",
          category: "antigravity",
          poolKey: "ag_gemini",
          percentage: 100,
          windowHours: 5,
          lastUpdatedBy: "auto_reset",
        }),
      ],
    });

    const accounts = [cliLow, spareNeedsLogin, spareMid, spareBest];
    const bridge = { agyVerifiedId: "cli-low" };
    const recommendedId = resolveRecommendedSpareAccountId(accounts, bridge);
    expect(recommendedId).toBe("spare-best");

    expect(getAccountSwitcherSummary(spareBest, bridge, undefined, recommendedId)).toEqual({
      bottleneckPct: 100,
      agAutoReset: true,
      isRecommended: true,
    });
    expect(getAccountSwitcherSummary(spareMid, bridge, undefined, recommendedId)).toEqual({
      bottleneckPct: 70,
      agAutoReset: false,
      isRecommended: false,
    });

    const cliHealthy = makeAccount({
      ...cliLow,
      pools: [
        makePool({
          id: "p-cli-ok",
          accountId: "cli-low",
          category: "antigravity",
          poolKey: "ag_gemini",
          percentage: 65,
          windowHours: 5,
          lastUpdatedBy: "api",
        }),
      ],
    });
    expect(resolveRecommendedSpareAccountId([cliHealthy, spareBest], bridge)).toBeNull();
  });
});
