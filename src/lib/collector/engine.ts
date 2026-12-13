import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { applyDueResets } from "@/lib/quota/reset-engine";
import { prisma } from "@/lib/prisma";
import { applyBatchSyncToDatabase } from "@/lib/quota/sync-service";
import { syncQuotaBatchSchema } from "@/lib/validators";
import {
  detectLocalChrome,
  getAccountProfileDir,
  getProfilesRoot,
  hasAccountLocalProfile,
} from "@/lib/collector/chrome-path";
import { readCollectorConfig } from "@/lib/collector/config";
import {
  buildBatchSyncPayload,
  capturePageSnapshot,
  detectSourceFromUrl,
  parsePageSnapshot,
  type PageSnapshot,
  type ParsedSourceResult,
} from "@/lib/collector/snapshot";

export type CollectorJobKind = "connect" | "relogin" | "refresh_one" | "refresh_all";
export type CollectorPhase =
  | "idle"
  | "launching"
  | "waiting_login"
  | "collecting"
  | "saving"
  | "done"
  | "needs_login"
  | "error"
  | "cancelled";

export interface CollectorDiagnosticItem {
  source: string | null;
  url: string;
  detectedEmail: string | null;
  matched: boolean;
  blocked: boolean;
  summary: string;
  warnings: string[];
  bodyPreview: string;
  capturedAt: string;
}

export interface CollectorJobPublicState {
  busy: boolean;
  jobKind: CollectorJobKind | null;
  phase: CollectorPhase;
  message: string;
  targetAccountId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastResult: {
    ok: boolean;
    accountId?: string;
    email?: string;
    summary?: string;
    error?: string;
  } | null;
  lastDiagnostics: CollectorDiagnosticItem[];
}

interface InternalCollectorState extends CollectorJobPublicState {
  cancelled: boolean;
  activeBrowser: Browser | null;
  activeProcess: ChildProcess | null;
  activePid: number | null;
}

const globalForCollector = globalThis as unknown as {
  __quotaPilotCollectorState?: InternalCollectorState;
};

function getInternalState(): InternalCollectorState {
  if (!globalForCollector.__quotaPilotCollectorState) {
    globalForCollector.__quotaPilotCollectorState = {
      busy: false,
      jobKind: null,
      phase: "idle",
      message: "本机自动采集就绪",
      targetAccountId: null,
      startedAt: null,
      finishedAt: null,
      lastResult: null,
      lastDiagnostics: [],
      cancelled: false,
      activeBrowser: null,
      activeProcess: null,
      activePid: null,
    };
  }
  return globalForCollector.__quotaPilotCollectorState;
}

export function getCollectorPublicState(): CollectorJobPublicState {
  const s = getInternalState();
  return {
    busy: s.busy,
    jobKind: s.jobKind,
    phase: s.phase,
    message: s.message,
    targetAccountId: s.targetAccountId,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    lastResult: s.lastResult,
    lastDiagnostics: s.lastDiagnostics,
  };
}

export function isCollectorBusy(): boolean {
  return getInternalState().busy;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findFreeLocalPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error("无法分配本地调试端口"));
      });
    });
  });
}

async function waitForCdpReady(port: number, timeoutMs = 12_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      // Wait for Chrome CDP socket
    }
    await sleep(250);
  }
  throw new Error("启动本机 Chrome 调试通道超时");
}

export interface LaunchedChromeSession {
  browser: Browser;
  context: BrowserContext;
  closeSafely: () => Promise<void>;
}

