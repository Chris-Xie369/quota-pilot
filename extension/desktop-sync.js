import { buildDesktopTransfer, detectSourceFromUrl, SOURCE_META } from "./parsers/index.js";

import { observedSlot, refreshTargets } from "./profile-refresh.js";

const ALARM = "qp-desktop-hourly";
const HOST = "app.quotapilot.desktop";
const FLAG = "qpDesktopEnabled";
const STATUS = "qpDesktopMessage";

export function initDesktopSync(visit) {
  let port, running = false, sequence = 0;
  const pending = new Map();
  const enabled = async () => !!(await chrome.storage.local.get(FLAG))[FLAG];
  const status = message => chrome.storage.local.set({ [STATUS]: message });

  function send(message) {
    return new Promise((resolve, reject) => {
      if (!port) {
        const channel = chrome.runtime.connectNative(HOST);
        port = channel;
        channel.onMessage.addListener(reply => {
          if (reply.type === "refresh") { void refresh(); return; }
          pending.get(reply.id)?.(reply);
        });
        channel.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;
          if (channel !== port) return;
          port = null;
          for (const finish of pending.values()) finish({ok:false, error:"连接失败，请在桌面端点 ＋ → 连接 Chrome"});
        });
      }
      const id = ++sequence;
      const timeout = setTimeout(() => finish({ok:false,error:"桌面端没有响应，请确认已启动"}), 15000);
      function finish(reply) {
        pending.delete(id);
        clearTimeout(timeout);
        if (reply.ok) resolve(); else reject(new Error(reply.error || "未保存"));
      }
      pending.set(id, finish);
      try { port.postMessage({ ...message, id }); }
      catch { finish({ok:false, error:"连接中断，请重试"}); }
    });
  }

  // Send each page independently. Never substitute the browser's default email.
  async function capture(snapshot, explicit = false, expected = null) {
    if (!snapshot || !await enabled()) return false;
    const source = detectSourceFromUrl(snapshot.url);
    if (!source || source === "google_auth") return false;
    if (!explicit && source === "gemini_web") {
      const observed = observedSlot(snapshot.url,snapshot.accountHints);
      if (observed) {
        const key = "qpGeminiSlot_" + observed.slot;
        const previous = (await chrome.storage.local.get(key))[key];
        if (previous !== observed.email) {
          await chrome.storage.local.set({[key]:observed.email});
          if (!running) void refresh();
        }
      }
    }
    if (source === "gemini_web" && !new URL(snapshot.url).pathname.includes("/usage")) return false;
    let data;
    try { data = JSON.parse(buildDesktopTransfer(snapshot)); }
    catch (error) {
      if (explicit) throw error;
      return false;
    }
    if (expected && data.accountKey !== expected) throw new Error("网页账号已变化，跳过该页");
    data.foreground = !!snapshot.foreground;
    if (!await enabled()) return false;
    try {
      await send({ type:"capture", data });
      if (!running) await status(SOURCE_META[source].label + " 已保存 · " + data.accountKey);
      return true;
    } catch (err) {
      await status(err.message);
      if (explicit) throw err;
      return false;
    }
  }

  async function refresh() {
    if (!await enabled() || running || !chrome.runtime.id) return;
    running = true;
    const saved = [], skipped = [];
    try {
      await send({type:"ping"});
      const slots = {};
      const keys = await chrome.storage.local.getKeys();
      for (const name of keys.filter(k=>k.startsWith("qpGeminiSlot_"))) {
        slots[name.slice("qpGeminiSlot_".length)] = (await chrome.storage.local.get(name))[name];
      }
      const blocked = new Set();
      for (const {key,slot,email} of refreshTargets(slots)) {
        if (blocked.has(slot)) continue;
        if (!await enabled()) return;
        const label = SOURCE_META[key].label;
        if (key === "ai_studio" && !(await chrome.storage.local.get("qpPrepay")).qpPrepay) {
          skipped.push("API 预付余额（可选授权）");
          continue;
        }
        await status("正在检查 " + label + "…");
        try {
          const page = await visit(key,true,slot);
          if (!page || detectSourceFromUrl(page.url) !== key) {
            skipped.push(label);
            if (page && detectSourceFromUrl(page.url) === "google_auth") {
              if (key === "gemini_web") blocked.add(slot);
              skipped[skipped.length-1] += "（需登录）";
            }
            continue;
          }
          if (key==="google_flow" && /体验并参与塑造|experience and help shape/i.test(page.bodyText)) {
            skipped.push("Flow（首次引导未完成）");
            continue;
          }
          if (await capture(page,true,email)) saved.push(label);
          else skipped.push(label);
        } catch (error) {
          skipped.push(label + "（" + (error.message.includes("账号") ? "未核实邮箱" : error.message.includes("此页没有") ? "无余额字段" : "读取或保存失败") + "）");
          if (!port || error.message.includes("启动 QuotaPilot")) throw error;
        }
      }
      const summary = saved.length ? "已保存 " + saved.join("、") : "未获取数据，请检查登录、账号头像和桌面端";
      if (await enabled()) await status(summary + (skipped.length ? "。未更新 " + skipped.join("、") : "") + " · " + new Date().toLocaleTimeString());
    } catch (error) { await status(error.message); }
    finally { running = false; }
  }

  async function command(action) {
    if (action === "disable") {
      await chrome.storage.local.set({[FLAG]:false, [STATUS]:"已暂停本机同步"});
      await chrome.alarms.clear(ALARM);
      port?.disconnect();
      port = null;
      for (const finish of pending.values()) finish({ok:false,error:"已暂停"});
    }
    if (action === "enable") {
      await send({type:"ping"});
      await chrome.storage.local.set({[FLAG]:true});
      await chrome.alarms.create(ALARM,{periodInMinutes:60});
    }
    if (action === "enable" || action === "refresh") void refresh();
    const data = await chrome.storage.local.get([FLAG,STATUS]);
    return {ok:true, enabled:!!data[FLAG], message:data[STATUS] || "无需密钥。先在桌面端点 ＋ → 连接 Chrome。"};
  }

  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) void refresh(); });
  chrome.runtime.onStartup.addListener(() => { void refresh(); });
  void enabled().then(async on => {
    if (!on) return;
    if (!await chrome.alarms.get(ALARM)) await chrome.alarms.create(ALARM,{periodInMinutes:60});
    await send({type:"ping"});
  }).catch(err => status(err.message));
  return {capture,command};
}
