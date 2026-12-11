import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface LocalChromeAvailability {
  available: boolean;
  chromePath: string | null;
  reason?: string;
}

function getEnv(name: string): string {
  return process.env[name]?.trim() || "";
}

function joinSegments(...segments: string[]): string {
  return path.join(...segments);
}

export function getCollectorDataRoot(): string {
  if (process.platform === "win32") {
    const localAppData =
      getEnv("LOCALAPPDATA") || joinSegments(os.homedir(), "AppData", "Local");
    return joinSegments(localAppData, "QuotaPilot");
  }
  return joinSegments(os.homedir(), ".quotapilot");
}

export function getProfilesRoot(): string {
  return joinSegments(getCollectorDataRoot(), "profiles");
}

export function getCollectorConfigPath(): string {
  return joinSegments(getCollectorDataRoot(), "collector-config.json");
}

export function getAccountProfileDir(accountId: string): string {
  const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return joinSegments(getProfilesRoot(), safeId);
}

export function hasAccountLocalProfile(accountId: string): boolean {
  if (getEnv("VERCEL") === "1") return false;
  try {
    return fs.existsSync(getAccountProfileDir(accountId));
  } catch {
    return false;
  }
}

export function detectLocalChrome(): LocalChromeAvailability {
  if (getEnv("VERCEL") === "1") {
    return {
      available: false,
      chromePath: null,
      reason: "当前运行在云端 Vercel 环境，自动采集仅在本机桌面版生效",
    };
  }

  const candidates: string[] = [];
  const customExe = getEnv("CHROME_EXECUTABLE_PATH");
  if (customExe) {
    candidates.push(customExe);
  }

  if (process.platform === "win32") {
    const pf = getEnv("ProgramFiles") || joinSegments("C:", "Program Files");
    const pf86 =
      getEnv("ProgramFiles(x86)") || joinSegments("C:", "Program Files (x86)");
    const localApp = getEnv("LOCALAPPDATA");
    candidates.push(
      joinSegments(pf, "Google", "Chrome", "Application", "chrome.exe"),
      joinSegments(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      localApp
        ? joinSegments(localApp, "Google", "Chrome", "Application", "chrome.exe")
        : "",
      joinSegments(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      joinSegments(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    );
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) {
        return { available: true, chromePath: candidate };
      }
    } catch {
      // Ignore permission errors
    }
  }

  return {
    available: false,
    chromePath: null,
    reason: "未在本机检测到 Google Chrome 或 Edge 浏览器",
  };
}
