import type { Page } from "playwright-core";
import {
  buildBatchSyncPayload,
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  extractDetectedEmail,
  normalizeAccountKey,
  parsePageSnapshot,
  type PageSnapshot,
  type ParsedSourceResult,
} from "../../../extension/parsers/index.js";

export {
  buildBatchSyncPayload,
  detectAuthOrCaptcha,
  detectSourceFromUrl,
  extractDetectedEmail,
  normalizeAccountKey,
  parsePageSnapshot,
  type PageSnapshot,
  type ParsedSourceResult,
};

/**
 * Extract a structured DOM & text snapshot inside a Playwright page.
 * Mirrors extension/content/passive-capture.js without requiring any Chrome extension.
 */
export async function capturePageSnapshot(page: Page): Promise<PageSnapshot> {
  return await page.evaluate(() => {
    const MAX_BODY_CHARS = 60000;
    const accountHints: string[] = [];
    const seenHints = new Set<string>();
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
      // Ignore DOM selector errors
    }

    const alertTexts: string[] = [];
    const seenAlerts = new Set<string>();
    try {
      document
        .querySelectorAll(
          "[role='alert'], [role='status'], [aria-live='polite'], [aria-live='assertive']",
        )
        .forEach((el) => {
          const text = ((el as HTMLElement).innerText || el.textContent || "").trim();
          if (text && text.length <= 600 && !seenAlerts.has(text)) {
            seenAlerts.add(text);
            alertTexts.push(text);
          }
        });
    } catch {
      // Ignore DOM selector errors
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
  });
}
