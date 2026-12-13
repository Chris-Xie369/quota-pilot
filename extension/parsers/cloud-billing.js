import { extractDetectedEmail, parseDateAndDay, parseMoney } from "./common.js";

/**
 * Parse Google Cloud Billing promotional / monthly credits balance.
 * Gracefully degrades (emits pools: []) when no explicit credit widget is present.
 */
export function parseCloudBillingSnapshot(snapshot, now = new Date()) {
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "cloud_billing");
  const warnings = [];

  // A dated grant expires once. Only use an explicitly labelled remaining amount.
  const grants = new Map();
  for (const row of body.split(/\r?\n/)) {
    if (!/Google Developer Program|开发者计划/i.test(row)) continue;
    const amount = row.match(/(?:remaining|剩余(?:赠金|金额)?)[\s:：]*((?:USD|CNY|US\$|\$|¥|￥)\s*[\d,.]+)/i);
    const end = row.match(/(?:expires?(?:\s+on)?|到期(?:日|日期)?)[\s:：]*([^\t|]+)/i);
    if (!amount || !end) continue;
    const money = parseMoney(amount[1]);
    const date = parseDateAndDay(end[1], now).iso;
    if (!money || !date) continue;
    const day = new Date(date);
    const key = "cloud_grant_" + [day.getFullYear(), day.getMonth()+1, day.getDate()].map(v => String(v).padStart(2,"0")).join("") + "_" + money.currency.toLowerCase();
    const grant = grants.get(key) || {
      poolKey:key, category:"cloud_credit", layer:"core", name:"开发者赠金 · " + (day.getMonth()+1) + "/" + day.getDate() + " 到期",
      mode:"numeric", unit:money.currency, remainingValue:0, resetType:"manual", nextResetAt:date, quickStep:1,
    };
    grant.remainingValue += money.amount;
    grants.set(key, grant);
  }
  if (grants.size) return { source:"cloud_billing", matched:true, detectedEmail, account:{},
    pools:[...grants.values()], summary:grants.size + " 批开发者赠金", warnings };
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
    name: "Google Cloud 赠金",
    mode: "numeric",
    remainingValue: foundMoney.amount,
    unit: foundMoney.currency,
    quickStep: 1,
    quickStepSecondary: 5,
    resetType: parsedDate.dayOfMonth && /monthly|每月|月度/i.test(snippetMatched) ? "monthly_day" : "manual",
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
