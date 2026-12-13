import {
  extractDetectedEmail,
  parseDateAndDay,
  parseLocaleNumber,
} from "./common.js";

/**
 * Parse Google Flow (labs.google/fx/tools/flow) AI Credits & reset metadata.
 */
export function parseGoogleFlowSnapshot(snapshot, now = new Date()) {
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "google_flow");
  const warnings = [];

  let remainingValue = null;
  let totalValue = null;

  // Pattern 1: Explicit ratio e.g. "850 / 1,000 credits", "850 / 1000 AI 积分"
  const ratioMatch = body.match(
    /(\d[\d,]*(?:\.\d+)?)\s*\/\s*(\d[\d,]*(?:\.\d+)?)\s*(?:AI\s*)?(?:credits?|积分|点数)/i,
  );
  if (ratioMatch) {
    remainingValue = parseLocaleNumber(ratioMatch[1]);
    totalValue = parseLocaleNumber(ratioMatch[2]);
  }

  // Pattern 2: Remaining label before value e.g. "Remaining credits: 850", "剩余积分：850", "当前剩余 420 积分"
  if (remainingValue === null) {
    const remLabelMatch = body.match(
      /(?:remaining\s*(?:AI\s*)?credits?|credits?\s*remaining|剩余\s*(?:AI\s*)?(?:积分|额度|点数)?)[:：\s]*(\d[\d,]*(?:\.\d+)?)(?:\s*(?:AI\s*)?(?:credits?|积分|点数))?/i,
    );
    if (remLabelMatch) {
      remainingValue = parseLocaleNumber(remLabelMatch[1]);
    }
  }

  // Pattern 3: Value before credits label e.g. "850 AI credits", "850 Credits", "850\nAI credits"
  if (remainingValue === null) {
    const valBeforeMatch = body.match(
      /(\d[\d,]*(?:\.\d+)?)\s*(?:AI\s*)?(?:credits?|积分|点数)(?![ \t]*(?:per\s+month|monthly|\/mo|每月))/i,
    );
    if (valBeforeMatch) {
      remainingValue = parseLocaleNumber(valBeforeMatch[1]);
    }
  }

  // Pattern 4: Multiline label above value e.g. "AI Credits\n850"
  if (remainingValue === null) {
    const labelAboveMatch = body.match(
      /(?:AI\s*credits?|Flow\s*credits?|可用积分)[\s:\n\r]+(\d[\d,]*(?:\.\d+)?)/i,
    );
    if (labelAboveMatch) {
      remainingValue = parseLocaleNumber(labelAboveMatch[1]);
    }
  }

  // Extract optional reset / refresh date snippet
  let nextResetAt = null;
  let resetDayOfMonth = null;
  const resetSnippetMatch = body.match(
    /[^\n\r]{0,40}(?:resets?|renews?|refreshes?|next\s+reset|重置|清零|刷新|续期)[^\n\r]{0,60}/i,
  );
  if (resetSnippetMatch) {
    const dateInfo = parseDateAndDay(resetSnippetMatch[0], now);
    nextResetAt = dateInfo.iso;
    resetDayOfMonth = dateInfo.dayOfMonth;
  }

  if (remainingValue === null) {
    const isOnboarding =
      /体验并参与塑造\s*AI\s*创意工具|Experience\s+and\s+help\s+shape\s+AI\s+creative\s+tools/i.test(
        body,
      );
    const msg = isOnboarding
      ? "Google Flow 停留在首次引导页，请打开 flow.google.com 点一次「下一步」进入工作台后再刷新"
      : "未在当前 Google Flow 页面中检测到明确的剩余 Credits 数字";
    warnings.push(msg);
    return {
      source: "google_flow",
      matched: false,
      detectedEmail,
      account: {},
      pools: [],
      summary: isOnboarding ? "Flow 需完成首次引导" : "未识别到 Flow Credits 余额",
      warnings,
    };
  }

  if (totalValue !== null && totalValue > 0 && remainingValue > totalValue) {
    // Guard against misparsed swapped ratio
    totalValue = null;
  }

  const pool = {
    poolKey: "flow_credits",
    category: "credits",
    layer: "core",
    name: "Google Flow Credits",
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
    source: "google_flow",
    matched: true,
    detectedEmail,
    account: {},
    pools: [pool],
    summary,
    warnings,
  };
}
