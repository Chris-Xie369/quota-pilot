import { extractDetectedEmail } from "./parsers/common.js";

// Only revisit account routes actually observed in this Chrome profile.
// authuser selects a page, never the destination account for a balance.
export function observedSlot(url, hints) {
  const u = new URL(url);
  if (u.origin !== "https://gemini.google.com") return null;
  const slot = u.pathname.match(/^\/u\/(\d{1,2})\//)?.[1] ?? u.searchParams.get("authuser");
  if (!slot || !/^[1-9]\d?$/.test(slot)) return null;
  const accounts = new Set((hints || []).filter(h => /Google\s*(?:account|账号|账户|帳戶|帳號)/i.test(h))
    .map(h=>extractDetectedEmail({accountHints:[h]},"gemini_web")).filter(Boolean));
  return accounts.size === 1 ? {slot,email:[...accounts][0]} : null;
}

export function refreshTargets(slots) {
  const targets = [];
  for (const slot of ["", ...Object.keys(slots).filter(s => /^[1-9]\d?$/.test(s))]) {
    for (const key of ["gemini_web","google_one","google_ai_credits","google_flow","colab","developer","ai_studio","cloud_billing"]) {
      targets.push({key,slot,email:slot ? slots[slot] : null});
    }
  }
  return targets;
}
