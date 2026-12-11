import fs from "node:fs";
import path from "node:path";
import { getCollectorConfigPath } from "@/lib/collector/chrome-path";

export interface CollectorConfig {
  autoRefreshEnabled: boolean;
  intervalMinutes: number;
  includeCloudBilling: boolean;
  agyBoundAccountId: string | null;
}

export const DEFAULT_COLLECTOR_CONFIG: CollectorConfig = {
  autoRefreshEnabled: true,
  intervalMinutes: 60,
  includeCloudBilling: false,
  agyBoundAccountId: null,
};

export function clampCollectorConfig(
  raw: Partial<CollectorConfig> | null | undefined,
): CollectorConfig {
  const interval = Number(raw?.intervalMinutes ?? DEFAULT_COLLECTOR_CONFIG.intervalMinutes);
  const clampedInterval = Number.isFinite(interval)
    ? Math.max(30, Math.min(1440, Math.round(interval)))
    : DEFAULT_COLLECTOR_CONFIG.intervalMinutes;

  return {
    autoRefreshEnabled:
      typeof raw?.autoRefreshEnabled === "boolean"
        ? raw.autoRefreshEnabled
        : DEFAULT_COLLECTOR_CONFIG.autoRefreshEnabled,
    intervalMinutes: clampedInterval,
    includeCloudBilling:
      typeof raw?.includeCloudBilling === "boolean"
        ? raw.includeCloudBilling
        : DEFAULT_COLLECTOR_CONFIG.includeCloudBilling,
    agyBoundAccountId:
      typeof raw?.agyBoundAccountId === "string" && raw.agyBoundAccountId.trim()
        ? raw.agyBoundAccountId.trim()
        : null,
  };
}

export function readCollectorConfig(configPath = getCollectorConfigPath()): CollectorConfig {
  try {
    if (!fs.existsSync(configPath)) {
      return { ...DEFAULT_COLLECTOR_CONFIG };
    }
    const text = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(text) as Partial<CollectorConfig>;
    return clampCollectorConfig(parsed);
  } catch {
    return { ...DEFAULT_COLLECTOR_CONFIG };
  }
}

export function writeCollectorConfig(
  patch: Partial<CollectorConfig>,
  configPath = getCollectorConfigPath(),
): CollectorConfig {
  const current = readCollectorConfig(configPath);
  const next = clampCollectorConfig({ ...current, ...patch });
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmpPath, configPath);
  return next;
}
