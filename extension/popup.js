import { SOURCE_META } from "./parsers/index.js";

import { paymentPermission } from "./prepay-frame.js";
import { checkAgyTab, describeAgyCheck, isAgyWeb } from "./agy-web-check.js";

const agyWebCheck = document.getElementById("agyWebCheck");
agyWebCheck.onclick = async () => {
  agyWebCheck.disabled = true;
  try {
    document.getElementById("agyWebStatus").textContent = describeAgyCheck(await checkAgyTab());
  } finally {
    agyWebCheck.disabled = false;
  }
};

const prepay = document.getElementById("prepay");
let prepayEnabled = false;
async function showPrepay() {
  prepayEnabled = !!(await chrome.storage.local.get("qpPrepay")).qpPrepay && await chrome.permissions.contains(paymentPermission);
  prepay.textContent = prepayEnabled ? "关闭 API 预付余额读取" : "可选 · 读取 API 预付余额";
}
prepay.onclick = async () => {
  try {
    if (prepayEnabled) {
      await chrome.storage.local.set({qpPrepay:false});
      await chrome.permissions.remove(paymentPermission);
    } else if (await chrome.permissions.request(paymentPermission)) {
      await chrome.storage.local.set({qpPrepay:true});
      if (connected) await desktopAction("refresh");
    }
    await showPrepay();
  } catch { desktopStatus.textContent = "无法更新可选授权，请检查 Chrome 扩展权限"; }
};
void showPrepay();

const connect = document.getElementById("connectDesktop");
const refresh = document.getElementById("refreshDesktop");
const desktopAutoTabs = document.getElementById("desktopAutoTabs");
const desktopStatus = document.getElementById("desktopStatus");
let connected = false;
async function desktopAction(action) {
  connect.disabled = refresh.disabled = desktopAutoTabs.disabled = true;
  const result = await sendMsg({type:"QP_DESKTOP", action});
  if (result.ok) {
    connected = result.enabled;
    desktopAutoTabs.checked = Boolean(result.autoTabs);
  }
  desktopStatus.textContent = result.error || result.message;
  connect.textContent = connected ? "暂停自动同步" : "启用自动同步";
  connect.disabled = false;
  desktopAutoTabs.disabled = false;
  refresh.disabled = !connected;
}
connect.onclick = () => desktopAction(connected ? "disable" : "enable");
refresh.onclick = () => desktopAction("refresh");
desktopAutoTabs.onchange = () => desktopAction(desktopAutoTabs.checked ? "enable_auto_tabs" : "disable_auto_tabs");
chrome.storage.onChanged.addListener(changes => {
  if (changes.qpDesktopMessage) desktopStatus.textContent = changes.qpDesktopMessage.newValue;
});
void desktopAction("status");

const SOURCE_ORDER = ["google_ai_credits", "google_flow", "google_one", "gemini_web", "cloud_billing"];

const els = {
  copyDesktopBtn: document.getElementById("copyDesktopBtn"),
  overallStatusText: document.getElementById("overallStatusText"),
  overallPill: document.getElementById("overallPill"),
  openDashboardBtn: document.getElementById("openDashboardBtn"),
  syncCurrentBtn: document.getElementById("syncCurrentBtn"),
  syncAllBtn: document.getElementById("syncAllBtn"),
  feedbackBox: document.getElementById("feedbackBox"),
  lastSyncTime: document.getElementById("lastSyncTime"),
  sourceList: document.getElementById("sourceList"),
  configForm: document.getElementById("configForm"),
  serverUrlInput: document.getElementById("serverUrlInput"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  accountKeyInput: document.getElementById("accountKeyInput"),
  chromeProfileInput: document.getElementById("chromeProfileInput"),
  testConnBtn: document.getElementById("testConnBtn"),
  saveConfigBtn: document.getElementById("saveConfigBtn"),
  srcAiCredits: document.getElementById("srcAiCredits"),
  srcGoogleFlow: document.getElementById("srcGoogleFlow"),
  srcGoogleOne: document.getElementById("srcGoogleOne"),
  srcGeminiWeb: document.getElementById("srcGeminiWeb"),
  srcCloudBilling: document.getElementById("srcCloudBilling"),
  autoBgSyncEnabled: document.getElementById("autoBgSyncEnabled"),
  autoBgInterval: document.getElementById("autoBgInterval"),
  startupLowFreqSync: document.getElementById("startupLowFreqSync"),
  debugBox: document.getElementById("debugBox"),
};

function sendMsg(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: "无响应" });
    });
  });
}

