import { detectLocalChrome } from "@/lib/collector/chrome-path";
import { readCollectorConfig } from "@/lib/collector/config";
import { isCollectorBusy, startRefreshJob } from "@/lib/collector/engine";

const CHECK_TICK_MS = 5 * 60_000;

const globalForScheduler = globalThis as unknown as {
  __quotaPilotCollectorScheduler?: {
    started: boolean;
    lastAutoTickAt: number;
    timer: ReturnType<typeof setInterval>;
  };
};

export function ensureCollectorSchedulerStarted(): void {
  if (process.env.VERCEL === "1" || process.env.VITEST) return;
  if (globalForScheduler.__quotaPilotCollectorScheduler?.started) return;

  const availability = detectLocalChrome();
  if (!availability.available) return;

  const state = {
    started: true,
    lastAutoTickAt: Date.now(),
    timer: setInterval(() => {
      const config = readCollectorConfig();
      if (!config.autoRefreshEnabled) return;
      if (isCollectorBusy()) return;

      const elapsed = Date.now() - state.lastAutoTickAt;
      if (elapsed >= config.intervalMinutes * 60_000) {
        state.lastAutoTickAt = Date.now();
        startRefreshJob();
      }
    }, CHECK_TICK_MS),
  };

  if (typeof state.timer.unref === "function") {
    state.timer.unref();
  }

  globalForScheduler.__quotaPilotCollectorScheduler = state;
}
