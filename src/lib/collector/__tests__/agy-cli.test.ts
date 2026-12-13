import { describe, expect, it } from "vitest";
import {
  parseAgyCreditsOutput,
  parseAgyUsageOutput,
} from "@/lib/collector/agy-cli";

const SAMPLE_AGY_USAGE = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.6299145221710205,
              reset_time: "2026-12-15T13:25:30Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.9442178606987,
              reset_time: "2026-12-11T19:00:17Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
});

const SAMPLE_AGY_CREDITS = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "credits",
    data: {
      remaining_credits: 450,
      upgrade_uri: "https://antigravity.google/g1-upgrade",
    },
  },
});

describe("official agy CLI parsers", () => {
  it("maps 4 Antigravity quota buckets cleanly and clears 1970 epoch reset times", () => {
    const { pools, summaryParts } = parseAgyUsageOutput(SAMPLE_AGY_USAGE);
    expect(pools).toHaveLength(4);
    expect(summaryParts).toContain("Gemini 每周 63%");
    expect(summaryParts).toContain("Gemini 5h 94%");

    const weekly = pools.find((p) => p.poolKey === "ag_gemini_weekly");
    expect(weekly).toMatchObject({
      category: "antigravity",
      percentage: 63,
      windowHours: 168,
      windowLabel: "每周",
      nextResetAt: "2026-12-15T13:25:30.000Z",
    });

    const claude = pools.find((p) => p.poolKey === "ag_claude");
    expect(claude).toMatchObject({
      category: "antigravity",
      percentage: 100,
      nextResetAt: null,
    });
  });

  it("extracts remaining AI credits safely", () => {
    expect(parseAgyCreditsOutput(SAMPLE_AGY_CREDITS)).toEqual({
      remainingCredits: 450,
    });
    expect(parseAgyCreditsOutput("not-json")).toBeNull();
  });
});
it("skips missing Antigravity usage fractions and preserves explicit zero", () => {
  const { pools } = parseAgyUsageOutput(JSON.stringify({ command: { data: { groups: [{
    buckets: [{ id: "gemini-5h" }, { id: "gemini-weekly", remaining_fraction: 0 }],
  }] } } }));
  expect(pools.map(p => p.percentage)).toEqual([0]);
});

it("uses only reported Antigravity identity and rejects conflicting emails", () => {
  expect(parseAgyUsageOutput('{"command":{"data":{"email":"B@X.org"}}}')).toMatchObject({ email: "b@x.org" });
  expect(() => parseAgyUsageOutput('{"email":"a@x.org","command":{"data":{"email":"b@x.org"}}}')).toThrow();
});
