import { expect, it } from "vitest";
import { parsePageSnapshot, buildDesktopTransfer } from "../../../../extension/parsers/index.js";

const accountHints = ["Google Account: Test (alpha@example.org)"];
it("recognizes localized balances with layout marks and info icons without picking the top-up price",()=>{
  const colab=capture("https://colab.research.google.com/signup","每月 100 个计算单元\n您目前有 ‎200.01 个 计算单元。");
  expect(parsePageSnapshot(colab).pools[0]?.remainingValue).toBe(200.01);
  const api=capture("https://aistudio.google.com/billing","US$9.94 符合条件的 GCP 赠金\n赠金余额\ninfo\nUS$5.00\n查看抵用金摘要\nkeyboard_arrow_right\naccount_balance_wallet\n预付费\n充值 US$25");
  expect(parsePageSnapshot(api).pools[0]?.remainingValue).toBe(5);
});
it("reads Chinese account balances without swallowing prices or billing limits",()=>{
  const colab = capture("https://colab.research.google.com/signup","$9.99/100 个计算单元\n您目前有 200.01 个计算单元。\n计算单元将在 90 天后过期。");
  expect(parsePageSnapshot(colab).pools[0]?.remainingValue).toBe(200.01);
  const credits = capture("https://one.google.com/ai/activity?g1_landing_page=0","AI 点数活动记录\nAI 点数\n0\n添加更多 AI 抵用金");
  expect(parsePageSnapshot(credits).pools[0]?.remainingValue).toBe(0);
  const api = capture("https://aistudio.google.com/billing","US$9.94 符合条件的 GCP 赠金\nUS$250的结算账号层级上限\n赠金余额\nUS$5.00\n预付费");
  expect(parsePageSnapshot(api).pools).toMatchObject([{poolKey:"api_prepaid",remainingValue:5}]);
  const grants = capture("https://me.developers.google.com/benefits","每月 $10的生成式 AI 和 Cloud 赠金\n到期时间：2027年12月4日\n结算账号\n始终使用此结算账号\n剩余赠金：$9.94\nGoogle Cloud Billing");
  expect(parsePageSnapshot(grants).pools).toMatchObject([{poolKey:"cloud_grant_20271204_usd",remainingValue:9.94,totalValue:10}]);
  expect(parsePageSnapshot({...grants,bodyText:"每月 $10的生成式 AI 和 Cloud 赠金\n到期时间：2027年12月4日"}).pools).toHaveLength(0);
});
it("does not refill an expiring grant or convert undated marketing copy to a balance",()=>{
  const current = capture("https://one.google.com/ai/activity","AI 点数\n28\nGoogle Flow 点数\n850\n下次刷新：2027年1月5日");
  expect(parsePageSnapshot(current).pools.map(p=>[p.poolKey,p.remainingValue])).toEqual([["ai_credits",28],["flow_credits",850]]);
  expect(parsePageSnapshot(capture("https://one.google.com/ai/credits","获取 AI 点数\n2,500 抵用金\nUS$24.99")).pools).toHaveLength(0);
});
it("separates eligibility and activation from real developer balances", () => {
  const data=JSON.parse(buildDesktopTransfer(capture("https://me.developers.google.com/benefits","Monthly Google Cloud credits\n$10 per month\nClaim now")));
  expect(data.pools).toEqual([]);
  expect(data.notice).toBe("claim_required");
  expect(()=>buildDesktopTransfer(capture("https://me.developers.google.com/benefits","Explore other products"))).toThrow();
});
it("does not confuse a prepay prompt with actual funds", () => {
  const data=JSON.parse(buildDesktopTransfer(capture("https://aistudio.google.com/billing","Purchase prepaid credits to activate billing")));
  expect(data.pools).toEqual([]);
  expect(data.notice).toBe("prepay_required");
});
it("records only explicit expiring parts of a Colab balance", () => {
  const r=parsePageSnapshot(capture("https://colab.research.google.com/signup","42 compute units available\n12 compute units expire on 2027-02-03"));
  expect(r.pools.map(p=>p.remainingValue)).toEqual([42,12]);
  expect(r.pools[1]?.poolKey).toBe("colab_expiry_20270203");
});
const capture = (url: string, bodyText: string) => ({ url, accountHints, bodyText });
it("captures the Jio management notice without assuming a monthly price", () => {
  const r = parsePageSnapshot(capture("https://one.google.com/ai", "您需要通过Jio管理您的 Google One 方案\n前往Jio"));
  expect(r.account).toEqual({billingProvider:"Jio"});
});
it("distinguishes actual Colab balance from plan marketing", () => {
  const url = "https://colab.research.google.com/signup";
  expect(parsePageSnapshot(capture(url, "100 compute units per month")).pools).toEqual([]);
  const r = parsePageSnapshot(capture(url,"剩余计算单元：32.50\n每月 100 个计算单元"));
  expect(r.pools[0]).toMatchObject({poolKey:"colab_cu",remainingValue:32.5,resetType:"manual"});
  expect(r.pools[0]?.totalValue).toBeUndefined();
});
it("tracks explicit AI Studio prepay separately and never uses spend as a balance", () => {
  const url = "https://aistudio.google.com/billing";
  expect(parsePageSnapshot(capture(url,"This month spend: $86")).pools).toEqual([]);
  expect(parsePageSnapshot(capture(url,"Prepay balance: $0.00")).pools[0]).toMatchObject({poolKey:"api_prepaid",remainingValue:0});
});
it("keeps distinct dated credit batches without adding their aggregate twice", () => {
  const r = parsePageSnapshot(capture("https://console.cloud.google.com/billing/abc/credits",
    "Credits remaining: $12\nGoogle Developer Program | Remaining: $2 | Expires: 2027-02-03\nGoogle Developer Program | Remaining: $10 | Expires: 2027-03-03"));
  expect(r.pools.map(p => [p.poolKey,p.remainingValue,p.resetType])).toEqual([
    ["cloud_grant_20270203_usd",2,"manual"],["cloud_grant_20270303_usd",10,"manual"]]);
});
it("only accepts explicit per-feature counts from the usage page", () => {
  const r = parsePageSnapshot(capture("https://gemini.google.com/usage","Nano Banana 3 剩余 6 次\n升级为 Ultra 获得 100 次"));
  expect(r.pools[0]).toMatchObject({poolKey:"nano_banana",remainingValue:6});
});
it("rejects ambiguous and non-account hints in automatic Chrome transfers", () => {
  const page=capture("https://gemini.google.com/usage","Current usage\n10% used");
  for(const hints of [["Shared with b@x.org"], [...accountHints,"Google Account: b@x.org"]]) {
    expect(()=>buildDesktopTransfer({...page,accountHints:hints})).toThrow();
  }
});

