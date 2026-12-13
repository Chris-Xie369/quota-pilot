import { parseAgyUsageOutput } from "./agy-cli";
import { syncQuotaBatchSchema } from "../validators";

export type ProbeTarget = { local: string } | { wsl: string };

export function probeCommand(target: ProbeTarget, check: "version" | "identity" | "usage") {
  const args = check === "version" ? ["--version"]
    : check === "identity" ? ["login", "--status"] : ["usage", "--json"];
  if ("local" in target) return { file: target.local, args };
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(target.wsl)) {
    throw new Error("WSL 发行版名称无效");
  }
  return {
    file: "wsl.exe",
    args: ["--distribution", target.wsl, "--cd", "~", "--exec", "agy", ...args],
  };
}

export function summarizeProbes(ids: Array<string | null>) {
  const distinct = new Set(ids.filter(Boolean)).size;
  return { distinct, complete: distinct > 0 && distinct === ids.length };
}

function identity(status: string) {
  const match = /^Signed in as ([^\s@]+@[^\s@]+\.[^\s@]+)(?:\s+\(.+\)\.?)?$/i.exec(status.trim());
  if (!match) throw new Error("未识别登录邮箱");
  return match[1]!.toLowerCase();
}

// This adapter is read-only. Source names, terminal paths and manual bindings
// never establish which account owns a report.
export function verifiedAgyBatch(before: string, usage: string, after: string, expected?: string) {
  const email = identity(before);
  if (identity(after) !== email || (expected !== undefined && expected.trim().toLowerCase() !== email)) {
    throw new Error("账号已切换或不符合预期");
  }
  const raw = JSON.parse(usage);
  if (raw?.status !== "SUCCESS" || raw.command?.name !== "usage") {
    throw new Error("用量查询失败");
  }
  const parsed = parseAgyUsageOutput(usage);
  if (!parsed.pools.length || (parsed.email && parsed.email !== email)) {
    throw new Error("额度为空或账号冲突");
  }
  return syncQuotaBatchSchema.parse({
    mode: "batch",
    source: "agy_cli",
    accountKey: email,
    account: {emailHint: email},
    syncStatus: "synced",
    pools: parsed.pools,
  });
}
