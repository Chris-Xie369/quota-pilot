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
  status?: string;
  command?: {
    name?: string;
    data?: {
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

export function parseAgyUsageOutput(rawJson: string): {
  email?: string;
  pools: SyncBatchPoolInput[];
  summaryParts: string[];
} {
  const parsed = JSON.parse(rawJson) as AgyUsageJson;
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

export function parseAgyCreditsOutput(
  rawJson: string,
): { remainingCredits: number } | null {
  try {
    const parsed = JSON.parse(rawJson) as AgyCreditsJson;
    const credits = parsed.command?.data?.remaining_credits;
    if (typeof credits === "number" && Number.isFinite(credits) && credits >= 0) {
      return { remainingCredits: credits };
    }
    return null;
  } catch {
    return null;
  }
}

export async function collectLocalAgyQuotas(agyPath: string): Promise<{
  ok: boolean;
  pools: SyncBatchPoolInput[];
  summary: string;
  email?: string;
  error?: string;
}> {
  try {
    const { stdout: usageOut } = await execFileAsync(
      agyPath,
      ["usage", "--json"],
      {
        timeout: 15_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
    );

    const { pools, summaryParts, email } = parseAgyUsageOutput(usageOut);
    if (pools.length === 0) {
      return {
        ok: false,
        pools: [],
        summary: "",
        error: "agy usage --json 未返回有效的 Antigravity 配额分组（请先确认本机 Antigravity 已登录）",
      };
    }

    try {
      const { stdout: creditsOut } = await execFileAsync(
        agyPath,
        ["-p", "/credits", "--output-format", "json"],
        {
          timeout: 15_000,
          windowsHide: true,
          maxBuffer: 1024 * 1024,
        },
      );
      const credits = parseAgyCreditsOutput(creditsOut);
      if (credits && credits.remainingCredits >= 0) {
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
    } catch {
      // AI credits lookup is optional; ignore non-fatal errors
    }

    return {
      ok: true,
      email,
      pools,
      summary: summaryParts.join(" · "),
    };
  } catch (err) {
    return {
      ok: false,
      pools: [],
      summary: "",
      error:
        err instanceof Error
          ? `调用 agy usage 失败：${err.message}`
          : "调用 agy CLI 失败",
    };
  }
}
