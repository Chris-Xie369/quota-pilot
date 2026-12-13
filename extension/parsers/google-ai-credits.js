import {
  extractDetectedEmail,
  parseDateAndDay,
  parseLocaleNumber,
} from "./common.js";

/**
 * Parse Google One AI Credits (one.google.com/ai/credits) remaining credits & reset metadata.
 */
export function parseGoogleAiCreditsSnapshot(snapshot, now = new Date()) {
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "google_ai_credits");
  const warnings = [];
  if (snapshot.url?.includes("/ai/activity")) {
    const pools = [];
    const fields = [
      ["ai_credits","AI 点数", /(?:^|\n)\s*(?:AI 点数|AI 积分|AI credits)\s*[:：]?\s*([\d,]+)(?=\s|$)/i],
      ["flow_credits","Google Flow 点数", /(?:^|\n)\s*(?:(?:Google )?Flow (?:点数|积分|credits))\s*[:：]?\s*([\d,]+)(?=\s|$)/i],
    ];
    for (const [poolKey,name,pattern] of fields) {
      const matched = body.match(pattern);
      if (!matched) continue;
      const remainingValue = parseLocaleNumber(matched[1]);
      if (remainingValue == null) continue;
      const pool = {poolKey,name,category:"credits",layer:"core",mode:"numeric",unit:"Credits",remainingValue,resetType:"manual",quickStep:50};
      if (poolKey === "flow_credits") {
        const refresh = body.slice(matched.index, matched.index+140).match(/(?:下次刷新|下次重置|next refresh)[:：\s]*([^\n]+)/i);
        const date = refresh && parseDateAndDay(refresh[1],now);
        if (date?.iso) pool.nextResetAt=date.iso;
      }
      pools.push(pool);
    }
    if(pools.length) return {source:"google_ai_credits",matched:true,detectedEmail,account:{},pools,
      summary:pools.map(p=>p.name+" "+p.remainingValue).join(" · "),warnings};
    // Do not read individual spending entries or purchase offers as the current balance.
    if (/点数活动记录|credit[s]? activity/i.test(body)) return {
      source:"google_ai_credits",matched:false,detectedEmail,account:{},pools:[],summary:"未读取到点数余额",warnings
    };
  }

  let remainingValue = null;
  let totalValue = null;

  // Pattern 1: Explicit ratio e.g. "850 / 1,000 Available credits", "0 / 1,000 AI credits"
  const ratioMatch = body.match(
    /(\d[\d,]*(?:\.\d+)?)\s*\/\s*(\d[\d,]*(?:\.\d+)?)\s*(?:(?:available|remaining)\s+)?(?:AI\s*)?(?:credits?|积分|点数)/i,
  );
  if (ratioMatch) {
    remainingValue = parseLocaleNumber(ratioMatch[1]);
    totalValue = parseLocaleNumber(ratioMatch[2]);
  }

  // Pattern 2: Explicit available/remaining label before value
  if (remainingValue === null) {
    const labelBeforeMatch = body.match(
      /(?:available\s*(?:AI\s*)?credits?|remaining\s*(?:AI\s*)?credits?|credits?\s*(?:available|remaining)|(?:可用|剩余)\s*(?:AI\s*)?(?:积分|额度|点数))[:：\s]*(\d[\d,]*(?:\.\d+)?)/i,
    );
    if (labelBeforeMatch) {
      remainingValue = parseLocaleNumber(labelBeforeMatch[1]);
    }
  }

  // Pattern 3: Value before label e.g. "1,000 Available credits", "0 AI credits"
  if (remainingValue === null) {
    const valBeforeMatch = body.match(
      /(\d[\d,]*(?:\.\d+)?)\s*(?:(?:available|remaining)\s+)?(?:AI\s*)?(?:credits?|积分|点数)(?![ \t]*(?:per\s+month|monthly|\/mo|每月))/i,
    );
    if (valBeforeMatch) {
      remainingValue = parseLocaleNumber(valBeforeMatch[1]);
    }
  }

  // Pattern 4: Multiline or generic label above/before value e.g. "AI Credits\n1,000"
  if (remainingValue === null) {
    const genericLabelMatch = body.match(
      /(?:AI\s*credits?|积分)[\s:：\n\r]+(\d[\d,]*(?:\.\d+)?)/i,
    );
    if (genericLabelMatch) {
      remainingValue = parseLocaleNumber(genericLabelMatch[1]);
    }
  }

  // Extract optional reset / refresh date snippet
  let nextResetAt = null;
  let resetDayOfMonth = null;
  const resetSnippetMatch = body.match(
    /[^\n\r]{0,40}(?:resets?|renews?|refreshes?|next\s+(?:reset|refresh)|重置|清零|刷新|续期)[^\n\r]{0,60}/i,
  );
  if (resetSnippetMatch) {
    const dateInfo = parseDateAndDay(resetSnippetMatch[0], now);
    nextResetAt = dateInfo.iso;
    resetDayOfMonth = dateInfo.dayOfMonth;
  }

  if (remainingValue === null) {
    warnings.push("未在当前 Google AI Credits 页面中检测到明确的剩余 Credits 数字");
    return {
      source: "google_ai_credits",
      matched: false,
      detectedEmail,
      account: {},
      pools: [],
      summary: "未识别到 AI Credits 余额",
      warnings,
    };
  }

  if (totalValue !== null && totalValue > 0 && remainingValue > totalValue) {
    totalValue = null;
  }

  const pool = {
    poolKey: "ai_credits",
    category: "credits",
    layer: "core",
    name: "AI Credits",
    mode: "numeric",
    remainingValue,
    unit: "Credits",
    quickStep: 50,
    quickStepSecondary: 100,
    resetType: resetDayOfMonth === null ? "manual" : "monthly_day",
    windowHours: 720,
    windowLabel: "月度",
  };

  if (totalValue !== null && totalValue > 0) {
    pool.totalValue = totalValue;
    pool.percentage = Math.max(
      0,
      Math.min(100, Math.round((remainingValue / totalValue) * 100)),
    );
  }
  if (resetDayOfMonth !== null) {
    pool.resetDayOfMonth = resetDayOfMonth;
  }
  if (nextResetAt !== null) {
    pool.nextResetAt = nextResetAt;
  }

  const summary =
    totalValue !== null
      ? `${remainingValue.toLocaleString("en-US")} / ${totalValue.toLocaleString("en-US")} Credits`
      : `${remainingValue.toLocaleString("en-US")} Credits`;

  return {
    source: "google_ai_credits",
    matched: true,
    detectedEmail,
    account: {},
    pools: [pool],
    summary,
    warnings,
  };
}
