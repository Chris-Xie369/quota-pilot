(function () {
  "use strict";

  const MAX_BODY_CHARS = 60000;
  let lastUrl = window.location.href;
  let lastSentKey = "";
  let debounceTimer = null;

  function collectSnapshot() {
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
      // Ignore DOM selector failures on restricted elements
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
      // Ignore DOM selector failures
    }

    const bodyText = ((document.body && document.body.innerText) || "").slice(
      0,
      MAX_BODY_CHARS,
    );

    return {
      url: window.location.href,
      title: document.title || "",
      bodyText,
      accountHints: accountHints.slice(0, 12),
      alertTexts: alertTexts.slice(0, 12),
      capturedAt: new Date().toISOString(),
    };
  }

  function emitPassiveSnapshot(force) {
    const snapshot = collectSnapshot();
    const dedupeKey = `${snapshot.url}::${snapshot.bodyText.length}`;
    if (!force && dedupeKey === lastSentKey) {
      return;
    }
    lastSentKey = dedupeKey;

    try {
      chrome.runtime.sendMessage(
        {
          type: "QP_PAGE_SNAPSHOT",
          trigger: "passive",
          snapshot,
        },
        () => {
          // Suppress unchecked lastError when service worker restarts
          void chrome.runtime.lastError;
        },
      );
    } catch {
      // Ignore invalidated extension context after reload
    }
  }

  function schedulePassiveCapture(delayMs, force) {
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      emitPassiveSnapshot(force);
    }, delayMs);
  }

  // Initial capture after SPA settles
  schedulePassiveCapture(2200, true);

  // Watch SPA route changes inside Google apps
  window.setInterval(() => {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      schedulePassiveCapture(2500, true);
    }
  }, 1500);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === "QP_CAPTURE_NOW") {
      sendResponse({ ok: true, snapshot: collectSnapshot() });
      return false;
    }
    return false;
  });
})();
