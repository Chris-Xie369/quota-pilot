export const paymentPermission = { origins: ["https://payments.google.com/*"] };

// Serialized by chrome.scripting. Never return the component's text or identifiers.
export function readPrepayLabel() {
  if (location.origin !== "https://payments.google.com" ||
      !/^\/payments\/u\/\d+\/embedded_landing_page\/?$/.test(location.pathname) ||
      location.ancestorOrigins.length !== 1 ||
      location.ancestorOrigins[0] !== "https://aistudio.google.com") return null;
  const body = (document.body?.innerText || "").normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g,"");
  const match = body.match(/(?:赠金余额|credits? balance)[^\d$¥]{0,60}?((?:US\$|USD|\$|¥)\s*\d[\d,]*(?:\.\d+)?)(?:[^\d$¥]{0,160})(?:预付费|prepay)/i);
  return match ? "Prepay balance: " + match[1] : null;
}

export async function withPrepayLabel(tabId, snapshot) {
  if (!snapshot?.url || !/^https:\/\/aistudio\.google\.com\/(?:u\/\d+\/)?billing(?:[?#]|$)/.test(snapshot.url)) return snapshot;
  const settings = await chrome.storage.local.get(["qpDesktopEnabled","qpPrepay"]);
  if (!settings.qpDesktopEnabled || !settings.qpPrepay || !await chrome.permissions.contains(paymentPermission)) return snapshot;
  try {
    const frames = await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:readPrepayLabel});
    const labels = frames.filter(f => f.frameId !== 0 && f.result);
    if (labels.length !== 1 || (await chrome.tabs.get(tabId)).url !== snapshot.url) return snapshot;
    return {...snapshot,bodyText:labels[0].result};
  } catch { return snapshot; }
}
