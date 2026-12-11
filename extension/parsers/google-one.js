import { extractDetectedEmail, parseDateAndDay, parseMoney } from "./common.js";

/**
 * Parse Google One (one.google.com) subscription plan tier, monthly price, currency & billing day.
 * Omits unparsed fields so user-entered fallback data on the server is never overwritten.
 */
export function parseGoogleOneSnapshot(snapshot, now = new Date()) {
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const title = typeof snapshot?.title === "string" ? snapshot.title : "";
  const combined = `${title}\n${body}`;
  const detectedEmail = extractDetectedEmail(snapshot, "google_one");
  const warnings = [];

  // 1. Plan tier detection: prefer explicit "Current plan / 当前状态" section so upsell text cannot override
  const currentSectionMatch = combined.match(
    /(?:当前状态|当前方案|Current\s+plan|Your\s+plan)[\s\S]{0,180}/i,
  );
  const tierScope = currentSectionMatch ? currentSectionMatch[0] : combined;

  let planTier = null;
  if (/\bGoogle\s+AI\s+Ultra\b|\bAI\s+Ultra\b/i.test(tierScope)) {
    planTier = "AI Ultra";
  } else if (
    /\bGoogle\s+AI\s+Pro\b|\bGoogle\s+One\s+AI\s+Premium\b|\bAI\s+Pro\b|\bAI\s+Premium\b/i.test(
      tierScope,
    )
  ) {
    planTier = "AI Pro";
  } else if (/\bGoogle\s+AI\s+Plus\b|\bAI\s+Plus\b/i.test(tierScope)) {
    planTier = "AI Plus";
  }

  // Fallback to full text only if current-plan section didn't match
  if (!planTier && tierScope !== combined) {
    if (/\bGoogle\s+AI\s+Ultra\b|\bAI\s+Ultra\b/i.test(combined)) {
      planTier = "AI Ultra";
    } else if (
      /\bGoogle\s+AI\s+Pro\b|\bGoogle\s+One\s+AI\s+Premium\b|\bAI\s+Pro\b|\bAI\s+Premium\b/i.test(
        combined,
      )
    ) {
      planTier = "AI Pro";
    } else if (/\bGoogle\s+AI\s+Plus\b|\bAI\s+Plus\b/i.test(combined)) {
      planTier = "AI Plus";
    }
  }

  // 2. Price & currency detection (look near billing period words, never treat credits as money)
  let monthlyCost = null;
  let currency = null;

  const billingManagedThirdParty =
    /managed\s+(?:through|by)\s+(?:apple|google\s+play)|billed\s+through\s+(?:apple|app\s+store|google\s+play)|provided\s+by\s+\S+|由\s*(?:Apple(?:\s+App\s+Store)?|App\s*Store|Google\s*Play)\s*(?:管理|扣费|代扣)|由[^\n\r]{1,20}提供/i.test(
      combined,
    );

  // Match monthly price pattern
  const lines = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Skip promotional upgrade banners or credit offers
    if (/upgrade|试用|free\s+trial|off\s+for|get\s+\d[\d,]*\s+monthly\s+ai\s+credits/i.test(line)) {
      continue;
    }

    if (/\/(?:mo|month)|per\s+month|每月|\/月/i.test(line)) {
      const money = parseMoney(line);
      if (money && money.amount > 0) {
        monthlyCost = money.amount;
        currency = money.currency;
        break;
      }
    }

    if (/\/(?:yr|year)|per\s+year|每年|\/年/i.test(line)) {
      const money = parseMoney(line);
      if (money && money.amount > 0) {
        monthlyCost = Number((money.amount / 12).toFixed(2));
        currency = money.currency;
        break;
      }
    }
  }

  if (monthlyCost === null && billingManagedThirdParty) {
    warnings.push("检测到合作方/应用商店代扣套餐（未展示月费，保持已有手动设置）");
  }

  // 2b. Third-party billing provider extraction
  let billingProvider = null;
  if (
    /managed\s+(?:through|by)\s+apple|billed\s+through\s+(?:apple|app\s+store)|由\s*(?:Apple(?:\s+App\s+Store)?|App\s*Store)\s*(?:管理|扣费|代扣|提供)/i.test(
      combined,
    )
  ) {
    billingProvider = "Apple App Store";
  } else if (
    /managed\s+(?:through|by)\s+google\s+play|billed\s+through\s+google\s+play|由\s*Google\s*Play\s*(?:管理|扣费|代扣|提供)/i.test(
      combined,
    )
  ) {
    billingProvider = "Google Play";
  } else {
    const zhProvidedMatch = combined.match(/由\s*([^\s提供]{1,24})\s*提供/);
    const enProvidedMatch = combined.match(/provided\s+by\s+([^\s.,;\n\r]+)/i);
    if (zhProvidedMatch && zhProvidedMatch[1]) {
      billingProvider = zhProvidedMatch[1].trim();
    } else if (enProvidedMatch && enProvidedMatch[1]) {
      billingProvider = enProvidedMatch[1].trim();
    } else if (billingManagedThirdParty) {
      billingProvider = "运营商代付";
    }
  }

  // 3. Next billing / renewal day
  let billingDay = null;
  const billingSnippetMatch = combined.match(
    /(?:next\s+(?:billing|payment|charge)(?:\s+date)?|renews?(?:\s+on)?|billing\s+date|下次(?:扣费|付款|续费|续订)(?:日期)?|续订日期)[^\n\r]{0,50}|每月\s*\d{1,2}\s*[日号]\s*(?:扣费|付款|续费|续订)?/i,
  );
  if (billingSnippetMatch) {
    const parsedDate = parseDateAndDay(billingSnippetMatch[0], now);
    if (parsedDate.dayOfMonth !== null) {
      billingDay = parsedDate.dayOfMonth;
    }
  }

  const account = {};
  if (planTier) account.planTier = planTier;
  if (monthlyCost !== null) account.monthlyCost = monthlyCost;
  if (currency) account.currency = currency;
  if (billingDay !== null) account.billingDay = billingDay;
  if (billingProvider) account.billingProvider = billingProvider;

  const matched = Object.keys(account).length > 0;
  if (!matched) {
    warnings.push("未在当前 Google One 页面中识别到套餐或扣费日（可能处于子页面或未订阅）");
  }

  const parts = [];
  if (planTier) parts.push(planTier);
  if (monthlyCost !== null && currency) {
    parts.push(`${currency === "CNY" ? "¥" : "$"}${monthlyCost}/月`);
  } else if (billingProvider) {
    parts.push(billingProvider);
  }
  if (billingDay !== null) parts.push(`每月${billingDay}日`);

  return {
    source: "google_one",
    matched,
    detectedEmail,
    account,
    pools: [],
    summary: parts.length > 0 ? parts.join(" · ") : "未识别到订阅信息",
    warnings,
  };
}
