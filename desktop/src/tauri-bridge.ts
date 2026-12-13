import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AccountRenamePatch,
  ManualPoolInput,
  DesktopBridgeStatus,
  DesktopConfigPatch,
  HudThemeMode,
  PoolCalibrationPatch,
} from "@/components/hud/types";
import type { AccountDto, AlertItem, AppSettingDto } from "@/types/quota";

export interface DesktopConfig {
  theme: HudThemeMode;
  hotkey: string;
  autostartEnabled: boolean;
  autoRefreshEnabled: boolean;
  intervalMinutes: number;
  maxConcurrency: number;
  includeCloudBilling: boolean;
  trayShowRemaining: boolean;
  agyBoundAccountId: string | null;
  cloudSyncUrl: string;
  cloudSyncApiKey: string;
  cloudSyncApiKeySet?: boolean;
}

export interface HudBridgeSnapshot {
  accounts: AccountDto[];
  settings: AppSettingDto;
  config: DesktopConfig;
  bridgeStatus: DesktopBridgeStatus;
  serverTime: string;
}

export interface DesktopNotifyPayload {
  kind: "info" | "error" | "open-add";
  text: string;
}

export interface CollectorRuntimeState {
  collectorBusy: boolean;
  collectorAvailable: boolean;
  refreshingAccountId: string | null;
  refreshProgressLabel: string | null;
  lastError: string | null;
}

export interface AgyBridgeStatus {
  agyHooksInstalled: boolean;
  agyActiveEmail: string | null;
  agyBoundAccountId: string | null;
  hasPendingAgySnapshot: boolean;
  pendingAgySummary: string | null;
  agyConflictWarning: string | null;
}

export interface DismissAlertInput {
  kind: AlertItem["kind"];
  accountId: string;
  poolId?: string;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>)
  );
}

function normalizeTauriError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === "string") {
    const trimmed = err.trim();
    return new Error(trimmed || "桌面端调用失败");
  }
  if (err && typeof err === "object" && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) {
      return new Error(msg.trim());
    }
  }
  if (err != null) {
    try {
      const serialized = JSON.stringify(err);
      if (serialized && serialized !== "{}" && serialized !== "null") {
        return new Error(serialized);
      }
    } catch {
      // Ignore non-serializable objects
    }
  }
  return new Error("桌面端调用失败");
}

async function invokeTauri<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeTauriError(err);
  }
}

export async function getHudSnapshot(): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("get_hud_snapshot");
}

export async function updateDesktopConfig(
  patch: DesktopConfigPatch,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("update_desktop_config", { patch });
}

export async function updatePoolManual(
  poolId: string,
  patch: PoolCalibrationPatch,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("update_pool_manual", {
    poolId,
    patch,
  });
}

export async function renameAccount(
  accountId: string,
  patch: AccountRenamePatch,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("rename_account", {
    accountId,
    patch,
  });
}

export async function deleteAccount(
  accountId: string,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("delete_account", { accountId });
}

export async function reorderAccounts(
  orderedIds: string[],
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("reorder_accounts", { orderedIds });
}

export async function cleanupManualPools(): Promise<{
  removedCount: number;
  snapshot: HudBridgeSnapshot;
}> {
  return invokeTauri<{ removedCount: number; snapshot: HudBridgeSnapshot }>(
    "cleanup_manual_pools",
  );
}

export async function dismissAlert(
  input: DismissAlertInput,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("dismiss_alert", { input });
}

export async function setWindowPinned(
  pinned: boolean,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("set_window_pinned", { pinned });
}

export async function exportBackupJson(): Promise<string> {
  return invokeTauri<string>("export_backup_json");
}

export async function importBackupJson(
  rawJson: string,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("import_backup_json", { rawJson });
}

export function openChromeSource(source: string, accountId?: string) {
  return invokeTauri<void>("open_chrome_source", { source, accountId: accountId ?? null });
}

export function listChromeEmails() {
  return invokeTauri<string[]>("chrome_account_suggestions");
}

export function importGooglePage(batch: unknown) {
  return invokeTauri<HudBridgeSnapshot>("import_google_page", { batch });
}

export function addLocalAccounts(emails: string[]) {
  return invokeTauri<HudBridgeSnapshot>("add_local_accounts", { emails });
}

export function addManualPool(accountId: string, pool: ManualPoolInput) {
  return invokeTauri<HudBridgeSnapshot>("add_manual_pool", { accountId, pool });
}

export async function connectGoogleAccount(): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("connect_google_account");
}

export async function reloginGoogleAccount(
  accountId: string,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("relogin_google_account", {
    accountId,
  });
}

export async function refreshAccounts(
  accountId?: string | null,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("refresh_accounts", {
    accountId: accountId ?? null,
  });
}

export async function cancelCollector(): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("cancel_collector");
}

export async function getCollectorRuntimeState(): Promise<CollectorRuntimeState> {
  return invokeTauri<CollectorRuntimeState>("get_collector_runtime_state");
}

export async function installAgyHooks(
  forceReplace = false,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("install_agy_hooks", {
    forceReplace,
  });
}

export async function uninstallAgyHooks(): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("uninstall_agy_hooks");
}

export async function bindPendingAgyAccount(
  accountId: string,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("bind_pending_agy_account", {
    accountId,
  });
}

export async function getAgyBridgeStatus(): Promise<AgyBridgeStatus> {
  return invokeTauri<AgyBridgeStatus>("get_agy_bridge_status");
}

export async function pushCloudSnapshotNow(
  confirmEmptyPrune?: boolean,
): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("push_cloud_snapshot_now", {
    confirmEmptyPrune: confirmEmptyPrune ?? null,
  });
}

export async function pullCloudSnapshotNow(): Promise<HudBridgeSnapshot> {
  return invokeTauri<HudBridgeSnapshot>("pull_cloud_snapshot_now");
}

export async function hidePopover(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauri<void>("hide_popover");
}

export async function resizePopoverWindow(height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  const clamped = Math.max(360, Math.min(540, Math.round(height)));
  try {
    await invokeTauri<void>("resize_popover", { width: 500, height: clamped });
  } catch {
    // Ignore transient resize errors if window is hidden or closing
  }
}

export async function onStateUpdated(
  handler: (snapshot: HudBridgeSnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<HudBridgeSnapshot>("qp://state-updated", (event) => {
    handler(event.payload);
  });
}

export async function onDesktopNotify(
  handler: (payload: DesktopNotifyPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<DesktopNotifyPayload>("qp://notify", (event) => {
    handler(event.payload);
  });
}
