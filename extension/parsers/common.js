const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const MONTH_MAP = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

/**
 * Normalize an account key / email to lowercase trimmed form.
 */
export function normalizeAccountKey(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

/**
 * Map a live browser URL to one of the supported QuotaPilot collector sources.
 */
export function detectSourceFromUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (host === "accounts.google.com") return "google_auth";
  if (host === "flow.google.com" || (host === "labs.google" && path.startsWith("/fx"))) {
    return "google_flow";
  }
  if (host === "one.google.com") return "google_one";
  if (host === "gemini.google.com") return "gemini_web";
  if (host === "console.cloud.google.com" && path.includes("/billing")) {
    return "cloud_billing";
  }
  return null;
}

/**
 * Detect whether the page requires user login or is blocked by a CAPTCHA/anti-bot check.
 * Never attempts to bypass authentication or bot challenges.
 */
export function detectAuthOrCaptcha(snapshot) {
  const url = typeof snapshot?.url === "string" ? snapshot.url : "";
  const title = typeof snapshot?.title === "string" ? snapshot.title : "";
  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  const combined = `${title}\n${body.slice(0, 4000)}`;

  if (detectSourceFromUrl(url) === "google_auth") {
    if (
      /verify you(?:'|’)re human|unusual traffic|captcha|recaptcha|不是机器人|人机验证/i.test(
        combined,
      )
    ) {
      return {
        blocked: true,
        reason: "captcha",
        message: "检测到 Google 人机验证，请手动在浏览器中完成验证后再同步。",
      };
    }
    return {
      blocked: true,
      reason: "needs_login",
      message: "当前 Google 账号未登录或会话已过期，请在浏览器中登录后再同步。",
    };
  }

  if (
    /sign in to continue|choose an account|verify it(?:'|’)s you|请先登录|选择账号|登录 Google 账号/i.test(
      combined,
    ) &&
    /accounts\.google\.com|Sign in|登录/i.test(combined) &&
    body.length < 3000
  ) {
    return {
      blocked: true,
      reason: "needs_login",
      message: "页面提示需要重新登录 Google 账号。",
    };
  }

  if (
    /detected unusual traffic from your computer|verify you are human|complete the captcha|异常流量|人机身份验证/i.test(
      combined,
    )
  ) {
    return {
      blocked: true,
      reason: "captcha",
      message: "检测到异常流量或人机验证提示，请手动处理后再重试。",
    };
  }

  return { blocked: false };
}

function extractFirstEmail(text) {
  if (typeof text !== "string" || !text) return null;
  const matches = text.match(EMAIL_REGEX);
  if (!matches || matches.length === 0) return null;
  const candidate = matches.find(
    (email) =>
      !email.toLowerCase().endsWith("@example.com") &&
      !email.toLowerCase().includes("noreply@"),
  );
  return candidate ? normalizeAccountKey(candidate) : normalizeAccountKey(matches[0]);
}

/**
 * Extract logged-in Google account email from avatar hints first, with safe body fallback.
 * For Gemini chat pages, never scan arbitrary chat body text to avoid false positives.
 */
export function extractDetectedEmail(snapshot, source) {
  const hints = Array.isArray(snapshot?.accountHints)
    ? snapshot.accountHints
    : [];

  for (const hint of hints) {
    const email = extractFirstEmail(hint);
    if (email) return email;
  }

  if (source === "gemini_web") {
    return null;
  }

  const body = typeof snapshot?.bodyText === "string" ? snapshot.bodyText : "";
  return extractFirstEmail(body.slice(0, 6000));
}

/**
 * Parse comma-formatted or decimal numeric string safely.
 */