function formatAgo(iso) {
  if (!iso) return "暂无记录";
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 0) return "刚刚";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  return `${Math.floor(hours / 24)}天前`;
}

function showFeedback(kind, text) {
  els.feedbackBox.className = `feedback ${kind === "ok" ? "ok" : "error"}`;
  els.feedbackBox.textContent = text;
}

function clearFeedback() {
  els.feedbackBox.className = "feedback hidden";
  els.feedbackBox.textContent = "";
}

function collectFormConfig() {
  return {
    serverUrl: els.serverUrlInput.value.trim(),
    apiKey: els.apiKeyInput.value.trim(),
    accountKey: els.accountKeyInput.value.trim().toLowerCase(),
    chromeProfile: els.chromeProfileInput.value.trim(),
    enabledSources: {
      google_ai_credits: els.srcAiCredits.checked,
      google_flow: els.srcGoogleFlow.checked,
      google_one: els.srcGoogleOne.checked,
      gemini_web: els.srcGeminiWeb.checked,
      cloud_billing: els.srcCloudBilling.checked,
    },
    autoBgSyncEnabled: els.autoBgSyncEnabled.checked,
    autoBgIntervalMinutes: Math.max(60, Number(els.autoBgInterval.value) || 60),
    startupLowFreqSync: els.startupLowFreqSync.checked,
  };
}

function renderStatus(state, activeSource) {
  const pillMap = {
    idle: { text: "待同步", cls: "" },
    syncing: { text: "同步中", cls: "warn" },
    synced: { text: "已同步", cls: "synced" },
    needs_login: { text: "需登录", cls: "warn" },
    mismatch: { text: "防串号", cls: "error" },
    error: { text: "异常", cls: "error" },
  };
  const pill = pillMap[state.lastStatus] || pillMap.idle;
  els.overallPill.textContent = pill.text;
  els.overallPill.className = `status-pill ${pill.cls}`;
  els.overallStatusText.textContent = state.lastMessage || "准备就绪";
  els.lastSyncTime.textContent = state.lastSyncAt
    ? `上次同步 ${formatAgo(state.lastSyncAt)}`
    : "暂无同步记录";

  if (activeSource && SOURCE_META[activeSource]) {
    els.syncCurrentBtn.textContent = `↻ 同步${SOURCE_META[activeSource].label}`;
  } else {
    els.syncCurrentBtn.textContent = "↻ 同步当前页";
  }

  // Render enabled and available sources
  els.sourceList.replaceChildren();
  for (const key of SOURCE_ORDER) {
    const meta = SOURCE_META[key];
    const info = state.sources?.[key];

    const row = document.createElement("div");
    row.className = "source-row";

    const left = document.createElement("div");
    left.className = "source-left";

    const dot = document.createElement("span");
    dot.className = `dot ${info?.status || ""}`;

    const textWrap = document.createElement("div");
    textWrap.className = "source-info";

    const title = document.createElement("div");
    title.className = "source-name";
    title.textContent = meta.label;

    const summary = document.createElement("div");
    summary.className = "source-summary";
    summary.textContent = info?.summary
      ? `${info.summary} · ${formatAgo(info.updatedAt)}`
      : "尚未采集（访问页面或点全量同步）";

    textWrap.append(title, summary);
    left.append(dot, textWrap);

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn-ghost btn-xs";
    openBtn.textContent = "去页面";
    openBtn.addEventListener("click", () => {
      chrome.tabs.create({ url: meta.url, active: true });
    });

    row.append(left, openBtn);
    els.sourceList.append(row);
  }

  // Debug box
  if (state.lastDebug) {
    els.debugBox.textContent = JSON.stringify(state.lastDebug, null, 2);
  }
}

