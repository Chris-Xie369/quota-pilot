import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { agyIdentity, detectAgyCli } from "../src/lib/collector/agy-cli";
import {
  probeCommand, summarizeProbes, verifiedAgyBatch, type ProbeTarget,
} from "../src/lib/collector/agy-probe";

async function probe(target: ProbeTarget) {
  const query = async (check: Parameters<typeof probeCommand>[1]) => {
    const { file, args } = probeCommand(target, check);
    const { stdout } = await promisify(execFile)(file, args, {
      timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  };
  const version = await query("version");
  const before = await query("identity");
  agyIdentity(before);
  const usage = await query("usage");
  const after = await query("identity");
  const batch = verifiedAgyBatch(before, usage, after);
  const id = createHash("sha256").update("quotapilot-preflight:" + batch.accountKey).digest("hex").slice(0, 16);
  return {
    checkedAt: new Date().toISOString(), version, accountFingerprint: id,
    pools: batch.pools.map(({ poolKey, percentage, nextResetAt }) => ({ poolKey, percentage, nextResetAt })),
  };
}

async function main() {
  const { agyPath } = detectAgyCli();
  const names = process.argv.slice(2);
  const repeat = names[0] === "--repeat";
  if (repeat) names.shift();
  for (const wsl of names) probeCommand({ wsl }, "version");
  if (names.length && process.platform !== "win32") throw new Error("Windows only");
  const targets = ["local", ...names];
  const round = () => Promise.all(targets.map(async (name, i) => {
    try {
      if (!i && !agyPath) throw new Error("no CLI");
      const result = await probe(i ? { wsl: name } : { local: agyPath! });
      return { environment: name, ...result };
    } catch {
      // Do not echo CLI stderr, account names or raw reports.
      return { environment: name, accountFingerprint: null, error: "请检查环境、CLI、登录或用量" };
    }
  }));
  const first = repeat ? await round() : undefined;
  const results = await round();
  const summary = summarizeProbes(
    results.map(r => r.accountFingerprint),
    first?.map(r => r.accountFingerprint),
  );
  const changed = first && results.flatMap((r, i) => {
    const initial = first[i].accountFingerprint;
    return initial && r.accountFingerprint && initial !== r.accountFingerprint ? [r.environment] : [];
  });
  console.log(JSON.stringify({ first, results, changed, ...summary }, null, 2));
  if (!summary.complete) process.exitCode = 1;
}

main().catch(() => {
  console.error("请在 Windows 指定有效的 WSL 发行版名称。未写入面板。");
  process.exitCode = 1;
});
