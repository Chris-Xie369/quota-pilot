export function isAgyWeb(url) {
  try {
    const page = new URL(url);
    return page.protocol === "https:" && page.origin === "https://antigravity.google.com"
      && !page.username && !page.password;
  } catch { return false; }
}

// Serialized into the top frame by Chrome. Return presence flags only.
export function inspectAgyWeb() {
  if (window.top !== window || location.origin !== "https://antigravity.google.com" ||
      location.protocol !== "https:" || document.visibilityState !== "visible") return null;
  const visible = node => !node.closest(
    '[hidden],[aria-hidden="true"],[inert],[contenteditable],textarea,pre,code,[role="log"],[role="textbox"]'
  ) && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const owners = new Set();
  for (const button of document.querySelectorAll('button[aria-label*="@"],a[aria-label*="@"],[role="button"][aria-label*="@"]')) {
    const label = button.getAttribute("aria-label").trim();
    if (!visible(button) || !/^Google\s*(?:Account|账号|帐号|账户|帳戶|帳號)(?=[\s:：(/]|$)/i.test(label)) continue;
    for (const email of label.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig) || []) owners.add(email.toLowerCase());
  }
  const owner = owners.size > 1 ? "multiple" : owners.size ? "single" : "missing";
  const flags = { owner, panel: false, remaining: false, reset: false };
  const title = /^(?:model quotas?|quota usage|usage limits|模型配额|模型额度|用量限制|额度用量)$/i;
  for (const panel of document.querySelectorAll('section,[role="region"],[role="dialog"],dialog')) {
    if (!visible(panel)) continue;
    const heading = panel.querySelector('h1,h2,h3,h4,[role="heading"]');
    if (!title.test(panel.getAttribute("aria-label")?.trim() || "") &&
        !(heading && visible(heading) && title.test(heading.innerText.trim()))) continue;
    flags.panel = true;
    for (const row of panel.querySelectorAll('li,tr,[role="row"],[role="listitem"],[role="group"],article')) {
      if (!visible(row) || row.querySelector('textarea,[contenteditable],[role="log"],pre,code,li,tr,[role="row"],[role="listitem"],article')) continue;
      const text = row.innerText.normalize("NFKC").replace(/\s+/g, " ").trim();
      if (text.length > 320 || !/Gemini|Claude|GPT|third.party|第三方/i.test(text)) continue;
      const percent = text.match(/(?<![\d.,+-])(\d{1,3}(?:\.\d+)?)\s*%/g);
      if (percent?.length !== 1 || parseFloat(percent[0]) > 100 ||
          !/(?:remaining|left|available|剩余|可用)/i.test(text) || /used|consumed|已用|已使用/i.test(text)) continue;
      flags.remaining = true;
      if (/(?:reset[s]?|refresh(?:es)?|重置|刷新|恢复).{0,24}\d|(?:\d+\s*(?:小时|分钟|天)后)(?:重置|刷新|恢复)/i.test(text)) {
        flags.reset = true;
        break;
      }
    }
    if (flags.reset) break;
  }
  if (!flags.panel) {
    for (const heading of document.querySelectorAll('main h2,#main-content h2,[role="main"] h2,[role="heading"][aria-level="2"]')) {
      if (visible(heading) && /^(?:Remote Control Instances|远程控制实例|遠端控制執行個體)$/i.test(heading.innerText.trim())) {
        return { ...flags, remoteList: true };
      }
    }
  }
  return flags;
}

export async function checkAgyTab() {
  const foreground = async () => (await chrome.tabs.query({active: true, currentWindow: true}))[0];
  try {
    const tab = await foreground();
    if (!tab?.id || !isAgyWeb(tab.url)) return null;
    const frames = await chrome.scripting.executeScript({
      target: {tabId: tab.id, frameIds: [0]}, func: inspectAgyWeb,
    });
    const current = await foreground();
    if (current?.id !== tab.id || current.url !== tab.url || frames.length !== 1 || frames[0].frameId !== 0) return null;
    return frames[0].result ?? null;
  } catch { return null; }
}

export function describeAgyCheck(result) {
  if (!result) return "无法检查，请回到 Antigravity 网页重新打开扩展。";
  const owner = result.owner === "single" ? "发现一个账号标识" :
    result.owner === "multiple" ? "发现多个账号，无法确认归属" : "未识别账号标识";
  if (!result.panel && result.remoteList) {
    return owner + "。当前为远程控制列表，未发现模型额度和重置时间。未同步，保留上次记录。";
  }
  const quota = !result.panel ? "未识别模型额度区域" : !result.remaining ? "未识别剩余百分比" :
    result.reset ? "发现剩余百分比和重置提示" : "发现剩余百分比，未识别重置提示";
  return owner + "。 " + quota + "。仅检查页面，未同步。";
}
