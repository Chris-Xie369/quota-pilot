import { extractDetectedEmail, parseDateAndDay, parseMoney } from "./common.js";

/**
 * Parse Google Cloud Billing promotional / monthly credits balance.
 * Gracefully degrades (emits pools: []) when no explicit credit widget is present.
 */
export function parseCloudBillingSnapshot(snapshot, now = new Date()) {
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "cloud_billing");
  const warnings = [];

  const creditPatterns = [
    /(?:credits?\s+remaining|remaining\s+credits?|promotional\s+credits?|monthly\s+credits?|free\s+trial\s+credits?)[^\n\r]{0,50}/gi,
    /(?:剩余(?:赠金|抵用金|额度|credit)|可用(?:赠金|抵用金)|月度赠金|赠送额度)[^\n\r]{0,50}/gi,
  ];

  let foundMoney = null;
  let snippetMatched = null;

  for (const regex of creditPatterns) {
    let match;
    while ((match = regex.exec(body)) !== null) {
      const start = Math.max(0, match.index - 20);
      const windowText = body.slice(start, match.index + match[0].length + 40);
      const money = parseMoney(windowText);
      if (money) {
        foundMoney = money;
        snippetMatched = windowText;
        break;
      }
    }
    if (foundMoney) break;
  }

  if (!foundMoney) {
    warnings.push("未在当前 Cloud Billing 页面检测到明确赠金余额，已优雅跳过");
    return {
      source: "cloud_billing",
      matched: false,
      detectedEmail,
      account: {},
      pools: [],
      summary: "未识别到 Cloud 赠金（已跳过不覆盖）",
      warnings,
    };
  }

  const parsedDate = parseDateAndDay(snippetMatched || "", now);
  const pool = {
    poolKey: "cloud_credit",
    category: "cloud_credit",
    layer: "optional",
    name: "Google Cloud 月度赠金",
    mode: "numeric",
    remainingValue: foundMoney.amount,
    unit: foundMoney.currency,
    quickStep: 1,
    quickStepSecondary: 5,
    resetType: "monthly_day",
    windowHours: 720,
    windowLabel: "月度",
  };

  if (parsedDate.dayOfMonth !== null) {
    pool.resetDayOfMonth = parsedDate.dayOfMonth;
  }
  if (parsedDate.iso !== null) {
    pool.nextResetAt = parsedDate.iso;
  }

  return {
    source: "cloud_billing",
    matched: true,
    detectedEmail,
    account: {},
    pools: [pool],
    summary: `${foundMoney.currency === "CNY" ? "¥" : "$"}${foundMoney.amount} 赠金`,
    warnings,
  };
}
