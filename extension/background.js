import {
  SOURCE_META,
  buildBatchSyncPayload,
  buildDesktopTransfer,
  detectSourceFromUrl,
  normalizeAccountKey,
  parsePageSnapshot,
} from "./parsers/index.js";

import { withPrepayLabel } from "./prepay-frame.js";
import { initDesktopSync } from "./desktop-sync.js";

const STORAGE_CONFIG_KEY = "qp_config_v2";
const STORAGE_STATE_KEY = "qp_sync_state_v2";
const BG_ALARM_NAME = "qp_bg_sync_alarm";
const PASSIVE_THROTTLE_MS = 60_000;
const TAB_LOAD_TIMEOUT_MS = 15_000;

const DEFAULT_CONFIG = {
  serverUrl: "http://localhost:3000",
  apiKey: "",
  accountKey: "",
  chromeProfile: "",
  enabledSources: {
    google_ai_credits: true,
    google_flow: true,
    google_one: true,
    gemini_web: true,
    cloud_billing: false,
  },
  autoBgSyncEnabled: false,
  autoBgIntervalMinutes: 60,
  startupLowFreqSync: false,
};

const DEFAULT_STATE = {
  lastSyncAt: null,
  lastStatus: "idle", // idle | syncing | synced | needs_login | mismatch | error
  lastMessage: "尚未同步",
  sources: {},
  lastPassivePushAt: {},
  lastDebug: null,
};

function sanitizeServerUrl(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\/+$/, "");
}

async function getConfig() {
  const data = await chrome.storage.local.get(STORAGE_CONFIG_KEY);
  const stored = data[STORAGE_CONFIG_KEY] || {};
  return {
    ...DEFAULT_CONFIG,
    ...stored,
    enabledSources: {
      ...DEFAULT_CONFIG.enabledSources,
      ...(stored.enabledSources || {}),
    },
  };
}

async function saveConfig(patch) {
  const current = await getConfig();
  const next = {
    ...current,
    ...patch,
    serverUrl: sanitizeServerUrl(patch.serverUrl ?? current.serverUrl),
    accountKey: normalizeAccountKey(patch.accountKey ?? current.accountKey),
    autoBgIntervalMinutes: Math.max(
      60,
      Number(patch.autoBgIntervalMinutes ?? current.autoBgIntervalMinutes) || 60,
    ),
    enabledSources: {
      ...current.enabledSources,
      ...(patch.enabledSources || {}),
    },
  };
  await chrome.storage.local.set({ [STORAGE_CONFIG_KEY]: next });
  await reconcileAlarms(next);
  return next;
}

async function getSyncState() {
  const data = await chrome.storage.local.get(STORAGE_STATE_KEY);
  const stored = data[STORAGE_STATE_KEY] || {};
  return {
    ...DEFAULT_STATE,
    ...stored,
    sources: { ...(stored.sources || {}) },
    lastPassivePushAt: { ...(stored.lastPassivePushAt || {}) },
  };
}

async function updateSyncState(updater) {
  const current = await getSyncState();
  const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
  await chrome.storage.local.set({ [STORAGE_STATE_KEY]: next });
  await refreshBadge(next);
  return next;
}

async function refreshBadge(state) {
  try {
    if (state.lastStatus === "needs_login") {
      await chrome.action.setBadgeText({ text: "!" });
      await chrome.action.setBadgeBackgroundColor({ color: "#F59E0B" });
    } else if (state.lastStatus === "error" || state.lastStatus === "mismatch") {
      await chrome.action.setBadgeText({ text: "!" });
      await chrome.action.setBadgeBackgroundColor({ color: "#EF4444" });
    } else {
      await chrome.action.setBadgeText({ text: "" });
    }
  } catch {
    // Ignore badge errors if action is unavailable
  }
}

