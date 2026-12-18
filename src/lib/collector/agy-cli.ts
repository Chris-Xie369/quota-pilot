import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { z } from "zod";
import type { syncBatchPoolSchema } from "@/lib/validators";

const execFileAsync = promisify(execFile);

export type SyncBatchPoolInput = z.infer<typeof syncBatchPoolSchema>;

export interface AgyCliAvailability {
  available: boolean;
  agyPath: string | null;
  reason?: string;
}

function getEnv(name: string): string {
  return process.env[name]?.trim() || "";
}

function joinSegments(...segments: string[]): string {
  return path.join(...segments);
}

export function detectAgyCli(): AgyCliAvailability {
  if (getEnv("VERCEL") === "1") {
    return {
      available: false,
      agyPath: null,
      reason: "云端环境无法调用本机 Antigravity CLI",
    };
  }

  const candidates: string[] = [];
  const custom = getEnv("AGY_EXECUTABLE_PATH");
  if (custom) candidates.push(custom);

  if (process.platform === "win32") {
    const localApp =
      getEnv("LOCALAPPDATA") || joinSegments(os.homedir(), "AppData", "Local");
    candidates.push(joinSegments(localApp, "agy", "bin", "agy.exe"));
  } else {
    candidates.push(
      joinSegments(os.homedir(), ".local", "bin", "agy"),
      "/usr/local/bin/agy",
      "/usr/bin/agy",
    );
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) {
        return { available: true, agyPath: candidate };
      }
    } catch {
      // Ignore permission errors
    }
  }

  return {
    available: false,
    agyPath: null,
    reason: "未在本机检测到 Antigravity CLI (agy)",
  };
}

interface AgyUsageJson {
  email?: string;
  status?: string;
  command?: {
    name?: string;
    data?: {
      email?: string;
      groups?: Array<{
        name?: string;
        buckets?: Array<{
          id?: string;
          name?: string;
          window?: string;
          remaining_fraction?: number;
          reset_time?: string;
        }>;
      }>;
    };
  };
}

interface AgyCreditsJson {
  email?: string;
  status?: string;
  command?: {
    name?: string;
    data?: {
      email?: string;
      remaining_credits?: number;
    };
  };
}

function normalizeResetIso(raw: string | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  // agy returns 1970-01-01T00:00:00Z when bucket is at 100% / idle
  if (date.getUTCFullYear() <= 1971) return null;
  return date.toISOString();
}

function mapBucketIdToPoolMeta(bucketId: string | undefined): {
  poolKey: string;
  name: string;
  cooldownHours: number;
  windowHours: number;
  windowLabel: string;
} | null {
  switch (bucketId) {
    case "gemini-5h":
      return {
        poolKey: "ag_gemini",
        name: "Antigravity · Gemini 5h",
        cooldownHours: 5,
        windowHours: 5,
        windowLabel: "5h",
      };
    case "gemini-weekly":
      return {
        poolKey: "ag_gemini_weekly",
        name: "Antigravity · Gemini 每周",
        cooldownHours: 168,
        windowHours: 168,
        windowLabel: "每周",
      };
    case "3p-5h":
      return {
        poolKey: "ag_claude",
        name: "Antigravity · Claude/第三方 5h",
        cooldownHours: 5,
        windowHours: 5,
        windowLabel: "5h",
      };
    case "3p-weekly":
      return {
        poolKey: "ag_claude_weekly",
        name: "Antigravity · Claude 每周",
        cooldownHours: 168,
        windowHours: 168,
        windowLabel: "每周",
      };
    default:
      return null;
  }
}

export function parseAgyUsageOutput(rawJson: string) {
  return parseUsage(JSON.parse(rawJson));
}