export function parseLocaleNumber(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const cleaned = String(raw).replace(/,/g, "").trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parse a money amount and supported currency (USD or CNY) from a text snippet.
 */
export function parseMoney(text) {
  if (typeof text !== "string" || !text) return null;

  // USD patterns: $19.99, US$19.99, USD 19.99, $249.99
  const usdBefore = text.match(
    /(?:US\$|USD\s*|\$)\s*(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  );
  if (usdBefore) {
    const amount = parseLocaleNumber(usdBefore[1]);
    if (amount !== null) return { amount, currency: "USD" };
  }

  const usdAfter = text.match(
    /(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:USD|美元)/i,
  );
  if (usdAfter) {
    const amount = parseLocaleNumber(usdAfter[1]);
    if (amount !== null) return { amount, currency: "USD" };
  }

  // CNY patterns: ¥148, ￥148.00, RMB 148, CNY 148, 148元
  const cnyBefore = text.match(
    /(?:CN¥|CNY\s*|RMB\s*|¥|￥)\s*(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  );
  if (cnyBefore) {
    const amount = parseLocaleNumber(cnyBefore[1]);
    if (amount !== null) return { amount, currency: "CNY" };
  }

  const cnyAfter = text.match(/(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:元|CNY)/i);
  if (cnyAfter) {
    const amount = parseLocaleNumber(cnyAfter[1]);
    if (amount !== null) return { amount, currency: "CNY" };
  }

  return null;
}

/**
 * Parse relative countdowns ("in 3 hours 20 minutes", "3小时后") or calendar dates
 * ("Jan 11, 2027", "2027年1月11日", "每月11日") from bilingual UI text.
 */
export function parseDateAndDay(text, now = new Date()) {
  if (typeof text !== "string" || !text.trim()) {
    // 8. Standalone clock time: 23:23 or 11:23 PM (assign today if upcoming, else tomorrow)
  const clockMatch = text.match(/\b(\d{1,2}):(\d{2})(?:\s*(AM|PM))?\b/i);
  if (clockMatch) {
    let hour = Number(clockMatch[1]);
    const minute = Number(clockMatch[2]);
    const ampm = clockMatch[3]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const ref = new Date(baseMs);
      let candidate = new Date(
        ref.getFullYear(),
        ref.getMonth(),
        ref.getDate(),
        hour,
        minute,
        0,
        0,
      );
      if (candidate.getTime() <= ref.getTime()) {
        candidate = new Date(candidate.getTime() + 24 * 3_600_000);
      }
      return { iso: candidate.toISOString(), dayOfMonth: candidate.getDate() };
    }
  }

  return { iso: null, dayOfMonth: null };
  }

  const baseMs = now instanceof Date && !Number.isNaN(now.getTime())
    ? now.getTime()
    : Date.now();

  // 1. Relative durations (EN / ZH) - require at least one concrete numeric unit
  const relEn = text.match(
    /\b(?:in\s+)?(?:(\d+)\s*d(?:ays?)?(?:\s+(\d+)\s*h(?:ours?|rs?)?)?(?:\s+(\d+)\s*m(?:in(?:utes?)?)?)?|()(\d+)\s*h(?:ours?|rs?)?(?:\s+(\d+)\s*m(?:in(?:utes?)?)?)?|()()(\d+)\s*m(?:in(?:utes?)?)?)\b/i,
  );
  if (relEn) {
    const days = Number(relEn[1] || 0);
    const hours = Number(relEn[2] || relEn[5] || 0);
    const mins = Number(relEn[3] || relEn[6] || relEn[9] || 0);
    const totalMs = ((days * 24 + hours) * 60 + mins) * 60_000;
    if (totalMs > 0) {
      const target = new Date(baseMs + totalMs);
      return { iso: target.toISOString(), dayOfMonth: target.getDate() };
    }
  }

  const relZh = text.match(
    /(?:(\d+)\s*(?:天|日)(?:\s*(\d+)\s*(?:小时|钟头))?(?:\s*(\d+)\s*(?:分钟|分))?|()(\d+)\s*(?:小时|钟头)(?:\s*(\d+)\s*(?:分钟|分))?|()()(\d+)\s*(?:分钟|分))\s*(?:后|内)/,
  );
  if (relZh) {
    const days = Number(relZh[1] || 0);
    const hours = Number(relZh[2] || relZh[5] || 0);
    const mins = Number(relZh[3] || relZh[6] || relZh[9] || 0);
    const totalMs = ((days * 24 + hours) * 60 + mins) * 60_000;
    if (totalMs > 0) {
      const target = new Date(baseMs + totalMs);
      return { iso: target.toISOString(), dayOfMonth: target.getDate() };
    }
  }

  // 2a. Chinese month + day + HH:mm time: 12月11日22:23 or 12月11日 22:23
  const zhMonthDayTime = text.match(
    /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]\s*(\d{1,2}):(\d{2})/,
  );
  if (zhMonthDayTime) {
    const month = Number(zhMonthDayTime[1]) - 1;
    const day = Number(zhMonthDayTime[2]);
    const hour = Number(zhMonthDayTime[3]);
    const minute = Number(zhMonthDayTime[4]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const ref = new Date(baseMs);
      let year = ref.getFullYear();
      let candidate = new Date(year, month, day, hour, minute, 0, 0);
      if (candidate.getTime() < ref.getTime() - 7 * 24 * 3_600_000) {
        year += 1;
        candidate = new Date(year, month, day, hour, minute, 0, 0);
      }
      return { iso: candidate.toISOString(), dayOfMonth: day };
    }
  }

  // 2. Chinese full date: 2027年1月11日
  const zhFull = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (zhFull) {
    const year = Number(zhFull[1]);
    const month = Number(zhFull[2]) - 1;
    const day = Number(zhFull[3]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const d = new Date(year, month, day, 0, 0, 0, 0);
      if (!Number.isNaN(d.getTime())) {
        return { iso: d.toISOString(), dayOfMonth: day };
      }
    }
  }

  // 3. Chinese monthly day: 每月11日 / 11日
  const zhMonthly = text.match(/(?:每月|月度)?\s*(\d{1,2})\s*[日号]/);
  if (zhMonthly && !text.match(/\d+\s*月\s*\d+\s*[日号]/)) {
    const day = Number(zhMonthly[1]);
    if (day >= 1 && day <= 31) {
      return { iso: null, dayOfMonth: day };
    }
  }

  // 4. Chinese month-day: 1月11日
  const zhMonthDay = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (zhMonthDay) {
    const month = Number(zhMonthDay[1]) - 1;
    const day = Number(zhMonthDay[2]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const ref = new Date(baseMs);
      let year = ref.getFullYear();
      let candidate = new Date(year, month, day, 0, 0, 0, 0);
      if (candidate.getTime() < ref.getTime() - 24 * 3_600_000) {
        year += 1;
        candidate = new Date(year, month, day, 0, 0, 0, 0);
      }
      return { iso: candidate.toISOString(), dayOfMonth: day };
    }
  }

  // 5. English Month Day(, Year): Jan 11, 2027 / January 11
  const enMdy = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,\s*(\d{4}))?\b/i,
  );
  if (enMdy) {
    const month = MONTH_MAP[enMdy[1].toLowerCase()];
    const day = Number(enMdy[2]);
    const ref = new Date(baseMs);
    let year = enMdy[3] ? Number(enMdy[3]) : ref.getFullYear();
    if (month !== undefined && day >= 1 && day <= 31) {
      let candidate = new Date(year, month, day, 0, 0, 0, 0);
      if (!enMdy[3] && candidate.getTime() < ref.getTime() - 24 * 3_600_000) {
        year += 1;
        candidate = new Date(year, month, day, 0, 0, 0, 0);
      }
      return { iso: candidate.toISOString(), dayOfMonth: day };
    }
  }

  // 6. English Day Month Year: 11 Jan 2027
  const enDmy = text.match(
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+(\d{4}))?\b/i,
  );
  if (enDmy) {
    const day = Number(enDmy[1]);
    const month = MONTH_MAP[enDmy[2].toLowerCase()];
    const ref = new Date(baseMs);
    let year = enDmy[3] ? Number(enDmy[3]) : ref.getFullYear();
    if (month !== undefined && day >= 1 && day <= 31) {
      let candidate = new Date(year, month, day, 0, 0, 0, 0);
      if (!enDmy[3] && candidate.getTime() < ref.getTime() - 24 * 3_600_000) {
        year += 1;
        candidate = new Date(year, month, day, 0, 0, 0, 0);
      }
      return { iso: candidate.toISOString(), dayOfMonth: day };
    }
  }

  // 7. Numeric YYYY-MM-DD or YYYY/MM/DD
  const isoNum = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoNum) {
    const year = Number(isoNum[1]);
    const month = Number(isoNum[2]) - 1;
    const day = Number(isoNum[3]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const candidate = new Date(year, month, day, 0, 0, 0, 0);
      if (!Number.isNaN(candidate.getTime())) {
        return { iso: candidate.toISOString(), dayOfMonth: day };
      }
    }
  }

  // 8. Standalone clock time: 23:23 or 11:23 PM (assign today if upcoming, else tomorrow)
  const clockMatch = text.match(/\b(\d{1,2}):(\d{2})(?:\s*(AM|PM))?\b/i);
  if (clockMatch) {
    let hour = Number(clockMatch[1]);
    const minute = Number(clockMatch[2]);
    const ampm = clockMatch[3]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const ref = new Date(baseMs);
      let candidate = new Date(
        ref.getFullYear(),
        ref.getMonth(),
        ref.getDate(),
        hour,
        minute,
        0,
        0,
      );
      if (candidate.getTime() <= ref.getTime()) {
        candidate = new Date(candidate.getTime() + 24 * 3_600_000);
      }
      return { iso: candidate.toISOString(), dayOfMonth: candidate.getDate() };
    }
  }

  return { iso: null, dayOfMonth: null };
}