async function reconcileAlarms(config) {
  try {
    await chrome.alarms.clear(BG_ALARM_NAME);
    if (config.autoBgSyncEnabled) {
      const periodInMinutes = Math.max(60, Number(config.autoBgIntervalMinutes) || 60);
      await chrome.alarms.create(BG_ALARM_NAME, { periodInMinutes });
    }
  } catch {
    // Ignore alarm registration failures
  }
}

/**
 * Check if server URL matches already-granted host permissions or request optional permission cleanly.
 */
async function ensureHostPermission(serverUrl) {
  try {
    const parsed = new URL(serverUrl);
    const originPattern = `${parsed.origin}/*`;
    const has = await chrome.permissions.contains({ origins: [originPattern] });
    if (has) return true;
    return await chrome.permissions.request({ origins: [originPattern] });
  } catch {
    return false;
  }
}

async function testServerConnection(configOverride) {
  const config = configOverride ? { ...(await getConfig()), ...configOverride } : await getConfig();
  const serverUrl = sanitizeServerUrl(config.serverUrl);
  const apiKey = (config.apiKey || "").trim();

  if (!serverUrl || !apiKey) {
    return { ok: false, error: "请先填写 Server URL 与 X-API-Key" };
  }

  try {
    const res = await fetch(`${serverUrl}/api/v1/quota/sync/status`, {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
      },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: json.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      serverTime: json.serverTime || null,
      accountCount: typeof json.accountCount === "number" ? json.accountCount : null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "网络请求失败，请检查地址与权限",
    };
  }
}

