import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AccountRenamePatch,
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
  kind: "info" | "error";
  text: string;
}

export interface CollectorRuntimeState {
  collectorBusy: boolean;
  collectorAvailable: boolean;
  refreshingAccountId: string | null;
  refreshProgressLabel: string | null;
  lastError: string | null;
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

export async function getHudSnapshot(): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("get_hud_snapshot");
}

export async function updateDesktopConfig(
  patch: DesktopConfigPatch,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("update_desktop_config", { patch });
}

export async function updatePoolManual(
  poolId: string,
  patch: PoolCalibrationPatch,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("update_pool_manual", { poolId, patch });
}

export async function renameAccount(
  accountId: string,
  patch: AccountRenamePatch,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("rename_account", { accountId, patch });
}

export async function deleteAccount(
  accountId: string,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("delete_account", { accountId });
}

export async function reorderAccounts(
  orderedIds: string[],
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("reorder_accounts", { orderedIds });
}

export async function cleanupManualPools(): Promise<{
  removedCount: number;
  snapshot: HudBridgeSnapshot;
}> {
  return invoke<{ removedCount: number; snapshot: HudBridgeSnapshot }>(
    "cleanup_manual_pools",
  );
}

export async function dismissAlert(
  input: DismissAlertInput,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("dismiss_alert", { input });
}

export async function setWindowPinned(
  pinned: boolean,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("set_window_pinned", { pinned });
}

export async function exportBackupJson(): Promise<string> {
  return invoke<string>("export_backup_json");
}

export async function importBackupJson(
  rawJson: string,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("import_backup_json", { rawJson });
}

export async function connectGoogleAccount(): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("connect_google_account");
}

export async function reloginGoogleAccount(
  accountId: string,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("relogin_google_account", { accountId });
}

export async function refreshAccounts(
  accountId?: string | null,
): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("refresh_accounts", {
    accountId: accountId ?? null,
  });
}

export async function cancelCollector(): Promise<HudBridgeSnapshot> {
  return invoke<HudBridgeSnapshot>("cancel_collector");
}

export async function getCollectorRuntimeState(): Promise<CollectorRuntimeState> {
  return invoke<CollectorRuntimeState>("get_collector_runtime_state");
}

export async function hidePopover(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("hide_popover");
}

export async function resizePopoverWindow(height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  const clamped = Math.max(360, Math.min(540, Math.round(height)));
  try {
    await invoke<void>("resize_popover", { width: 500, height: clamped });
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