function parseUsage(parsed: AgyUsageJson): {
  email?: string;
  pools: SyncBatchPoolInput[];
  summaryParts: string[];
} {
  const emails = [parsed.email, parsed.command?.data?.email]
    .map(value => value?.trim().toLowerCase()).filter((v): v is string => !!v);
  if (new Set(emails).size > 1 || emails.some(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) {
    throw new Error("Antigravity 上报邮箱无效或不一致");
  }
  const groups = parsed.command?.data?.groups ?? [];
  const pools: SyncBatchPoolInput[] = [];
  const summaryParts: string[] = [];

  for (const group of groups) {
    for (const bucket of group.buckets ?? []) {
      const meta = mapBucketIdToPoolMeta(bucket.id);
      if (!meta) continue;
      const fraction = bucket.remaining_fraction;
      if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;
      const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
      const nextResetAt = normalizeResetIso(bucket.reset_time);

      pools.push({
        poolKey: meta.poolKey,
        category: "antigravity",
        layer: "core",
        name: meta.name,
        mode: "status",
        percentage: pct,
        resetType: "rolling_cooldown",
        cooldownHours: meta.cooldownHours,
        windowHours: meta.windowHours,
        windowLabel: meta.windowLabel,
        nextResetAt,
      });

      const shortName = meta.name.replace("Antigravity · ", "");
      summaryParts.push(`${shortName} ${pct}%`);
    }
  }

  return { pools, summaryParts, email: emails[0] };
}

export function agyIdentity(status: string) {
  const match = /^Signed in as ([^\s@]+@[^\s@]+\.[^\s@]+)(?:\s+\(.+\)\.?)?$/i.exec(status.trim());
  if (!match) throw new Error("未识别登录邮箱");
  return match[1]!.toLowerCase();
}

export function verifiedAgyUsage(before: string, usage: string, after: string, expected?: string) {
  const email = agyIdentity(before);
  if (agyIdentity(after) !== email || (expected !== undefined && expected.trim().toLowerCase() !== email)) {
    throw new Error("账号已切换或不符合预期");
  }
  const raw = JSON.parse(usage) as AgyUsageJson;
  if (raw?.status !== "SUCCESS" || raw.command?.name !== "usage") {
    throw new Error("用量查询失败");
  }
  const parsed = parseUsage(raw);
  if (!parsed.pools.length || (parsed.email && parsed.email !== email)) {
    throw new Error("额度为空或账号冲突");
  }
  return { ...parsed, email };
}

export function parseAgyCreditsOutput(rawJson: string, expected?: string) {
  let parsed: AgyCreditsJson;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (parsed?.status !== "SUCCESS" || parsed.command?.name !== "credits") return null;
  for (const owner of [parsed.email, parsed.command.data?.email]) {
    if (expected && owner != null && owner.trim().toLowerCase() !== expected) {
      throw new Error("积分与查询账号不符");
    }
  }
  const credits = parsed.command.data?.remaining_credits;
  return typeof credits === "number" && Number.isFinite(credits) && credits >= 0
    ? { remainingCredits: credits } : null;
}

export async function collectLocalAgyQuotas(agyPath: string) {
  const query = async (args: string[]) => {
    const { stdout } = await execFileAsync(agyPath, args, {
      timeout: 15_000, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    return stdout;
  };
  try {
    const before = await query(["login", "--status"]);
    agyIdentity(before);
    const usage = await query(["usage", "--json"]);
    // A missing optional credit balance is safe. A conflicting identity is not.
    const creditsOut = await query(["-p", "/credits", "--output-format", "json"]).catch(() => null);
    const after = await query(["login", "--status"]);
    const { pools, summaryParts, email } = verifiedAgyUsage(before, usage, after);
    const credits = creditsOut && parseAgyCreditsOutput(creditsOut, email);
    if (credits) {
      pools.push({
        poolKey: "ag_ai_credits",
        category: "credits",
        layer: "optional",
        name: "Antigravity AI Credits",
        mode: "numeric",
        remainingValue: credits.remainingCredits,
        unit: "Credits",
        quickStep: 50,
        quickStepSecondary: 100,
        resetType: "manual",
      });
      summaryParts.push(`AI Credits ${credits.remainingCredits}`);
    }

    return {
      ok: true as const,
      email,
      pools,
      summary: summaryParts.join(" · "),
    };
  } catch {
    return {
      ok: false as const,
      pools: [],
      summary: "",
      error: "无法核对本机 Antigravity 账号和额度，已保留上次记录。请检查 CLI 登录状态后重试。",
    };
  }
}
