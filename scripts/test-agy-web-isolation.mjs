// Offline Chromium experiment. All documents are synthetic, with no login or real user data.
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";
import { build } from "esbuild";

const extension = new URL("../extension/", import.meta.url);
const source = await readFile(new URL("agy-web-check.js", extension), "utf8");
const { inspectAgyWeb } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const popupHtml = await readFile(new URL("popup.html", extension), "utf8");
const popupCss = await readFile(new URL("popup.css", extension), "utf8");
const popup = await build({ entryPoints: ["extension/popup.js"], bundle: true, write: false });

const base = await realpath(tmpdir());
const root = await mkdtemp(join(base, "qp-web-fixtures-"));
const url = "https://antigravity.google.com/";
const avatar = id => `<button aria-label="Google Account: ${id}@example.invalid">Profile</button>`;
const panel = text => `<section aria-label="Model quotas"><ul><li>${text}</li></ul></section>`;

// Render the packaged popup with only the Chrome APIs it should call, all offline.
async function checkPopup(page, activeUrl, result) {
  await page.setContent(popupHtml.replace(/<script[^>]*><\/script>|<link[^>]*>/g, ""));
  await page.addStyleTag({content: popupCss});
  await page.evaluate(({activeUrl, result}) => {
    window.calls = [];
    const chrome = window.chrome;
    chrome.storage = { local: {get: async () => ({})}, onChanged: {addListener() {}} };
    chrome.tabs = { query: async () => [{id: 1, url: activeUrl}] };
    chrome.scripting = { executeScript: async () => {
      window.calls.push("check");
      return [{frameId: 0, result}];
    }};
    chrome.runtime = { sendMessage(message, reply) {
      window.calls.push(message.action || message.type);
      reply({ok: true, config: {}, state: {}, activeUrl});
    }};
  }, {activeUrl, result});
  await page.addScriptTag({content: popup.outputFiles[0].text});
  await page.locator("#sourceList .source-row").first().waitFor({state: "attached", timeout: 3000});
  const button = page.locator("#agyWebCheck");
  const expected = ["status", "QP_GET_BOOTSTRAP"];
  assert.deepEqual(await page.evaluate(() => window.calls), expected);
  assert.equal(await button.isVisible(), activeUrl === url);
  if (activeUrl === url) {
    await button.click({timeout: 3000});
    assert.match(await page.locator("#agyWebStatus").innerText(), /重置提示.*未同步/);
    assert.deepEqual(await page.evaluate(() => window.calls), [...expected, "check"]);
  }
}

async function check(slot, firstVisit) {
  const context = await chromium.launchPersistentContext(join(root, slot), {
    channel: "chrome", headless: true, offline: true, serviceWorkers: "block",
    args: ["--disable-background-networking", "--disable-sync", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    await context.route("**/*", route => route.request().url() === url
      ? route.fulfill({ contentType: "text/html", body: '<meta charset="utf-8"><main></main>' })
      : route.abort());
    const page = context.pages()[0];
    await page.goto(url);
    const marker = await page.evaluate(initial => {
      const existing = localStorage.getItem("fixture");
      if (initial) localStorage.setItem("fixture", initial);
      return existing;
    }, firstVisit ? slot : null);
    assert.equal(marker, firstVisit ? null : slot);
    const who = marker ?? slot;
    const sample = async html => {
      await page.locator("main").evaluate((main, markup) => { main.innerHTML = markup; }, html);
      return page.evaluate(inspectAgyWeb);
    };
    const row = who === "A" ? "Gemini 5h 0% remaining · Resets in 2h" : "Claude 每周 剩余 75% · 3 天后重置";
    const remote = '<h2>Remote Control Instances</h2><button>Refresh instances</button><p>Offline</p>';
    assert.deepEqual(await sample(avatar(who) + remote), {
      owner: "single", panel: false, remaining: false, reset: false, remoteList: true,
    });
    assert.equal((await sample(avatar(who) + remote + panel(row))).reset, true);
    assert.equal((await sample('<div role="log">' + remote + '</div>')).remoteList, undefined);
    assert.equal((await sample('<h2>远程控制实例</h2>')).remoteList, true);
    const result = await sample(avatar(who) + panel(row));
    assert.deepEqual(result, {
      owner: "single", panel: true, remaining: true, reset: true,
    });
    assert.equal((await sample(avatar("A") + avatar("B") + panel(row))).owner, "multiple");
    assert.equal((await sample(panel(row))).owner, "missing");
    assert.equal((await sample(avatar(who) + panel("Gemini 75% used"))).remaining, false);
    assert.equal((await sample(panel("Gemini 101% remaining"))).remaining, false);
    assert.equal((await sample(panel("Gemini 75% left") + panel("Claude resets in 2h"))).reset, false);
    assert.deepEqual(await sample(`<div role="log">${avatar("A")}${panel(row)}</div><div hidden>${panel(row)}</div>`),
      { owner: "missing", panel: false, remaining: false, reset: false });
    await page.goto("about:blank");
    assert.equal(await page.evaluate(inspectAgyWeb), null);
    if (firstVisit) await checkPopup(page, slot === "A" ? url : "https://gemini.google.com/", result);
  } finally {
    await context.close();
  }
}

try {
  for (const slot of ["A", "B"]) await check(slot, true);
  for (const slot of ["B", "A"]) await check(slot, false);
  console.log("PASS: offline profiles A/B reopened B/A, synthetic markers and visibility checks only.");
} finally {
  const path = await realpath(root);
  if (dirname(path) !== base || path !== root) throw new Error("Unexpected temporary directory");
  await rm(path, {recursive: true, maxRetries: 5, retryDelay: 300});
}
