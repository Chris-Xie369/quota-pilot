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

function clampPct(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function parsePercentageBlock(blockText, now) {
  if (!blockText) return null;

  let remainingPct = null;
  const usedMatch =
    blockText.match(/已使用\s*(\d{1,3})\s*%/) ||
    blockText.match(/(\d{1,3})\s*%\s*used\b/i) ||
    blockText.match(/used\s*(\d{1,3})\s*%/i);
  if (usedMatch) {
    remainingPct = clampPct(100 - Number(usedMatch[1]));
  }

  if (remainingPct === null) {
    const remMatch =
      blockText.match(/剩余\s*(\d{1,3})\s*%/) ||
      blockText.match(/(\d{1,3})\s*%\s*(?:remaining|left)\b/i);
    if (remMatch) {
      remainingPct = clampPct(Number(remMatch[1]));
    }
  }

  if (remainingPct === null) return null;

  let nextResetAt = null;
  const resetMatch =
    blockText.match(/(?:重置时间|重置|清零|恢复时间)[:：\s]*([^\n\r]{1,36})/) ||
    blockText.match(/resets?(?:\s+at|\s+in|\s+on)?[:：\s]*([^\n\r]{1,36})/i);
  if (resetMatch) {
    const dateInfo = parseDateAndDay(resetMatch[1], now);
    nextResetAt = dateInfo.iso;
  }

  return { remainingPct, nextResetAt };
}

function sliceBetween(text, startRegex, stopRegexes) {
  const startMatch = text.match(startRegex);
  if (!startMatch || startMatch.index === undefined) return "";
  const afterStart = text.slice(startMatch.index);
  let endIndex = afterStart.length;
  for (const stopRe of stopRegexes) {
    const m = afterStart.slice(startMatch[0].length).match(stopRe);
    if (m && m.index !== undefined) {
      endIndex = Math.min(endIndex, startMatch[0].length + m.index);
    }
  }
  return afterStart.slice(0, endIndex);
}

/**
 * Parse Gemini Web (gemini.google.com/usage and /app).
 * On /usage: extracts real percentage remaining & exact reset timestamps for
 * Current Usage (gemini_web) and Weekly Limit (gemini_weekly).
 * On /app: detects explicit rate-limit banners without clobbering manual calibration.
 */
export function parseGeminiWebSnapshot(snapshot, now = new Date()) {
  const url = typeof snapshot?.url === "string" ? snapshot.url : "";
  const alertTexts = Array.isArray(snapshot?.alertTexts)
    ? snapshot.alertTexts.filter((t) => typeof t === "string" && t.trim())
    : [];
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const detectedEmail = extractDetectedEmail(snapshot, "gemini_web");
  const warnings = [];
  const account = {};
  const pools = [];

  const looksLikeUsagePage =
    url.includes("/usage") ||
    /(?:用量限额|Usage\s+limits)[\s\S]{0,400}(?:当前用量|每周限额|Current\s+usage|Weekly\s+limit)/i.test(
      body,
    );

  if (looksLikeUsagePage) {
    // Only match tier badge right next to the header ("用量限额\nPRO"), never the upsell card below
    const headerTierMatch = body.match(
      /(?:用量限额|Usage\s+limits)[\s\r\n]{1,20}(ULTRA|PRO|PLUS)\b/i,
    );
    if (headerTierMatch) {
      const token = headerTierMatch[1].toUpperCase();
      if (token === "ULTRA") account.planTier = "AI Ultra";
      else if (token === "PRO") account.planTier = "AI Pro";
      else if (token === "PLUS") account.planTier = "AI Plus";
    }

    const currentBlock = sliceBetween(
      body,
      /(?:当前用量|Current\s+usage)/i,
      [/(?:每周限额|Weekly\s+limit)/i, /(?:使用\s*AI|Upgrade\s+to|用量设置|Usage\s+settings)/i],
    );
    const currentParsed = parsePercentageBlock(currentBlock, now);
    if (currentParsed) {
      const pool = {
        poolKey: "gemini_web",
        category: "gemini",
        layer: "core",
        name: "Gemini 当前用量",
        mode: "status",
        percentage: currentParsed.remainingPct,
        resetType: "rolling_cooldown",
        cooldownHours: 5,
        windowHours: 5,
        windowLabel: "当前",
      };
      if (currentParsed.nextResetAt) {
        pool.nextResetAt = currentParsed.nextResetAt;
      }
      pools.push(pool);
    }

    const weeklyBlock = sliceBetween(
      body,
      /(?:每周限额|Weekly\s+limit)/i,
      [/(?:使用\s*AI|Upgrade\s+to|用量设置|Usage\s+settings|额外用量|Extra\s+usage)/i],
    );
    const weeklyParsed = parsePercentageBlock(weeklyBlock, now);
    if (weeklyParsed) {
      const weeklyPool = {
        poolKey: "gemini_weekly",
        category: "gemini",
        layer: "core",
        name: "Gemini 每周限额",
        mode: "status",
        percentage: weeklyParsed.remainingPct,
        resetType: "rolling_cooldown",
        cooldownHours: 168,
        windowHours: 168,
        windowLabel: "每周",
      };
      if (weeklyParsed.nextResetAt) {
        weeklyPool.nextResetAt = weeklyParsed.nextResetAt;
      }
      pools.push(weeklyPool);
    }

    if (pools.length > 0) {
      const summaryParts = [];
      if (currentParsed) summaryParts.push(`当前剩 ${currentParsed.remainingPct}%`);
      if (weeklyParsed) summaryParts.push(`每周剩 ${weeklyParsed.remainingPct}%`);
      return {
        source: "gemini_web",
        matched: true,
        detectedEmail,
        account,
        pools,
        summary: `Gemini ${summaryParts.join(" · ")}`,
        warnings,
      };
    }

    warnings.push("已打开 Gemini 用量页面，但未解析出百分比数值");
    return {
      source: "gemini_web",
      matched: false,
      detectedEmail,
      account,
      pools: [],
      summary: "未读取到 Gemini 用量百分比",
      warnings,
    };
  }

  // Fallback for gemini.google.com/app chat page: rate-limit banner detection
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