async function hydrate() {
  const res = await sendMsg({ type: "QP_GET_BOOTSTRAP" });
  if (!res.ok) {
    showFeedback("error", res.error || "初始化失败");
    return;
  }

  const { config, state, activeSource } = res;
  document.getElementById("agyWeb").hidden = !isAgyWeb(res.activeUrl);
  els.serverUrlInput.value = config.serverUrl || "http://localhost:3000";
  els.apiKeyInput.value = config.apiKey || "";
  els.accountKeyInput.value = config.accountKey || "";
  els.chromeProfileInput.value = config.chromeProfile || "";

  els.srcAiCredits.checked = Boolean(config.enabledSources?.google_ai_credits);
  els.srcGoogleFlow.checked = Boolean(config.enabledSources?.google_flow);
  els.srcGoogleOne.checked = Boolean(config.enabledSources?.google_one);
  els.srcGeminiWeb.checked = Boolean(config.enabledSources?.gemini_web);
  els.srcCloudBilling.checked = Boolean(config.enabledSources?.cloud_billing);
  els.autoBgSyncEnabled.checked = Boolean(config.autoBgSyncEnabled);
  els.autoBgInterval.value = String(config.autoBgIntervalMinutes || 60);
  els.startupLowFreqSync.checked = Boolean(config.startupLowFreqSync);

  renderStatus(state, activeSource);
}

async function setBusy(busy) {
  els.syncCurrentBtn.disabled = busy;
  els.syncAllBtn.disabled = busy;
  els.copyDesktopBtn.disabled = busy;
  els.testConnBtn.disabled = busy;
  els.saveConfigBtn.disabled = busy;
}

document.querySelectorAll("[data-url]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const url = btn.getAttribute("data-url");
    if (url) els.serverUrlInput.value = url;
  });
});

els.toggleKeyBtn.addEventListener("click", () => {
  const isPwd = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = isPwd ? "text" : "password";
  els.toggleKeyBtn.textContent = isPwd ? "隐藏" : "显示";
});

els.openDashboardBtn.addEventListener("click", () => {
  const url = els.serverUrlInput.value.trim() || "http://localhost:3000";
  chrome.tabs.create({ url, active: true });
});

els.configForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearFeedback();
  const config = collectFormConfig();
  const res = await sendMsg({ type: "QP_SAVE_CONFIG", config });
  if (res.ok) {
    showFeedback("ok", "配置已保存（各 Chrome Profile 独立隔离）");
    await hydrate();
  } else {
    showFeedback("error", res.error || "保存失败");
  }
});

els.testConnBtn.addEventListener("click", async () => {
  clearFeedback();
  await setBusy(true);
  try {
    const config = collectFormConfig();
    await sendMsg({ type: "QP_SAVE_CONFIG", config });
    const res = await sendMsg({ type: "QP_TEST_CONNECTION", config });
    if (res.ok) {
      showFeedback(
        "ok",
        `连接成功！服务器当前已有 ${res.accountCount ?? 0} 个账号`,
      );
    } else {
      showFeedback("error", `连接失败：${res.error}`);
    }
  } finally {
    await setBusy(false);
  }
});

els.copyDesktopBtn.addEventListener("click", async () => {
  clearFeedback();
  await setBusy(true);
  try {
    const result = await sendMsg({ type: "QP_COPY_FOR_DESKTOP" });
    if (!result.ok) return showFeedback("error", result.error);
    await navigator.clipboard.writeText(result.transfer);
    showFeedback("ok", "已复制邮箱和本页权益。请在桌面端点 +，粘贴并确认。");
  } catch {
    showFeedback("error", "复制失败，请允许扩展写入剪贴板后重试");
  } finally {
    await setBusy(false);
  }
});

els.syncCurrentBtn.addEventListener("click", async () => {
  clearFeedback();
  await setBusy(true);
  try {
    await sendMsg({ type: "QP_SAVE_CONFIG", config: collectFormConfig() });
    const res = await sendMsg({ type: "QP_SYNC_CURRENT_TAB" });
    if (res.ok) {
      showFeedback("ok", res.summary || "当前页已成功同步至 QuotaPilot");
    } else {
      showFeedback("error", res.error || "当前页同步失败");
    }
    await hydrate();
  } finally {
    await setBusy(false);
  }
});

els.syncAllBtn.addEventListener("click", async () => {
  clearFeedback();
  await setBusy(true);
  try {
    await sendMsg({ type: "QP_SAVE_CONFIG", config: collectFormConfig() });
    const res = await sendMsg({ type: "QP_SYNC_ALL_ENABLED" });
    if (res.ok) {
      showFeedback(
        "ok",
        `全量同步完成（更新 ${res.syncedPoolsCount ?? 0} 个池）：${res.summary || ""}`,
      );
    } else {
      showFeedback("error", res.error || "全量同步失败");
    }
    await hydrate();
  } finally {
    await setBusy(false);
  }
});

void hydrate();
