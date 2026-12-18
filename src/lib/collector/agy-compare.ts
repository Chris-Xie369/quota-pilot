import { z } from "zod";

// Offline evidence only. Never use a file or a fingerprint to authorize a card.
const identity = z.object({
  environment: z.literal("local"),
  checkedAt: z.string().datetime(),
  accountFingerprint: z.string().regex(/^[0-9a-f]{16}$/),
});
const portable = identity.extend({ validPoolCount: z.number().int().positive() });
const localSample = identity.extend({
  pools: z.array(z.object({
    poolKey: z.enum(["ag_gemini", "ag_gemini_weekly", "ag_claude", "ag_claude_weekly"]),
    percentage: z.number().min(0).max(100),
  })).min(1),
});

const repeated = z.object({
  format: z.undefined(),
  first: z.tuple([localSample]),
  results: z.tuple([localSample]),
  complete: z.literal(true),
  changed: z.tuple([]),
  distinct: z.literal(1),
}).or(z.object({
  format: z.literal("qp-agy-local-1"),
  first: z.tuple([portable]),
  results: z.tuple([portable]),
  complete: z.literal(true),
  changed: z.tuple([]),
  distinct: z.literal(1),
}));

export function compareLocalProbes(before: unknown[], after?: unknown[]) {
  const issues: string[] = [];
  const result = { sources: before.length, comparedLater: after !== undefined, issues };
  if (before.length < 2) issues.push("至少需要两个独立来源");
  if (after && after.length !== before.length) issues.push("两次的来源数量不同");

  function inspect(reports: unknown[], phase: string) {
    const seen = new Map<string, number>();
    return reports.map((raw, i) => {
      const label = phase + "来源 " + (i + 1);
      const parsed = repeated.safeParse(raw);
      if (!parsed.success) {
        issues.push(label + " 缺少有效的本机双轮记录");
        return;
      }
      const { first: [start], results: [end] } = parsed.data;
      if (start.accountFingerprint !== end.accountFingerprint) issues.push(label + " 查询期间账号变化");
      const t1 = Date.parse(start.checkedAt);
      const t2 = Date.parse(end.checkedAt);
      if (!Number.isFinite(t1) || !Number.isFinite(t2) || t1 >= t2) {
        issues.push(label + " 两轮时间重复或顺序异常，请重新检查");
      }
      const other = seen.get(start.accountFingerprint);
      if (other !== undefined) issues.push(label + " 与来源 " + (other + 1) + " 重复");
      seen.set(start.accountFingerprint, i);
      return { start, end };
    });
  }

  const original = inspect(before, "首次");
  if (after) {
    inspect(after, "复查").forEach((next, i) => {
      const prior = original[i];
      if (!prior || !next) return;
      if (prior.end.accountFingerprint !== next.start.accountFingerprint) {
        issues.push(`来源 ${i + 1} 与首次账号不符`);
      }
      if (Date.parse(next.start.checkedAt) <= Date.parse(prior.end.checkedAt)) {
        issues.push(`来源 ${i + 1} 缺少更新的复查记录`);
      }
    });
  }
  return { ...result, ok: issues.length === 0 };
}

// A later timestamp alone says nothing about a restart or a login prompt.
export function recoveryStatus(check: ReturnType<typeof compareLocalProbes>, observations: string[]) {
  if (!check.ok) return "invalid";
  if (!check.comparedLater) return "pending";
  if (observations.includes("manual")) return "manual";
  if (observations.length !== check.sources || !observations.every(value => value === "silent")) {
    return "pending";
  }
  return "reported";
}
