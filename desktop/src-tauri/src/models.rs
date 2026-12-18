use chrono::Utc;
use serde::{Deserialize, Deserializer, Serialize};

pub fn deserialize_double_option<'de, T, D>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

fn default_schema_version() -> u32 {
    2
}

fn default_sync_status() -> String {
    "manual".to_string()
}

fn default_color_tag() -> String {
    "#3B82F6".to_string()
}

fn default_plan_tier() -> String {
    "AI Pro".to_string()
}

fn default_theme() -> String {
    "dark".to_string()
}

pub fn default_hotkey() -> String {
    #[cfg(target_os = "macos")]
    {
        "Option+Q".to_string()
    }
    #[cfg(not(target_os = "macos"))]
    {
        "Alt+Q".to_string()
    }
}

fn default_true() -> bool {
    true
}

fn default_interval_minutes() -> u32 {
    60
}

fn default_max_concurrency() -> u32 {
    3
}

fn default_setting_id() -> String {
    "default".to_string()
}

fn default_reset_alert_days() -> i32 {
    5
}

fn default_billing_alert_days() -> i32 {
    3
}

fn default_expiring_soon_hours() -> i32 {
    3
}

fn default_now_iso() -> String {
    Utc::now().to_rfc3339()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalPool {
    pub id: String,
    pub account_id: String,
    pub category: String,
    pub layer: String,
    pub enabled: bool,
    pub name: String,
    pub pool_key: String,
    pub mode: String,
    pub status: Option<String>,
    pub percentage: Option<f64>,
    pub remaining_value: Option<f64>,
    pub total_value: Option<f64>,
    pub unit: Option<String>,
    pub quick_step: Option<f64>,
    pub quick_step_secondary: Option<f64>,
    pub reset_type: String,
    pub cooldown_hours: Option<f64>,
    pub daily_reset_time: Option<String>,
    pub reset_day_of_month: Option<i32>,
    pub window_hours: Option<f64>,
    pub window_label: Option<String>,
    pub next_reset_at: Option<String>,
    #[serde(default)]
    pub alert_days_before_reset: i32,
    pub alert_dismissed_cycle: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    pub last_updated_by: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalAccount {
    pub id: String,
    pub account_key: Option<String>,
    pub name: String,
    pub email_hint: Option<String>,
    pub chrome_profile: Option<String>,
    #[serde(default = "default_color_tag")]
    pub color_tag: String,
    #[serde(default = "default_plan_tier")]
    pub plan_tier: String,
    #[serde(default)]
    pub ecosystem_tags: Vec<String>,
    pub billing_day: Option<i32>,
    pub renewal_date: Option<String>,
    pub expiry_date: Option<String>,
    pub monthly_cost: Option<f64>,
    pub currency: Option<String>,
    pub billing_provider: Option<String>,
    pub billing_alert_dismissed_cycle: Option<String>,
    pub last_synced_at: Option<String>,
    #[serde(default = "default_sync_status")]
    pub sync_status: String,
    pub last_sync_error: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub pools: Vec<LocalPool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSettings {
    #[serde(default = "default_setting_id")]
    pub id: String,
    #[serde(default = "default_reset_alert_days")]
    pub default_reset_alert_days: i32,
    #[serde(default = "default_billing_alert_days")]
    pub billing_alert_days: i32,
    #[serde(default = "default_expiring_soon_hours")]
    pub expiring_soon_hours: i32,
    #[serde(default = "default_now_iso")]
    pub updated_at: String,
}

impl Default for LocalSettings {
    fn default() -> Self {
        Self {
            id: default_setting_id(),
            default_reset_alert_days: default_reset_alert_days(),
            billing_alert_days: default_billing_alert_days(),
            expiring_soon_hours: default_expiring_soon_hours(),
            updated_at: default_now_iso(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgyInboxPayload {
    pub email: Option<String>,
    #[serde(default)]
    pub plan_tier: Option<String>,
    pub summary: Option<String>,
    pub captured_at: String,
    #[serde(default)]
    pub pools: Vec<BatchPoolInput>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalState {
    #[serde(default)]
    pub chrome_notices: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub browser_updates: std::collections::HashMap<String, i64>,
    #[serde(default)]
    pub last_gemini_web_id: Option<String>,
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub accounts: Vec<LocalAccount>,
    #[serde(default)]
    pub settings: LocalSettings,
    #[serde(default)]
    pub active_agy_email: Option<String>,
    #[serde(default, alias = "agyOtherVerified")]
    pub agy_verified_history: std::collections::HashMap<String, (String, chrono::DateTime<Utc>)>,
    #[serde(default)]
    pub agy_verified_id: Option<String>,
    #[serde(default)]
    pub pending_agy_snapshot: Option<AgyInboxPayload>,
    #[serde(default)]
    pub last_ingested_inbox_digest: Option<String>,
    #[serde(default)]
    pub last_cloud_sync_at: Option<String>,
    #[serde(default)]
    pub last_cloud_sync_error: Option<String>,
}

impl Default for LocalState {
    fn default() -> Self {
        Self {
            chrome_notices: Default::default(),
            browser_updates: Default::default(),
            last_gemini_web_id: None,
            schema_version: default_schema_version(),
            accounts: Vec::new(),
            settings: LocalSettings::default(),
            active_agy_email: None,
            agy_verified_history: Default::default(),
            agy_verified_id: None,
            pending_agy_snapshot: None,
            last_ingested_inbox_digest: None,
            last_cloud_sync_at: None,
            last_cloud_sync_error: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalConfig {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_hotkey")]
    pub hotkey: String,
    #[serde(default)]
    pub autostart_enabled: bool,
    #[serde(default = "default_true")]
    pub auto_refresh_enabled: bool,
    #[serde(default = "default_interval_minutes")]
    pub interval_minutes: u32,
    #[serde(default = "default_max_concurrency")]
    pub max_concurrency: u32,
    #[serde(default)]
    pub include_cloud_billing: bool,
    #[serde(default = "default_true")]
    pub tray_show_remaining: bool,
    #[serde(default)]
    pub agy_bound_account_id: Option<String>,
    #[serde(default)]
    pub agy_binding_confirmed: bool,
    #[serde(default)]
    pub selected_account_id: Option<String>,
    #[serde(default)]
    pub window_bounds: Option<WindowBounds>,
    #[serde(default)]
    pub agy_login_no_browser: bool,
    #[serde(default)]
    pub chrome_profile_bindings: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub cloud_sync_url: String,
    #[serde(default)]
    pub cloud_sync_api_key: String,
    #[serde(default)]
    pub cloud_sync_api_key_set: bool,
}

impl Default for LocalConfig {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            hotkey: default_hotkey(),
            autostart_enabled: false,
            auto_refresh_enabled: true,
            interval_minutes: default_interval_minutes(),
            max_concurrency: default_max_concurrency(),
            include_cloud_billing: false,
            tray_show_remaining: true,
            agy_bound_account_id: None,
            agy_binding_confirmed: false,
            selected_account_id: None,
            window_bounds: None,
            agy_login_no_browser: false,
            chrome_profile_bindings: std::collections::BTreeMap::new(),
            cloud_sync_url: String::new(),
            cloud_sync_api_key: String::new(),
            cloud_sync_api_key_set: false,
        }
    }
}

impl LocalConfig {
    pub fn clamp(mut self) -> Self {
        self.theme = match self.theme.trim() {
            "light" => "light".to_string(),
            "system" => "system".to_string(),
            _ => "dark".to_string(),
        };
        self.hotkey = self.hotkey.trim().to_string();
        self.interval_minutes = self.interval_minutes.clamp(5, 1440);
        self.max_concurrency = self.max_concurrency.clamp(1, 5);
        self.agy_bound_account_id = self
            .agy_bound_account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        self.selected_account_id = self
            .selected_account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        self.window_bounds = self.window_bounds.map(|b| WindowBounds {
            x: b.x,
            y: b.y,
            width: b.width.clamp(380, 3840),
            height: b.height.clamp(360, 2160),
        });
        self.chrome_profile_bindings = self
            .chrome_profile_bindings
            .iter()
            .filter_map(|(k, v)| {
                let account_id = k.trim();
                let dir = v.trim();
                if !account_id.is_empty() && crate::accounts::is_valid_chrome_profile_dir(dir) {
                    Some((account_id.to_string(), dir.to_string()))
                } else {
                    None
                }
            })
            .collect();
        self.cloud_sync_url = self.cloud_sync_url.trim().to_string();
        self.cloud_sync_api_key = self.cloud_sync_api_key.trim().to_string();
        self.cloud_sync_api_key_set = !self.cloud_sync_api_key.is_empty();
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopBridgeStatus {
    pub app_version: String,
    pub verified_google_ids: Vec<String>,
    pub agy_verified_ids: Vec<String>,
    pub agy_checked_at: std::collections::HashMap<String, chrono::DateTime<Utc>>,
    pub agy_verified_id: Option<String>,
    pub agy_polling: bool,
    pub agy_login_busy: bool,
    pub agy_login_no_browser: bool,
    pub agy_login_url: Option<String>,
    pub agy_poll_error: Option<String>,
    pub chrome_notices: std::collections::HashMap<String, String>,
    pub chrome_connected: bool,
    pub chrome_profile_bindings: std::collections::BTreeMap<String, String>,
    pub last_gemini_web_id: Option<String>,
    pub collector_error: Option<String>,
    pub local_profile_ids: Vec<String>,
    pub collector_busy: bool,
    pub collector_available: bool,
    pub refreshing_account_id: Option<String>,
    pub refresh_progress_label: Option<String>,
    pub pinned: bool,
    pub shortcut: String,
    pub autostart_enabled: bool,
    pub auto_refresh_enabled: bool,
    pub interval_minutes: u32,
    pub max_concurrency: u32,
    pub include_cloud_billing: bool,
    pub tray_show_remaining: bool,
    pub agy_hooks_installed: bool,
    pub agy_active_email: Option<String>,
    pub agy_binding_confirmed: bool,
    pub agy_bound_account_id: Option<String>,
    pub has_pending_agy_snapshot: bool,
    pub pending_agy_summary: Option<String>,
    pub agy_conflict_warning: Option<String>,
    pub cloud_sync_url: String,
    pub cloud_sync_api_key: String,
    pub cloud_sync_api_key_set: bool,
    pub cloud_sync_state: String,
    pub last_cloud_sync_at: Option<String>,
    pub last_cloud_sync_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HudBridgeSnapshot {
    pub accounts: Vec<LocalAccount>,
    pub settings: LocalSettings,
    pub config: LocalConfig,
    pub bridge_status: DesktopBridgeStatus,
    pub server_time: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PoolCalibrationPatch {
    pub status: Option<String>,
    pub percentage: Option<f64>,
    pub remaining_value: Option<f64>,
    pub delta: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub next_reset_at: Option<Option<String>>,
    pub adjust_minutes: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AccountRenamePatch {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub billing_day: Option<Option<i32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub renewal_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub expiry_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub monthly_cost: Option<Option<f64>>,
    pub currency: Option<String>,
    pub name: Option<String>,
    pub color_tag: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub email_hint: Option<Option<String>>,
    pub plan_tier: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfigPatch {
    pub theme: Option<String>,
    pub hotkey: Option<String>,
    pub autostart_enabled: Option<bool>,
    pub auto_refresh_enabled: Option<bool>,
    pub interval_minutes: Option<u32>,
    pub max_concurrency: Option<u32>,
    pub include_cloud_billing: Option<bool>,
    pub tray_show_remaining: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub agy_bound_account_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub selected_account_id: Option<Option<String>>,
    pub agy_login_no_browser: Option<bool>,
    pub cloud_sync_url: Option<String>,
    pub cloud_sync_api_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertDismissInput {
    pub kind: String,
    pub account_id: String,
    pub pool_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BatchPoolInput {
    pub pool_key: String,
    pub category: Option<String>,
    pub layer: Option<String>,
    pub name: Option<String>,
    pub mode: Option<String>,
    pub status: Option<String>,
    pub percentage: Option<f64>,
    pub remaining_value: Option<f64>,
    pub total_value: Option<f64>,
    pub unit: Option<String>,
    pub quick_step: Option<f64>,
    pub quick_step_secondary: Option<f64>,
    pub reset_type: Option<String>,
    pub cooldown_hours: Option<f64>,
    pub daily_reset_time: Option<String>,
    pub reset_day_of_month: Option<i32>,
    pub window_hours: Option<f64>,
    pub window_label: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub next_reset_at: Option<Option<String>>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BatchAccountMetaInput {
    pub default_name: Option<String>,
    pub email_hint: Option<String>,
    pub chrome_profile: Option<String>,
    pub plan_tier: Option<String>,
    pub billing_provider: Option<String>,
    pub monthly_cost: Option<f64>,
    pub currency: Option<String>,
    pub billing_day: Option<i32>,
    pub renewal_date: Option<String>,
    pub expiry_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSyncInput {
    pub account_key: String,
    pub source: Option<String>,
    pub account: Option<BatchAccountMetaInput>,
    pub sync_status: Option<String>,
    pub sync_error: Option<String>,
    #[serde(default)]
    pub pools: Vec<BatchPoolInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSettingsPayload {
    pub default_reset_alert_days: i32,
    pub billing_alert_days: i32,
    pub expiring_soon_hours: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPoolPayload {
    pub id: Option<String>,
    pub category: String,
    pub layer: String,
    pub enabled: bool,
    pub name: String,
    pub pool_key: String,
    pub mode: String,
    pub status: Option<String>,
    pub percentage: Option<f64>,
    pub remaining_value: Option<f64>,
    pub total_value: Option<f64>,
    pub unit: Option<String>,
    pub quick_step: Option<f64>,
    pub quick_step_secondary: Option<f64>,
    pub reset_type: String,
    pub cooldown_hours: Option<f64>,
    pub daily_reset_time: Option<String>,
    pub reset_day_of_month: Option<i32>,
    pub window_hours: Option<f64>,
    pub window_label: Option<String>,
    pub next_reset_at: Option<String>,
    #[serde(default)]
    pub alert_days_before_reset: i32,
    pub alert_dismissed_cycle: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default = "default_sync_status")]
    pub last_updated_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupAccountPayload {
    pub id: Option<String>,
    pub account_key: Option<String>,
    pub name: String,
    pub email_hint: Option<String>,
    pub chrome_profile: Option<String>,
    #[serde(default = "default_color_tag")]
    pub color_tag: String,
    #[serde(default = "default_plan_tier")]
    pub plan_tier: String,
    #[serde(default)]
    pub ecosystem_tags: Vec<String>,
    pub billing_day: Option<i32>,
    pub renewal_date: Option<String>,
    pub expiry_date: Option<String>,
    pub monthly_cost: Option<f64>,
    pub currency: Option<String>,
    pub billing_provider: Option<String>,
    pub billing_alert_dismissed_cycle: Option<String>,
    pub last_synced_at: Option<String>,
    #[serde(default = "default_sync_status")]
    pub sync_status: String,
    pub last_sync_error: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub pools: Vec<BackupPoolPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPayload {
    pub schema_version: u32,
    pub exported_at: Option<String>,
    pub settings: Option<BackupSettingsPayload>,
    pub accounts: Vec<BackupAccountPayload>,
}
