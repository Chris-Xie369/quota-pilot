import { expect, it } from "vitest";
import { compareLocalProbes, recoveryStatus } from "../agy-compare";

// One --repeat run per independently signed-in Windows profile or machine.
function report(id: string, hour = 1) {
  const sample = (second: number) => ({
    environment: "local",
    checkedAt: new Date(Date.UTC(2026, 11, 13, hour, 0, second)).toISOString(),
    version: "1.5.30",
    accountFingerprint: id.repeat(16),
    pools: [{poolKey: "ag_gemini", percentage: 0, nextResetAt: null}],
  });
  return {first: [sample(0)], results: [sample(1)], changed: [], distinct: 1, complete: true};
}

it("requires at least two independent sources and preserves zero without exposing the reports", () => {
  expect(compareLocalProbes([]).ok).toBe(false);
  expect(compareLocalProbes([report("a")]).ok).toBe(false);
  const result = compareLocalProbes([report("a"), report("b"), report("c")]);
  expect(result).toMatchObject({ok: true, sources: 3, comparedLater: false});
  expect(JSON.stringify(result)).not.toMatch(/aaaa|bbbb|cccc|percentage|poolKey|checkedAt/);
});

it("does not trust a claimed success, duplicate identity or a mixed WSL report", () => {
  for (const bad of [
    report("a"), {...report("b"), complete: false}, {...report("b"), first: report("c").first},
    {...report("b"), results: []}, {...report("b"), results: [{accountFingerprint: null}]},
    {...report("b"), first: [{...report("b").first[0], pools: []}]},
    {...report("b"), results: [{...report("b").results[0], environment: "other"}]},
    {...report("b"), results: [{...report("b").results[0], pools: [{poolKey: "ag_gemini", percentage: 101}]}]},
    {...report("b"), first: report("b", 2).first},
    {...report("b"), first: report("b").results},
  ]) {
    expect(compareLocalProbes([report("a"), bad]).ok).toBe(false);
  }
});

it("requires separate observations for every source after a restart", () => {
  const before = [report("a"), report("b")];
  const after = [report("a", 2), report("b", 2)];
  const checked = compareLocalProbes(before, after);
  expect(recoveryStatus(compareLocalProbes(before), ["silent", "silent"])).toBe("pending");
  expect(recoveryStatus(checked, ["silent"])).toBe("pending");
  expect(recoveryStatus(checked, ["silent", "unknown"])).toBe("pending");
  expect(recoveryStatus(checked, ["manual", "silent"])).toBe("manual");
  expect(recoveryStatus(checked, ["silent", "silent"])).toBe("reported");
  expect(recoveryStatus(compareLocalProbes(before, after.reverse()), ["silent", "silent"])).toBe("invalid");
});

it("checks identity in the same slots across later samples without claiming a reboot", () => {
  const initial = [report("a"), report("b")];
  const later = [report("a", 2), report("b", 2)];
  expect(compareLocalProbes(initial, later)).toMatchObject({ok: true, comparedLater: true});
  expect(compareLocalProbes(initial, later.slice().reverse()).ok).toBe(false);
  expect(compareLocalProbes(initial, [report("c", 2), later[1]]).ok).toBe(false);
  expect(compareLocalProbes(initial, initial).ok).toBe(false);
  expect(compareLocalProbes(later, initial).ok).toBe(false);
  expect(compareLocalProbes(initial, [later[0]]).ok).toBe(false);
});

it("accepts the portable checker format without copying actual balances", () => {
  const sample = (id: string, hour = 1) => {
    const {first, results, ...other} = report(id, hour);
    const summarize = ({pools, ...data}: typeof first[number]) => ({
      ...data, validPoolCount: pools.length,
    });
    return { ...other, format: "qp-agy-local-1", first: first.map(summarize), results: results.map(summarize) };
  };
  const reduced = sample("b");
  expect(compareLocalProbes([report("a"), reduced], [sample("a", 2), sample("b", 2)]).ok).toBe(true);
  expect(compareLocalProbes([report("a"), {...reduced, format: "unknown"}]).ok).toBe(false);
  reduced.first[0].validPoolCount = 0;
  expect(compareLocalProbes([report("a"), reduced]).ok).toBe(false);
});