async function pushBatchToServer(config, payload) {
  const serverUrl = sanitizeServerUrl(config.serverUrl);
  const apiKey = (config.apiKey || "").trim();

  if (!serverUrl || !apiKey || !config.accountKey) {
    return {
      ok: false,
      error: "请先在扩展弹窗配置 Server URL、X-API-Key 与当前账号邮箱",
    };
  }

  try {
    const res = await fetch(`${serverUrl}/api/v1/quota/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
      },
      body: JSON.stringify(payload),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: json.error || `HTTP ${res.status}`,
      };
    }
    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "同步请求失败",
    };
  }
}

/**
 * Self-contained DOM snapshot collector injected via chrome.scripting.executeScript
 * when the passive content script is not yet attached or when scanning background tabs.
 */
function collectSnapshotInPage() {
  const MAX_BODY_CHARS = 60000;
  const accountHints = [];
  const seenHints = new Set();
  const hintSelectors = [
    "[aria-label*='@']",
    "[alt*='@']",
    "[title*='@']",
    "[data-email]",
    "[aria-label*='Google Account']",
    "[aria-label*='Google 账号']",
    "[aria-label*='Google 账户']",
  ];

  try {
    document.querySelectorAll(hintSelectors.join(",")).forEach((el) => {
      const candidates = [
        el.getAttribute("data-email"),
        el.getAttribute("aria-label"),
        el.getAttribute("alt"),
        el.getAttribute("title"),
      ];
      for (const text of candidates) {
        if (!text) continue;
        const trimmed = text.trim().slice(0, 240);
        if (trimmed && !seenHints.has(trimmed)) {
          seenHints.add(trimmed);
          accountHints.push(trimmed);
        }
      }
    });
  } catch {
    // Ignore
  }

  const alertTexts = [];
  const seenAlerts = new Set();
  try {
    document
      .querySelectorAll(
        "[role='alert'], [role='status'], [aria-live='polite'], [aria-live='assertive']",
      )
      .forEach((el) => {
        const text = (el.innerText || el.textContent || "").trim();
        if (text && text.length <= 600 && !seenAlerts.has(text)) {
          seenAlerts.add(text);
          alertTexts.push(text);
        }
      });
  } catch {
    // Ignore
  }

  return {
    url: window.location.href,
    title: document.title || "",
    bodyText: ((document.body && document.body.innerText) || "").slice(
      0,
      MAX_BODY_CHARS,
    ),
    accountHints: accountHints.slice(0, 12),
    alertTexts: alertTexts.slice(0, 12),
    capturedAt: new Date().toISOString(),
  };
}

async function captureTabSnapshot(tabId) {
  try {
    const reply = await chrome.tabs.sendMessage(tabId, { type: "QP_CAPTURE_NOW" });
    if (reply && reply.ok && reply.snapshot) {
      return reply.snapshot;
    }
  } catch {
    // Fall back to direct script injection
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: collectSnapshotInPage,
  });
  return results?.[0]?.result || null;
}

function buildDebugRecord(snapshot, parsed) {
  return {
    capturedAt: new Date().toISOString(),
    url: snapshot?.url || "",
    source: parsed?.source || null,
    detectedEmail: parsed?.detectedEmail || null,
    matched: Boolean(parsed?.matched),
    blocked: Boolean(parsed?.blocked),
    summary: parsed?.summary || "",
    warnings: parsed?.warnings || [],
    extractedAccount: parsed?.account || {},
    extractedPools: parsed?.pools || [],
    bodyPreview: (snapshot?.bodyText || "").slice(0, 300),
  };
}

async function processCapturedSnapshots({
  snapshots,
  trigger,
  forcePush = false,
}) {
  const config = await getConfig();
  const state = await getSyncState();
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  if (!config.serverUrl || !config.apiKey || !config.accountKey) {
    return {
      ok: false,
      error: "请先填写 Server URL、X-API-Key 与绑定账号邮箱",
    };
  }

  const parsedList = [];
  let blockedResult = null;
  let mismatchEmail = null;

  for (const snapshot of snapshots) {
    if (!snapshot) continue;
    const parsed = parsePageSnapshot(snapshot, new Date());

    // Record debug snapshot for the latest inspected page
    await updateSyncState((prev) => ({
      ...prev,
      lastDebug: buildDebugRecord(snapshot, parsed),
    }));

    if (parsed.blocked) {
      blockedResult = parsed;
      break;
    }

    if (
      parsed.detectedEmail &&
      config.accountKey &&
      parsed.detectedEmail !== config.accountKey
    ) {
      mismatchEmail = parsed.detectedEmail;
      break;
    }

    if (parsed.source) {
      // Passive throttle per source
      if (trigger === "passive" && !forcePush) {
        const prevAt = Number(state.lastPassivePushAt[parsed.source] || 0);
        if (nowMs - prevAt < PASSIVE_THROTTLE_MS) {
          return { ok: true, skipped: true, reason: "throttled" };
        }
      }
      parsedList.push(parsed);
    }
  }

  if (mismatchEmail) {
    const msg = `当前浏览器登录的是 ${mismatchEmail}，与绑定账号 ${config.accountKey} 不一致，已跳过推送防串号。`;
    await updateSyncState((prev) => ({
      ...prev,
      lastStatus: "mismatch",
      lastMessage: msg,
    }));
    return { ok: false, error: msg };
  }

  if (blockedResult) {
    const payload = buildBatchSyncPayload({
      accountKey: config.accountKey,
      chromeProfile: config.chromeProfile,
      parsedResults: [],
      syncStatus: "needs_login",
      syncError: blockedResult.summary,
    });
    await pushBatchToServer(config, payload);
    await updateSyncState((prev) => ({
      ...prev,
      lastSyncAt: nowIso,
      lastStatus: "needs_login",
      lastMessage: blockedResult.summary,
      sources: {
        ...prev.sources,
        ...(blockedResult.source && blockedResult.source !== "google_auth"
          ? {
              [blockedResult.source]: {
                status: "needs_login",
                summary: blockedResult.summary,
                updatedAt: nowIso,
              },
            }
          : {}),
      },
    }));
    return { ok: false, needsLogin: true, error: blockedResult.summary };
  }

  const pushable = parsedList.filter(
    (item) =>
      item.matched ||
      item.pools.length > 0 ||
      Object.keys(item.account || {}).length > 0,
  );

  if (pushable.length === 0) {
    const fallbackSummary =
      parsedList[0]?.warnings?.[0] ||
      parsedList[0]?.summary ||
      "当前页面未提取到可同步的额度字段";
    await updateSyncState((prev) => ({
      ...prev,
      sources: {
        ...prev.sources,
        ...(parsedList[0]?.source
          ? {
              [parsedList[0].source]: {
                status: "warn",
                summary: fallbackSummary,
                updatedAt: nowIso,
              },
            }
          : {}),
      },
    }));
    return { ok: false, error: fallbackSummary };
  }

  const payload = buildBatchSyncPayload({
    accountKey: config.accountKey,
    chromeProfile: config.chromeProfile,
    parsedResults: pushable,
    syncStatus: "synced",
    syncError: null,
  });

  // A page without any quota or subscription fields cannot confirm a successful sync.
  const hasMeaningfulFields =
    payload.pools.length > 0 ||
    Boolean(payload.account.planTier) ||
    payload.account.monthlyCost !== undefined ||
    Boolean(payload.account.renewalDate || payload.account.expiryDate || payload.account.billingProvider) ||
    payload.account.billingDay !== undefined;

  if (!hasMeaningfulFields) {
    if (forcePush) return { ok: false, error: "未读到额度或订阅信息，请打开用量详情后重试" };
    return { ok: true, skipped: true, reason: "no_fields_changed" };
  }

  const pushRes = await pushBatchToServer(config, payload);
  if (!pushRes.ok) {
    await updateSyncState((prev) => ({
      ...prev,
      lastStatus: "error",
      lastMessage: pushRes.error,
    }));
    return { ok: false, error: pushRes.error };
  }

  const sourceUpdates = {};
  const passiveUpdates = {};
  for (const item of parsedList) {
    if (!item.source) continue;
    sourceUpdates[item.source] = {
      status: item.matched ? "synced" : "warn",
      summary: item.summary,
      updatedAt: nowIso,
    };
    if (trigger === "passive") {
      passiveUpdates[item.source] = nowMs;
    }
  }

  const summaryList = parsedList.map((p) => `${SOURCE_META[p.source]?.label || p.source}: ${p.summary}`);
  await updateSyncState((prev) => ({
    ...prev,
    lastSyncAt: nowIso,
    lastStatus: "synced",
    lastMessage: `已同步 ${pushable.length} 个数据源`,
    sources: {
      ...prev.sources,
      ...sourceUpdates,
    },
    lastPassivePushAt: {
      ...prev.lastPassivePushAt,
      ...passiveUpdates,
    },
  }));

  return {
    ok: true,
    summary: summaryList.join("；"),
    syncedPoolsCount: payload.pools.length,
    account: payload.account,
  };
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve(ok);
    };

    const onUpdated = (updatedTabId, info) => {
      if (updatedTabId === tabId && info.status === "complete") {
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === "complete") finish(true); }).catch(() => finish(false));
  });
}

const collectingTabs = new Set();
async function syncSingleSourceInBackground(sourceKey, fresh = false, slot = "") {
  const meta = SOURCE_META[sourceKey];
  if (!meta) return null;

  const existingTabs = await chrome.tabs.query({ currentWindow: true });
  const matchingTab = existingTabs.find(
    (tab) => tab.id && tab.url && detectSourceFromUrl(tab.url) === sourceKey &&
      (sourceKey !== "gemini_web" || new URL(tab.url).pathname.includes("/usage")),
  );

  if (!fresh && matchingTab?.id) {
    return await captureTabSnapshot(matchingTab.id);
  }

  let createdTabId = null;
  let userActivated = false;
  const activated = tab => { if (tab.tabId === createdTabId) userActivated = true; };
  chrome.tabs.onActivated.addListener(activated);
  try {
    const created = await chrome.tabs.create({
      url: "about:blank",
      active: false,
    });
    createdTabId = created.id ?? null;
    if (!createdTabId) return null;

    collectingTabs.add(createdTabId);
    const target = new URL(meta.url);
    if (slot) {
      if (sourceKey === "gemini_web") target.pathname = "/u/" + slot + "/usage";
      else target.searchParams.set("authuser",slot);
    }
    await chrome.tabs.update(createdTabId, { url:target.href });
    await waitForTabComplete(createdTabId, TAB_LOAD_TIMEOUT_MS);
    // Allow client-side SPA hydration / credit widgets to render
    await new Promise((r) => setTimeout(r, 2500));

    const tabInfo = await chrome.tabs.get(createdTabId).catch(() => null);
    if (tabInfo?.url && detectSourceFromUrl(tabInfo.url) === "google_auth") {
      return {
        url: tabInfo.url,
        title: tabInfo.title || "",
        bodyText: "",
        accountHints: [],
        alertTexts: [],
      };
    }

    const readPage = async () => withPrepayLabel(createdTabId, await captureTabSnapshot(createdTabId));
    let snapshot = await readPage();
    if (fresh) {
      // Account badges and balances can hydrate independently of the load event.
      const attempts = ["colab","ai_studio"].includes(sourceKey) ? 10 : 3;
      for (let attempt=0; attempt<attempts; attempt++) {
        if (userActivated || !snapshot || detectSourceFromUrl(snapshot.url) !== sourceKey) break;
        if (detectSourceFromUrl(snapshot.url) === "google_flow" && /体验并参与塑造/.test(snapshot.bodyText)) break;
        try { buildDesktopTransfer(snapshot); break; } catch { /* still waiting for verified data */ }
        await new Promise(resolve => setTimeout(resolve,1200));
        snapshot = await readPage();
      }
    }
    return snapshot;
  } finally {
    collectingTabs.delete(createdTabId);
    chrome.tabs.onActivated.removeListener(activated);
    if (createdTabId && !userActivated) {
      await chrome.tabs.remove(createdTabId).catch(() => {});
    }
  }
}

async function syncAllEnabledSources(sourceFilter = null) {
  const config = await getConfig();
  if (!config.serverUrl || !config.apiKey || !config.accountKey) {
    return {
      ok: false,
      error: "请先完成 Server URL、X-API-Key 与账号邮箱配置",
    };
  }

  await updateSyncState({
    lastStatus: "syncing",
    lastMessage: "正在采集已启用数据源...",
  });

  const order = sourceFilter || [
    "google_ai_credits",
    "google_flow",
    "google_one",
    "gemini_web",
    "cloud_billing",
  ];
  const targets = order.filter((key) => Boolean(config.enabledSources[key]));

  if (targets.length === 0) {
    const msg = "未启用任何自动同步数据源";
    await updateSyncState({ lastStatus: "idle", lastMessage: msg });
    return { ok: false, error: msg };
  }

  const snapshots = [];
  for (const key of targets) {
    try {
      const snap = await syncSingleSourceInBackground(key);
      if (snap) {
        snapshots.push(snap);
        const check = parsePageSnapshot(snap, new Date());
        if (check.blocked) {
          // Stop opening further tabs if user needs to sign in or solve a challenge
          break;
        }
      }
    } catch {
      // Continue remaining sources gracefully
    }
  }

  if (snapshots.length === 0) {
    const msg = "未能读取到任何页面快照，请确认扩展权限及登录态";
    await updateSyncState({ lastStatus: "error", lastMessage: msg });
    return { ok: false, error: msg };
  }

  return await processCapturedSnapshots({
    snapshots,
    trigger: "manual_all",
    forcePush: true,
  });
}

async function syncCurrentActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "未找到活动标签页" };
  }

  const source = detectSourceFromUrl(tab.url);
  if (!source) {
    return {
      ok: false,
      error:
        "当前标签页不是支持的 Google 页面（请切换到 Google Flow / Google One / Gemini / Cloud Billing）",
    };
  }

  const snapshot = await captureTabSnapshot(tab.id);
  if (!snapshot) {
    return { ok: false, error: "读取当前页面内容失败，请刷新页面后重试" };
  }

  return await processCapturedSnapshots({
    snapshots: [snapshot],
    trigger: "manual_current",
    forcePush: true,
  });
}

const desktop = initDesktopSync(syncSingleSourceInBackground);

chrome.runtime.onInstalled.addListener(async () => {
  const config = await getConfig();
  await reconcileAlarms(config);
});

chrome.runtime.onStartup.addListener(async () => {
  const config = await getConfig();
  await reconcileAlarms(config);
  if (config.startupLowFreqSync) {
    await syncAllEnabledSources(["google_one", "cloud_billing"]);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== BG_ALARM_NAME) return;
  const config = await getConfig();
  if (!config.autoBgSyncEnabled) return;
  await syncAllEnabledSources();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  (async () => {
    switch (message.type) {
      case "QP_DESKTOP":
        if (_sender.url !== chrome.runtime.getURL("popup.html")) throw new Error("请使用扩展弹窗设置连接");
        sendResponse(await desktop.command(message.action));
        break;
      case "QP_PAGE_SNAPSHOT": {
        if (collectingTabs.has(_sender.tab?.id)) {
          sendResponse({ok:true,skipped:true});
          break;
        }
        if (_sender.tab && _sender.url && _sender.url !== message.snapshot.url) {
          sendResponse({ok:false, error:"网页已切换"});
          break;
        }
        await desktop.capture(await withPrepayLabel(_sender.tab.id,message.snapshot));
        const res = await processCapturedSnapshots({
          snapshots: [message.snapshot],
          trigger: message.trigger || "passive",
          forcePush: false,
        });
        sendResponse(res);
        break;
      }
      case "QP_GET_BOOTSTRAP": {
        const [config, state] = await Promise.all([getConfig(), getSyncState()]);
        const [activeTab] = await chrome.tabs
          .query({ active: true, currentWindow: true })
          .catch(() => []);
        sendResponse({
          ok: true,
          config,
          state,
          activeSource: activeTab?.url ? detectSourceFromUrl(activeTab.url) : null,
          activeUrl: activeTab?.url || null,
        });
        break;
      }
      case "QP_SAVE_CONFIG": {
        const nextConfig = await saveConfig(message.config || {});
        sendResponse({ ok: true, config: nextConfig });
        break;
      }
      case "QP_TEST_CONNECTION": {
        if (message.config?.serverUrl) {
          await ensureHostPermission(sanitizeServerUrl(message.config.serverUrl));
        }
        const res = await testServerConnection(message.config || null);
        sendResponse(res);
        break;
      }
      case "QP_COPY_FOR_DESKTOP": {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const source = detectSourceFromUrl(tab?.url);
        if (!tab?.id || !source || source === "google_auth") {
          throw new Error("请先打开已登录的 Google 用量或订阅页面");
        }
        const snapshot = await captureTabSnapshot(tab.id);
        sendResponse({ ok: true, transfer: buildDesktopTransfer(snapshot) });
        break;
      }
      case "QP_SYNC_CURRENT_TAB": {
        const cfg = await getConfig();
        if (cfg.serverUrl) await ensureHostPermission(cfg.serverUrl);
        const res = await syncCurrentActiveTab();
        sendResponse(res);
        break;
      }
      case "QP_SYNC_ALL_ENABLED": {
        const cfg = await getConfig();
        if (cfg.serverUrl) await ensureHostPermission(cfg.serverUrl);
        const res = await syncAllEnabledSources();
        sendResponse(res);
        break;
      }
      default:
        sendResponse({ ok: false, error: "Unknown message type" });
    }
  })().catch((err) => {
    sendResponse({
      ok: false,
      error: err instanceof Error ? err.message : "Extension internal error",
    });
  });

  return true;
});
