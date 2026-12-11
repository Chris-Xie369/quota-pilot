import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectLocalChrome,
  getAccountProfileDir,
} from "@/lib/collector/chrome-path";
import {
  clampCollectorConfig,
  DEFAULT_COLLECTOR_CONFIG,
  readCollectorConfig,
  writeCollectorConfig,
} from "@/lib/collector/config";

describe("local collector chrome detection and paths", () => {
  const prevVercel = process.env.VERCEL;

  afterEach(() => {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  });

  it("disables local chrome collector cleanly in Vercel environment", () => {
    process.env.VERCEL = "1";
    const res = detectLocalChrome();
    expect(res.available).toBe(false);
    expect(res.chromePath).toBeNull();
    expect(res.reason).toBeTruthy();
  });

  it("sanitizes profile directory names for account IDs", () => {
    const dir = getAccountProfileDir("abc-123/../xyz");
    expect(path.basename(dir)).toBe("abc-123____xyz");
  });
});

describe("collector config persistence and clamping", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qp-collector-cfg-"));
  const cfgPath = path.join(tmpDir, "collector-config.json");

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns defaults when config file does not exist", () => {
    const cfg = readCollectorConfig(cfgPath);
    expect(cfg).toEqual(DEFAULT_COLLECTOR_CONFIG);
  });

  it("clamps intervalMinutes to 30..1440 and writes atomically", () => {
    const low = clampCollectorConfig({ intervalMinutes: 5, autoRefreshEnabled: false });
    expect(low.intervalMinutes).toBe(30);
    expect(low.autoRefreshEnabled).toBe(false);

    const high = clampCollectorConfig({ intervalMinutes: 9999 });
    expect(high.intervalMinutes).toBe(1440);

    const saved = writeCollectorConfig(
      { autoRefreshEnabled: false, intervalMinutes: 120, includeCloudBilling: true },
      cfgPath,
    );
    expect(saved).toEqual({
      autoRefreshEnabled: false,
      intervalMinutes: 120,
      includeCloudBilling: true,
      agyBoundAccountId: null,
    });

    const reloaded = readCollectorConfig(cfgPath);
    expect(reloaded).toEqual(saved);
  });
});
