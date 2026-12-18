import { verifiedAgyUsage } from "./agy-cli";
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

// Each round uses the same target order, regardless of command completion order.
export function summarizeProbes(ids: Array<string | null>, previous?: Array<string | null>) {
  const distinct = new Set(ids.filter(Boolean)).size;
  const stable = !previous || (previous.length === ids.length && ids.every((id, i) => id === previous[i]));
  return { distinct, complete: distinct > 0 && distinct === ids.length && stable };
}

// This adapter is read-only. Source names, terminal paths and manual bindings
// never establish which account owns a report.
export function verifiedAgyBatch(before: string, usage: string, after: string, expected?: string) {
  const { email, pools } = verifiedAgyUsage(before, usage, after, expected);
  return syncQuotaBatchSchema.parse({
    mode: "batch",
    source: "agy_cli",
    accountKey: email,
    account: {emailHint: email},
    syncStatus: "synced",
    pools,
  });
}