function escapePsSingle(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function spawnVisibleWindowsChrome(
  chromePath: string,
  args: string[],
): Promise<number | null> {
  const argLiterals = args.map(escapePsSingle).join(", ");
  const script = `$p = Start-Process -FilePath ${escapePsSingle(chromePath)} -ArgumentList @(${argLiterals}) -WindowStyle Normal -PassThru; Write-Output $p.Id`;
  return await new Promise((resolve, reject) => {
    const ps = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let out = "";
    let err = "";
    ps.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    ps.stderr.on("data", (chunk) => {
      err += String(chunk);
    });
    ps.on("error", reject);
    ps.on("close", (code) => {
      const pidMatch = out.trim().match(/\d+/);
      if (code === 0 && pidMatch) {
        resolve(Number(pidMatch[0]));
      } else if (code === 0) {
        resolve(null);
      } else {
        reject(new Error(err.trim() || `PowerShell 启动 Chrome 失败 (code ${code})`));
      }
    });
  });
}

export async function launchChromeWithCdp(params: {
  chromePath: string;
  profileDir: string;
  headless: boolean;
  initialUrl?: string;
}): Promise<LaunchedChromeSession> {
  fs.mkdirSync(params.profileDir, { recursive: true });
  const port = await findFreeLocalPort();

  const args = [
    `--user-data-dir=${params.profileDir}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-default-apps",
  ];

  if (params.headless) {
    args.push("--headless=new", "--disable-gpu", "--window-size=1280,860");
  } else {
    args.push("--new-window", "--window-position=140,80", "--window-size=1100,820");
  }

  args.push(params.initialUrl || "about:blank");

  const state = getInternalState();
  let child: ChildProcess | null = null;
  let launchedPid: number | null = null;

  if (process.platform === "win32" && !params.headless) {
    launchedPid = await spawnVisibleWindowsChrome(params.chromePath, args);
    state.activePid = launchedPid;
  } else {
    child = spawn(params.chromePath, args, {
      detached: false,
      stdio: "ignore",
      windowsHide: params.headless,
    });
    state.activeProcess = child;
    state.activePid = child.pid ?? null;
  }

  const forceKillProcess = () => {
    if (child && child.exitCode === null && !child.killed) {
      try {
        child.kill();
      } catch {
        // Ignore
      }
    }
    if (launchedPid && isPidAlive(launchedPid)) {
      try {
        process.kill(launchedPid);
      } catch {
        // Ignore
      }
    }
  };

  try {
    await waitForCdpReady(port, 15_000);
    const { chromium } = await import("playwright-core");
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    state.activeBrowser = browser;
    const context = browser.contexts()[0] ?? (await browser.newContext());
    if (!params.headless) {
      const firstPage = context.pages()[0];
      if (firstPage) {
        await firstPage.bringToFront().catch(() => {});
      }
    }

    const closeSafely = async () => {
      try {
        await browser.close();
      } catch {
        // Ignore CDP close errors
      }
      await sleep(300);
      forceKillProcess();
      const waitDeadline = Date.now() + 2500;
      while (Date.now() < waitDeadline) {
        const childRunning = child ? child.exitCode === null : false;
        const pidRunning = launchedPid ? isPidAlive(launchedPid) : false;
        if (!childRunning && !pidRunning) break;
        await sleep(150);
      }
      if (state.activeBrowser === browser) state.activeBrowser = null;
      if (child && state.activeProcess === child) state.activeProcess = null;
      if (launchedPid && state.activePid === launchedPid) state.activePid = null;
    };

    return { browser, context, closeSafely };
  } catch (err) {
    forceKillProcess();
    if (child && state.activeProcess === child) state.activeProcess = null;
    if (launchedPid && state.activePid === launchedPid) state.activePid = null;
    throw err;
  }
}

async function moveProfileDirectory(fromDir: string, toDir: string): Promise<void> {
  if (fromDir === toDir) return;
  fs.mkdirSync(path.dirname(toDir), { recursive: true });

  const backup = toDir + ".bak-" + randomUUID();
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      if (fs.existsSync(toDir)) fs.renameSync(toDir, backup);
      fs.renameSync(fromDir, toDir);
    } catch {
      if (fs.existsSync(backup) && !fs.existsSync(toDir)) fs.renameSync(backup, toDir);
      await sleep(350);
      continue;
    }
    if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
    return;
  }
  throw new Error("账号已保存，但未保存登录状态。请关闭独立窗口后重试");
}

async function safeCapture(page: Page): Promise<PageSnapshot | null> {
  for (let i = 0; i < 3; i++) {
    try {
      return await capturePageSnapshot(page);
    } catch {
      await sleep(400);
    }
  }
  return null;
}

async function visitAndCapture(
  page: Page,
  url: string,
  settleMs = 2800,
): Promise<{ parsed: ParsedSourceResult; diagnostic: CollectorDiagnosticItem } | null> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 18_000 });
  } catch {
    // Allow partial render capture if slow network
  }
  await sleep(settleMs);
  const snap = await safeCapture(page);
  if (!snap) return null;

  const parsed = parsePageSnapshot(snap, new Date());
  return {
    parsed,
    diagnostic: {
      source: parsed.source,
      url: snap.url,
      detectedEmail: parsed.detectedEmail,
      matched: parsed.matched,
      blocked: parsed.blocked,
      summary: parsed.summary,
      warnings: parsed.warnings,
      bodyPreview: (snap.bodyText || "").slice(0, 300),
      capturedAt: snap.capturedAt || new Date().toISOString(),
    },
  };
}

async function waitForGoogleOneLogin(
  context: BrowserContext,
  timeoutMs = 180_000,
): Promise<{
  ok: boolean;
  cancelled?: boolean;
  page?: Page;
  googleOneCaptured?: { parsed: ParsedSourceResult; diagnostic: CollectorDiagnosticItem };
}> {
  const state = getInternalState();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (state.cancelled) {
      return { ok: false, cancelled: true };
    }

    const pages = context.pages();
    const page = pages[pages.length - 1] ?? pages[0];
    if (!page || page.isClosed()) {
      return { ok: false, cancelled: true };
    }

    const currentUrl = page.url();
    const source = detectSourceFromUrl(currentUrl);
    if (source === "google_one") {
      const snap = await safeCapture(page);
      if (snap) {
        const parsed = parsePageSnapshot(snap, new Date());
        if (!parsed.blocked && parsed.detectedEmail) {
          // Wait briefly for Google One subscription & price details to hydrate
          await sleep(2500);
          const settledSnap = (await safeCapture(page)) ?? snap;
          const settledParsed = parsePageSnapshot(settledSnap, new Date());
          if (settledParsed.blocked || settledParsed.detectedEmail !== parsed.detectedEmail) continue;
          return {
            ok: true,
            page,
            googleOneCaptured: {
              parsed: settledParsed,
              diagnostic: {
                source: settledParsed.source,
                url: settledSnap.url,
                detectedEmail: settledParsed.detectedEmail,
                matched: settledParsed.matched,
                blocked: settledParsed.blocked,
                summary: settledParsed.summary,
                warnings: settledParsed.warnings,
                bodyPreview: (settledSnap.bodyText || "").slice(0, 300),
                capturedAt: settledSnap.capturedAt || new Date().toISOString(),
              },
            },
          };
        }
      }
    }

    await sleep(1200);
  }

  return { ok: false };
}

async function collectAccountFromContext(params: {
  context: BrowserContext;
  waitForInteractiveLogin: boolean;
  includeCloudBilling: boolean;
}): Promise<{
  ok: boolean;
  needsLogin?: boolean;
  cancelled?: boolean;
  error?: string;
  detectedEmail: string | null;
  parsedResults: ParsedSourceResult[];
  diagnostics: CollectorDiagnosticItem[];
}> {
  const state = getInternalState();
  const parsedResults: ParsedSourceResult[] = [];
  const diagnostics: CollectorDiagnosticItem[] = [];

  let page: Page =
    params.context.pages()[0] ?? (await params.context.newPage());

  if (params.waitForInteractiveLogin) {
    state.phase = "waiting_login";
    state.message = "请在弹出的 Chrome 窗口中登录 Google（登录成功后将自动采集并关闭窗口）";
    const loginRes = await waitForGoogleOneLogin(params.context, 180_000);
    if (loginRes.cancelled) {
      return {
        ok: false,
        cancelled: true,
        error: "已取消登录",
        detectedEmail: null,
        parsedResults: [],
        diagnostics: [],
      };
    }
    if (!loginRes.ok || !loginRes.page) {
      return {
        ok: false,
        needsLogin: true,
        error: "等待 Google 登录超时（180 秒），请重试",
        detectedEmail: null,
        parsedResults: [],
        diagnostics: [],
      };
    }
    page = loginRes.page;
    if (loginRes.googleOneCaptured) {
      parsedResults.push(loginRes.googleOneCaptured.parsed);
      diagnostics.push(loginRes.googleOneCaptured.diagnostic);
    }
  }

  state.phase = "collecting";

  const targets: Array<{ key: string; label: string; url: string }> = [];
  if (!params.waitForInteractiveLogin) {
    targets.push({
      key: "google_one",
      label: "Google One 订阅",
      url: "https://one.google.com/settings?expand=upgrade",
    });
  }
  targets.push(
    {
      key: "gemini_web",
      label: "Gemini 实时用量",
      url: "https://gemini.google.com/usage",
    },
    {
      key: "google_flow",
      label: "Google Flow Credits",
      url: "https://flow.google.com/",
    },
  );
  if (params.includeCloudBilling) {
    targets.push({
      key: "cloud_billing",
      label: "Cloud Billing 赠金",
      url: "https://console.cloud.google.com/billing",
    });
  }

  for (const target of targets) {
    if (state.cancelled) {
      return {
        ok: false,
        cancelled: true,
        error: "采集已取消",
        detectedEmail: null,
        parsedResults,
        diagnostics,
      };
    }

    state.message = `正在读取 ${target.label}...`;
    const captured = await visitAndCapture(page, target.url, 3500);
    if (!captured) continue;

    diagnostics.push(captured.diagnostic);
    if (captured.parsed.blocked) {
      return {
        ok: false,
        needsLogin: true,
        error: captured.parsed.summary || "Google 登录态失效或触发人机验证",
        detectedEmail: captured.parsed.detectedEmail,
        parsedResults,
        diagnostics,
      };
    }
    parsedResults.push(captured.parsed);
  }

  const detectedEmail =
    parsedResults.find((r) => r.source === "google_one" && r.detectedEmail)?.detectedEmail ??
    parsedResults.find((r) => r.detectedEmail)?.detectedEmail ??
    null;

  return {
    ok: true,
    detectedEmail,
    parsedResults,
    diagnostics,
  };
}

function summarizeCollectedResults(parsedResults: ParsedSourceResult[]): string {
  const parts: string[] = [];
  for (const r of parsedResults) {
    if (r.matched && r.summary) {
      parts.push(r.summary);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : "已同步账号状态";
}

function hasExtractedRealFields(parsedBatch: {
  pools: unknown[];
  account?: {
    planTier?: unknown;
    monthlyCost?: unknown;
    billingDay?: unknown;
    renewalDate?: unknown;
    expiryDate?: unknown;
    billingProvider?: unknown;
  };
}): boolean {
  return (
    parsedBatch.pools.length > 0 ||
    Boolean(parsedBatch.account?.planTier) ||
    parsedBatch.account?.monthlyCost !== undefined ||
    Boolean(parsedBatch.account?.expiryDate || parsedBatch.account?.renewalDate || parsedBatch.account?.billingProvider) ||
    parsedBatch.account?.billingDay !== undefined
  );
}

export async function cancelCollectorJob(): Promise<CollectorJobPublicState> {
  const state = getInternalState();
  state.cancelled = true;
  if (state.activeBrowser) {
    await state.activeBrowser.close().catch(() => {});
  }
  if (state.activeProcess && state.activeProcess.exitCode === null) {
    try {
      state.activeProcess.kill();
    } catch {
      // Ignore
    }
  }
  if (state.activePid && isPidAlive(state.activePid)) {
    try {
      process.kill(state.activePid);
    } catch {
      // Ignore
    }
  }
  state.activePid = null;
  state.busy = false;
  state.phase = "cancelled";
  state.message = "已取消当前采集任务";
  state.finishedAt = new Date().toISOString();
  return getCollectorPublicState();
}

export function startInteractiveConnectJob(params?: {
  reloginAccountId?: string | null;
}): { accepted: boolean; reason?: string; state: CollectorJobPublicState } {
  const state = getInternalState();
  if (state.busy) {
    return {
      accepted: false,
      reason: "已有采集或登录任务正在进行中，请稍候或先取消",
      state: getCollectorPublicState(),
    };
  }

  const availability = detectLocalChrome();
  if (!availability.available || !availability.chromePath) {
    return {
      accepted: false,
      reason: availability.reason || "本机未找到 Chrome 浏览器",
      state: getCollectorPublicState(),
    };
  }

  const reloginId = params?.reloginAccountId || null;
  const chromePath = availability.chromePath;
  const config = readCollectorConfig();

  state.busy = true;
  state.cancelled = false;
  state.jobKind = reloginId ? "relogin" : "connect";
  state.phase = "launching";
  state.targetAccountId = reloginId;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.lastResult = null;
  state.message = "正在启动本机隔离 Chrome 窗口...";

  void (async () => {
    const tempProfileDir = path.join(getProfilesRoot(), `pending-${randomUUID()}`);

    let session: LaunchedChromeSession | null = null;
    try {
      let existingAccount = null;
      if (reloginId) {
        await applyDueResets(prisma);
        existingAccount = await prisma.account.findUnique({
          where: { id: reloginId },
        });
        if (!existingAccount) throw new Error("账号不存在");
      }

      session = await launchChromeWithCdp({
        chromePath,
        profileDir: tempProfileDir,
        headless: false,
        initialUrl: "https://one.google.com/settings?expand=upgrade",
      });

      const collected = await collectAccountFromContext({
        context: session.context,
        waitForInteractiveLogin: true,
        includeCloudBilling: config.includeCloudBilling,
      });

      state.lastDiagnostics = collected.diagnostics;

      await session.closeSafely();
      session = null;

      if (collected.cancelled) {
        if (!reloginId && fs.existsSync(tempProfileDir)) {
          fs.rmSync(tempProfileDir, { recursive: true, force: true });
        }
        state.phase = "cancelled";
        state.message = "已取消登录";
        return;
      }

      if (!collected.ok && !collected.parsedResults.some(p => !p.blocked && p.detectedEmail)) {
        if (reloginId) {
          await prisma.account
            .update({
              where: { id: reloginId },
              data: {
                syncStatus: "needs_login",
                lastSyncError: collected.error || "登录未完成",
              },
            })
            .catch(() => {});
        } else if (fs.existsSync(tempProfileDir)) {
          fs.rmSync(tempProfileDir, { recursive: true, force: true });
        }
        state.phase = collected.needsLogin ? "needs_login" : "error";
        state.message = collected.error || "登录采集失败";
        state.lastResult = { ok: false, error: state.message };
        return;
      }

      state.phase = "saving";
      state.message = "正在保存真实额度到云端...";

      const accountKey = collected.parsedResults.find(p => !p.blocked && p.detectedEmail)?.detectedEmail;
      if (!accountKey) throw new Error("未识别到登录邮箱，请核对后重试");
      const expected = existingAccount?.accountKey?.includes("@") ? existingAccount.accountKey : existingAccount?.emailHint;
      if (expected?.includes("@") && expected.trim().toLowerCase() !== accountKey.toLowerCase()) {
        throw new Error("登录邮箱与目标不同，原账号已保留");
      }

      const rawPayload = buildBatchSyncPayload({
        accountKey,
        chromeProfile: existingAccount?.chromeProfile || "本机独立会话",
        parsedResults: collected.parsedResults,
        source: "local_collector",
        syncStatus: "synced",
        syncError: null,
      });

      const parsedBatch = syncQuotaBatchSchema.parse(rawPayload);
      const partial = !collected.ok || !hasExtractedRealFields(parsedBatch);
      if (partial) {
        parsedBatch.syncStatus = collected.needsLogin ? "needs_login" : "stale";
        parsedBatch.syncError = "已保存账号，尚未读到完整权益，请稍后刷新";
      }

      const saved = await applyBatchSyncToDatabase(parsedBatch, {
        accountIdHint: reloginId,
      });

      await moveProfileDirectory(tempProfileDir, getAccountProfileDir(saved.account.id));
      if (partial) {
        state.phase = collected.needsLogin ? "needs_login" : "error";
        state.message = parsedBatch.syncError!;
        state.lastResult = { ok: false, accountId: saved.account.id, error: state.message };
        return;
      }

      const summary = summarizeCollectedResults(collected.parsedResults);
      state.phase = "done";
      state.message = `${saved.account.name} 已绑定并同步：${summary}`;
      state.lastResult = {
        ok: true,
        accountId: saved.account.id,
        email: collected.detectedEmail || accountKey,
        summary,
      };
    } catch (err) {
      if (session) await session.closeSafely();
      state.phase = "error";
      state.message = err instanceof Error ? err.message : "启动登录窗口失败";
      state.lastResult = { ok: false, error: state.message };
    } finally {
      if (fs.existsSync(tempProfileDir)) {
        await fs.promises.rm(tempProfileDir, { recursive: true, force: true }).catch(() => {});
      }
      state.busy = false;
      state.finishedAt = new Date().toISOString();
    }
  })();

  return { accepted: true, state: getCollectorPublicState() };
}

async function refreshAccountInternal(
  accountId: string,
  chromePath: string,
): Promise<{
  ok: boolean;
  needsLogin?: boolean;
  summary?: string;
  error?: string;
  diagnostics: CollectorDiagnosticItem[];
}> {
  const state = getInternalState();
  await applyDueResets(prisma);
  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account) {
    return { ok: false, error: "未找到目标账号", diagnostics: [] };
  }

  if (!hasAccountLocalProfile(accountId)) {
    const msg = "尚未在本机登录绑定，请点击「登录同步」";
    await prisma.account.update({
      where: { id: accountId },
      data: { syncStatus: "needs_login", lastSyncError: msg },
    });
    return { ok: false, needsLogin: true, error: msg, diagnostics: [] };
  }

  const config = readCollectorConfig();
  const profileDir = getAccountProfileDir(accountId);
  let session: LaunchedChromeSession | null = null;

  try {
    session = await launchChromeWithCdp({
      chromePath,
      profileDir,
      headless: true,
    });

    const collected = await collectAccountFromContext({
      context: session.context,
      waitForInteractiveLogin: false,
      includeCloudBilling: config.includeCloudBilling,
    });

    await session.closeSafely();
    session = null;

    if (collected.cancelled) {
      return { ok: false, error: "已取消", diagnostics: collected.diagnostics };
    }

    if (!collected.ok) {
      const msg = collected.error || "Google 登录态已过期，请点击「重新登录」";
      await prisma.account.update({
        where: { id: accountId },
        data: {
          syncStatus: collected.needsLogin ? "needs_login" : "error",
          lastSyncError: msg,
        },
      });
      return {
        ok: false,
        needsLogin: collected.needsLogin,
        error: msg,
        diagnostics: collected.diagnostics,
      };
    }

    const expected = account.accountKey?.includes("@") ? account.accountKey : account.emailHint;
    if (expected?.includes("@") && collected.detectedEmail && expected.trim().toLowerCase() !== collected.detectedEmail.toLowerCase()) {
      throw new Error("登录邮箱与目标不同，已保留原数据");
    }
    const accountKey =
      collected.detectedEmail ||
      account.accountKey ||
      account.emailHint ||
      `account:${account.id}`;

    const rawPayload = buildBatchSyncPayload({
      accountKey,
      chromeProfile: account.chromeProfile,
      parsedResults: collected.parsedResults,
      source: "local_collector",
      syncStatus: "synced",
      syncError: null,
    });

    const parsedBatch = syncQuotaBatchSchema.parse(rawPayload);

    if (!hasExtractedRealFields(parsedBatch)) {
      const msg = "未从页面提取到真实额度数据，请点右上角「⋯ → 采集设置与诊断」查看原因";
      await prisma.account.update({
        where: { id: accountId },
        data: { syncStatus: "error", lastSyncError: msg },
      });
      return {
        ok: false,
        error: msg,
        diagnostics: collected.diagnostics,
      };
    }

    await applyBatchSyncToDatabase(parsedBatch, { accountIdHint: account.id });

    return {
      ok: true,
      summary: summarizeCollectedResults(collected.parsedResults),
      diagnostics: collected.diagnostics,
    };
  } catch (err) {
    if (session) await session.closeSafely();
    const msg = err instanceof Error ? err.message : "后台静默刷新失败";
    if (!state.cancelled) {
      await prisma.account
        .update({
          where: { id: accountId },
          data: { syncStatus: "error", lastSyncError: msg },
        })
        .catch(() => {});
    }
    return { ok: false, error: msg, diagnostics: [] };
  }
}

export function startRefreshJob(params?: {
  accountId?: string | null;
}): { accepted: boolean; reason?: string; state: CollectorJobPublicState } {
  const state = getInternalState();
  if (state.busy) {
    return {
      accepted: false,
      reason: "已有采集任务正在执行中，请稍候",
      state: getCollectorPublicState(),
    };
  }

  const availability = detectLocalChrome();
  if (!availability.available || !availability.chromePath) {
    return {
      accepted: false,
      reason: availability.reason || "本机未找到 Chrome 浏览器",
      state: getCollectorPublicState(),
    };
  }

  const chromePath = availability.chromePath;
  const targetAccountId = params?.accountId || null;

  state.busy = true;
  state.cancelled = false;
  state.jobKind = targetAccountId ? "refresh_one" : "refresh_all";
  state.phase = "collecting";
  state.targetAccountId = targetAccountId;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.lastResult = null;
  state.message = targetAccountId
    ? "正在静默刷新该账号真实额度..."
    : "正在静默刷新所有已登录账号...";

  void (async () => {
    try {
      if (targetAccountId) {
        const res = await refreshAccountInternal(targetAccountId, chromePath);
        state.lastDiagnostics = res.diagnostics;
        if (state.cancelled) {
          state.phase = "cancelled";
          state.message = "已取消刷新";
        } else if (res.ok) {
          state.phase = "done";
          state.message = `刷新成功：${res.summary}`;
          state.lastResult = { ok: true, accountId: targetAccountId, summary: res.summary };
        } else {
          state.phase = res.needsLogin ? "needs_login" : "error";
          state.message = res.error || "刷新失败";
          state.lastResult = { ok: false, accountId: targetAccountId, error: state.message };
        }
        return;
      }

      await applyDueResets(prisma);
      const accounts = await prisma.account.findMany({
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      const boundAccounts = accounts.filter((acc) => hasAccountLocalProfile(acc.id));

      if (boundAccounts.length === 0) {
        state.phase = "needs_login";
        state.message = "尚无已在本机登录绑定的 Google 账号，请先点击「+ 添加 Google 账号」";
        state.lastResult = { ok: false, error: state.message };
        return;
      }

      let okCount = 0;
      let failCount = 0;
      const allDiagnostics: CollectorDiagnosticItem[] = [];
      const accountSummaries: string[] = [];

      for (const acc of boundAccounts) {
        if (state.cancelled) break;
        state.targetAccountId = acc.id;
        state.message = `正在静默同步「${acc.name}」...`;
        const res = await refreshAccountInternal(acc.id, chromePath);
        allDiagnostics.push(...res.diagnostics);
        if (res.ok) {
          okCount += 1;
          if (res.summary) {
            accountSummaries.push(`${acc.name}: ${res.summary}`);
          }
        } else {
          failCount += 1;
        }
      }

      state.lastDiagnostics = allDiagnostics.slice(-12);
      state.targetAccountId = null;

      if (state.cancelled) {
        state.phase = "cancelled";
        state.message = "已取消全量刷新";
      } else if (failCount > 0 && okCount === 0) {
        state.phase = "needs_login";
        state.message = `共 ${failCount} 个账号需要重新登录或刷新失败`;
        state.lastResult = { ok: false, error: state.message };
      } else {
        state.phase = "done";
        const detailText =
          accountSummaries.length > 0 ? accountSummaries.join(" | ") : "";
        state.message =
          failCount > 0
            ? `已刷新 ${okCount} 个账号（${detailText}），另有 ${failCount} 个账号需重新登录`
            : detailText
              ? `已刷新真实数据：${detailText}`
              : `已成功静默刷新全部 ${okCount} 个账号`;
        state.lastResult = { ok: true, summary: state.message };
      }
    } catch (err) {
      state.phase = "error";
      state.message = err instanceof Error ? err.message : "全量刷新失败";
      state.lastResult = { ok: false, error: state.message };
    } finally {
      state.busy = false;
      state.finishedAt = new Date().toISOString();
    }
  })();

  return { accepted: true, state: getCollectorPublicState() };
}