it("defaults desktop sync to passive-only without creating background tabs or alarms", async () => {
  const storage = new Map<string, unknown>();
  const alarmsCreated: string[] = [];
  const alarmsCleared: string[] = [];
  let messageListener: ((msg: { type: string; id?: number; ok?: boolean }) => void) | null = null;
  const prevChrome = (globalThis as { chrome?: unknown }).chrome;

  (globalThis as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.map((k) => [k, storage.get(k)]));
        },
        set: async (obj: Record<string, unknown>) => {
          Object.entries(obj).forEach(([k, v]) => storage.set(k, v));
        },
        getKeys: async () => [...storage.keys()],
      },
    },
    alarms: {
      create: async (name: string) => {
        alarmsCreated.push(name);
      },
      clear: async (name: string) => {
        alarmsCleared.push(name);
      },
      get: async (name: string) => (alarmsCreated.includes(name) ? { name } : null),
      onAlarm: { addListener: () => {} },
    },
    runtime: {
      id: "test-ext",
      onStartup: { addListener: () => {} },
      connectNative: () => ({
        onMessage: {
          addListener: (fn: typeof messageListener) => {
            messageListener = fn;
          },
        },
        onDisconnect: { addListener: () => {} },
        postMessage: (msg: { id: number }) => {
          queueMicrotask(() => messageListener?.({ type: "reply", id: msg.id, ok: true }));
        },
        disconnect: () => {},
      }),
    },
  };

  try {
    const { initDesktopSync } = await import("../../../../extension/desktop-sync.js");
    const visited: string[] = [];
    const sync = initDesktopSync(async (source: string) => {
      visited.push(source);
      return null;
    });

    const enabled = await sync.command("enable");
    expect(enabled).toMatchObject({ ok: true, enabled: true, autoTabs: false });
    expect(alarmsCreated).toEqual([]);
    expect(visited).toEqual([]);

    // Host-initiated refresh in passive-only default must NOT open background tabs
    messageListener?.({ type: "refresh" });
    await new Promise((r) => setTimeout(r, 20));
    expect(visited).toEqual([]);

    // Opting in enables hourly alarm and allows host refresh to visit tabs
    const optedIn = await sync.command("enable_auto_tabs");
    expect(optedIn).toMatchObject({ ok: true, enabled: true, autoTabs: true });
    expect(alarmsCreated).toEqual(["qp-desktop-hourly"]);

    messageListener?.({ type: "refresh" });
    await new Promise((r) => setTimeout(r, 20));
    expect(visited.length).toBeGreaterThan(0);

    const optedOut = await sync.command("disable_auto_tabs");
    expect(optedOut).toMatchObject({ ok: true, enabled: true, autoTabs: false });
    expect(alarmsCleared).toContain("qp-desktop-hourly");
  } finally {
    if (prevChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  }
});
