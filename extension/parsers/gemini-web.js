import { extractDetectedEmail, parseDateAndDay } from "./common.js";

const RATE_LIMIT_PATTERNS = [
  /you(?:'|’)ve\s+reached\s+(?:your|the)\s+(?:usage\s+)?limit/i,
  /reached\s+(?:your|the)\s+(?:daily|hourly|current)?\s*(?:chat|message|image|video|model)?\s*limit/i,
  /temporarily\s+(?:limited|unavailable\s+due\s+to\s+high\s+demand|rate\s+limited)/i,
  /quota\s+(?:exceeded|exhausted|limit\s+reached)/i,
  /try\s+again\s+(?:after|in|at)\s+(?:\d{1,2}:\d{2}|\d+\s*(?:hours?|minutes?|hrs?|mins?))/i,
  /(?:已达到?|超出|达到)(?:当前|今日|本时段|使用|请求)?(?:上限|限额|限制|配额)/,
  /配额已用完|额度已用尽|暂时受限|触发限流|请于.{0,20}后重试/,
];

/**
 * Parse Gemini Web (gemini.google.com) rate-limit banners and recovery ETA.
 * When no rate-limit banner is visible, emits pools: [] so manual status calibrations
 * (e.g., "half" or "low") are not overwritten.
 */
export function parseGeminiWebSnapshot(snapshot, now = new Date()) {
  const alertTexts = Array.isArray(snapshot?.alertTexts)
    ? snapshot.alertTexts.filter((t) => typeof t === "string" && t.trim())
    : [];
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "gemini_web");
  const warnings = [];

  // Prioritize structured alert banners; fall back to tail/recent UI chrome where banners live
  const searchTargets = [
    ...alertTexts,
    body.slice(0, 2000),
    body.length > 2000 ? body.slice(-2500) : "",
  ].filter(Boolean);

  let matchedBanner = null;
  for (const chunk of searchTargets) {
    for (const pattern of RATE_LIMIT_PATTERNS) {
      const m = chunk.match(pattern);
      if (m) {
        const idx = Math.max(0, (m.index ?? 0) - 20);
        matchedBanner = chunk.slice(idx, idx + 180);
        break;
      }
    }
    if (matchedBanner) break;
  }

  if (!matchedBanner) {
    return {
      source: "gemini_web",
      matched: true,
      detectedEmail,
      account: {},
      pools: [],
      summary: "无限流提示（保持当前状态）",
      warnings,
    };
  }

  const parsedReset = parseDateAndDay(matchedBanner, now);
  const pool = {
    poolKey: "gemini_web",
    category: "gemini",
    layer: "core",
    name: "Gemini 网页端",
    mode: "status",
    status: "limited",
    percentage: 0,
    resetType: "rolling_cooldown",
    cooldownHours: 5,
    windowHours: 5,
    windowLabel: "5h",
  };

  if (parsedReset.iso) {
    pool.nextResetAt = parsedReset.iso;
  }

  return {
    source: "gemini_web",
    matched: true,
    detectedEmail,
    account: {},
    pools: [pool],
    summary: parsedReset.iso
      ? "检测到限流提示（含预计恢复时间）"
      : "检测到限流提示（已标为限流）",
    warnings,
  };
}
