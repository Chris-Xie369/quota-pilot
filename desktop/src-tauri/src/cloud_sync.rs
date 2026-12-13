use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use anyhow::Result;
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::models::{LocalAccount, LocalConfig, LocalPool, LocalSettings, LocalState};
use crate::store::{apply_due_resets, AppStore};
use crate::{broadcast_snapshot, build_snapshot, cdp_collector, AppState};

const DEFAULT_COLOR_TAG: &str = "#3B82F6";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CloudPullResponse {
    #[serde(default)]
    pub ok: bool,
    #[serde(default)]
    pub server_time: Option<String>,
    #[serde(default)]
    pub settings: Option<LocalSettings>,
    #[serde(default)]
    pub accounts: Vec<LocalAccount>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotSyncPool {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    pool_key: String,
    category: String,
    layer: String,
    enabled: bool,
    name: String,
    mode: String,
    status: Option<String>,
    percentage: Option<f64>,
    remaining_value: Option<f64>,
    total_value: Option<f64>,
    unit: Option<String>,
    quick_step: Option<f64>,
    quick_step_secondary: Option<f64>,
    reset_type: String,
    cooldown_hours: Option<f64>,
    daily_reset_time: Option<String>,
    reset_day_of_month: Option<i32>,
    window_hours: Option<f64>,
    window_label: Option<String>,
    next_reset_at: Option<String>,
    alert_days_before_reset: i32,
    alert_dismissed_cycle: Option<String>,
    sort_order: i32,
    last_updated_by: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotSyncAccount {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    account_key: Option<String>,
    name: String,
    email_hint: Option<String>,
    chrome_profile: Option<String>,
    color_tag: String,
    plan_tier: String,
    ecosystem_tags: Vec<String>,
    billing_provider: Option<String>,
    monthly_cost: Option<f64>,
    currency: Option<String>,
    billing_day: Option<i32>,
    renewal_date: Option<String>,
    expiry_date: Option<String>,
    billing_alert_dismissed_cycle: Option<String>,
    last_synced_at: Option<String>,
    sync_status: String,
    last_sync_error: Option<String>,
    sort_order: i32,
    pools: Vec<SnapshotSyncPool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotSyncPayload {
    mode: &'static str,
    source: &'static str,
    prune_missing_pools: bool,
    prune_missing_accounts: bool,
    confirm_empty_prune: bool,
    accounts: Vec<SnapshotSyncAccount>,
}

#[derive(Debug, Deserialize)]
struct CloudErrorBody {
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CloudPushResponse {
    #[serde(default)]
    ok: Option<bool>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    message: Option<String>,
}

pub struct ResetInFlightOnDrop(pub Arc<AtomicBool>);

impl Drop for ResetInFlightOnDrop {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Relaxed);
    }
}

static SHARED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

pub fn shared_http_client() -> &'static reqwest::Client {
    SHARED_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub fn is_configured(cfg: &LocalConfig) -> bool {
    !cfg.cloud_sync_url.trim().is_empty() && !cfg.cloud_sync_api_key.trim().is_empty()
}

pub fn normalize_sync_endpoint(raw_url: &str) -> std::result::Result<String, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("请先填写云端同步地址（Vercel 域名）".to_string());
    }

    let base = trimmed
        .strip_suffix("/api/v1/quota/sync")
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    let lower = base.to_ascii_lowercase();
    let after_scheme = if lower.starts_with("https://") {
        &base[8..]
    } else if lower.starts_with("http://") {
        &base[7..]
    } else {
        return Err("云端同步地址必须以 http:// 或 https:// 开头".to_string());
    };

    let host = after_scheme.split('/').next().unwrap_or("");
    if host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err("云端同步地址格式无效".to_string());
    }

    let endpoint = format!("{}/api/v1/quota/sync", base);
    reqwest::Url::parse(&endpoint).map_err(|_| "云端同步地址格式无效".to_string())?;
    Ok(endpoint)
}

fn clean_optional_text(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(max_chars).collect())
    }
}

fn truncate_text(raw: &str, max_chars: usize) -> String {
    raw.trim().chars().take(max_chars).collect()
}

fn valid_uuid_opt(raw: &str) -> Option<String> {
    Uuid::parse_str(raw.trim()).ok().map(|u| u.to_string())
}

fn normalize_color_tag(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit())
    {
        trimmed.to_string()
    } else {
        DEFAULT_COLOR_TAG.to_string()
    }
}

fn normalize_rfc3339(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    DateTime::parse_from_rfc3339(trimmed)
        .ok()
        .map(|dt| dt.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true))
}

fn normalize_daily_reset_time(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    let (h, m) = trimmed.split_once(':')?;
    if !(1..=2).contains(&h.len())
        || m.len() != 2
        || !h.bytes().all(|b| b.is_ascii_digit())
        || !m.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn positive_finite_in_range(raw: Option<f64>, max_val: f64) -> Option<f64> {
    raw.filter(|v| v.is_finite() && *v > 0.0 && *v <= max_val)
}

fn non_negative_finite_in_range(raw: Option<f64>, max_val: f64) -> Option<f64> {
    raw.filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.min(max_val))
}

fn sanitize_pool_for_snapshot(pool: &LocalPool) -> SnapshotSyncPool {
    let pool_key = {
        let trimmed = truncate_text(&pool.pool_key, 60);
        if trimmed.is_empty() {
            "pool".to_string()
        } else {
            trimmed
        }
    };
    let name = {
        let trimmed = truncate_text(&pool.name, 60);
        if trimmed.is_empty() {
            pool_key.clone()
        } else {
            trimmed
        }
    };
    let category = match pool.category.trim() {
        "gemini" | "antigravity" | "credits" | "cloud_credit" | "colab" | "agent"
        | "daily_feature" | "custom" => pool.category.trim().to_string(),
        _ => "custom".to_string(),
    };
    let layer = match pool.layer.trim() {
        "core" | "optional" => pool.layer.trim().to_string(),
        _ => "core".to_string(),
    };
    let mode = match pool.mode.trim() {
        "status" | "numeric" => pool.mode.trim().to_string(),
        _ => "status".to_string(),
    };
    let status = pool.status.as_deref().and_then(|s| match s.trim() {
        "full" | "half" | "low" | "limited" => Some(s.trim().to_string()),
        _ => None,
    });
    let reset_type = match pool.reset_type.trim() {
        "rolling_cooldown" | "daily" | "monthly_day" | "manual" => {
            pool.reset_type.trim().to_string()
        }
        _ => "manual".to_string(),
    };
    let last_updated_by = match pool.last_updated_by.trim() {
        "manual" | "api" | "auto_reset" => pool.last_updated_by.trim().to_string(),
        _ => "manual".to_string(),
    };

    SnapshotSyncPool {
        id: valid_uuid_opt(&pool.id),
        pool_key,
        category,
        layer,
        enabled: pool.enabled,
        name,
        mode,
        status,
        percentage: pool
            .percentage
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 100.0)),
        remaining_value: non_negative_finite_in_range(pool.remaining_value, 10_000_000.0),
        total_value: non_negative_finite_in_range(pool.total_value, 10_000_000.0),
        unit: clean_optional_text(pool.unit.as_deref(), 20),
        quick_step: positive_finite_in_range(pool.quick_step, 100_000.0),
        quick_step_secondary: positive_finite_in_range(pool.quick_step_secondary, 100_000.0),
        reset_type,
        cooldown_hours: positive_finite_in_range(pool.cooldown_hours, 720.0),
        daily_reset_time: normalize_daily_reset_time(pool.daily_reset_time.as_deref()),
        reset_day_of_month: pool.reset_day_of_month.filter(|d| (1..=31).contains(d)),
        window_hours: positive_finite_in_range(pool.window_hours, 8760.0),
        window_label: clean_optional_text(pool.window_label.as_deref(), 16),
        next_reset_at: normalize_rfc3339(pool.next_reset_at.as_deref()),
        alert_days_before_reset: pool.alert_days_before_reset.clamp(0, 30),
        alert_dismissed_cycle: clean_optional_text(pool.alert_dismissed_cycle.as_deref(), 16),
        sort_order: pool.sort_order.max(0),
        last_updated_by,
    }
}

fn sanitize_account_for_snapshot(acc: &LocalAccount) -> SnapshotSyncAccount {
    let account_key = clean_optional_text(acc.account_key.as_deref(), 120);
    let email_hint = clean_optional_text(acc.email_hint.as_deref(), 120);
    let name = {
        let trimmed = truncate_text(&acc.name, 60);
        if !trimmed.is_empty() {
            trimmed
        } else {
            email_hint
                .as_deref()
                .or(account_key.as_deref())
                .map(|s| truncate_text(s, 60))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Google Account".to_string())
        }
    };
    let plan_tier = match acc.plan_tier.trim() {
        "AI Pro" | "AI Ultra" | "AI Plus" | "Custom" => acc.plan_tier.trim().to_string(),
        _ => "AI Pro".to_string(),
    };
    let sync_status = match acc.sync_status.trim() {
        "manual" | "synced" | "stale" | "needs_login" | "error" => {
            acc.sync_status.trim().to_string()
        }
        _ => "manual".to_string(),
    };
    let currency = acc.currency.as_deref().and_then(|c| match c.trim() {
        "USD" | "CNY" => Some(c.trim().to_string()),
        _ => None,
    });
    let ecosystem_tags: Vec<String> = acc
        .ecosystem_tags
        .iter()
        .filter_map(|tag| clean_optional_text(Some(tag), 24))
        .take(8)
        .collect();

    SnapshotSyncAccount {
        id: valid_uuid_opt(&acc.id),
        account_key,
        name,
        email_hint,
        chrome_profile: clean_optional_text(acc.chrome_profile.as_deref(), 120),
        color_tag: normalize_color_tag(&acc.color_tag),
        plan_tier,
        ecosystem_tags,
        billing_provider: clean_optional_text(acc.billing_provider.as_deref(), 120),
        monthly_cost: non_negative_finite_in_range(acc.monthly_cost, 100_000.0),
        currency,
        billing_day: acc.billing_day.filter(|d| (1..=31).contains(d)),
        renewal_date: acc.renewal_date.clone(),
        expiry_date: acc.expiry_date.clone(),
        billing_alert_dismissed_cycle: clean_optional_text(
            acc.billing_alert_dismissed_cycle.as_deref(),
            16,
        ),
        last_synced_at: normalize_rfc3339(acc.last_synced_at.as_deref()),
        sync_status,
        last_sync_error: clean_optional_text(acc.last_sync_error.as_deref(), 240),
        sort_order: acc.sort_order.max(0),
        pools: acc
            .pools
            .iter()
            .take(60)
            .map(sanitize_pool_for_snapshot)
            .collect(),
    }
}

pub fn build_snapshot_sync_payload(
    state: &LocalState,
    confirm_empty_prune: bool,
) -> serde_json::Value {
    // Only the explicit replace action may remove records on another device.
    let prune = confirm_empty_prune && state.accounts.len() <= 100
        && state.accounts.iter().all(|account| account.pools.len() <= 60);
    let payload = SnapshotSyncPayload {
        mode: "snapshot_sync",
        source: "quotapilot_desktop",
        prune_missing_pools: prune,
        prune_missing_accounts: prune,
        confirm_empty_prune: prune,
        accounts: state
            .accounts
            .iter()
            .take(100)
            .map(sanitize_account_for_snapshot)
            .collect(),
    };
    serde_json::to_value(&payload).expect("SnapshotSyncPayload serialization cannot fail")
}

pub fn merge_pulled_cloud_state_at(
    store: &mut AppStore,
    pulled: CloudPullResponse,
    now: DateTime<Utc>,
) -> Result<usize> {
    let now_iso = now.to_rfc3339();
    let mut accounts = pulled.accounts;

    for acc in &mut accounts {
        if acc.id.trim().is_empty() {
            acc.id = Uuid::new_v4().to_string();
        }
        acc.account_key = acc
            .account_key
            .as_deref()
            .map(|k| k.trim().to_lowercase())
            .filter(|k| !k.is_empty());
        for pool in &mut acc.pools {
            if pool.id.trim().is_empty() {
                pool.id = Uuid::new_v4().to_string();
            }
            pool.account_id = acc.id.clone();
        }
        acc.pools.sort_by_key(|p| p.sort_order);
    }
    accounts.sort_by_key(|a| a.sort_order);

    store.state.accounts = accounts;
    if let Some(s) = pulled.settings {
        store.state.settings = LocalSettings {
            id: if s.id.trim().is_empty() {
                "default".to_string()
            } else {
                s.id
            },
            default_reset_alert_days: s.default_reset_alert_days.clamp(0, 30),
            billing_alert_days: s.billing_alert_days.clamp(0, 30),
            expiring_soon_hours: s.expiring_soon_hours.clamp(1, 24),
            updated_at: if s.updated_at.trim().is_empty() {
                now_iso.clone()
            } else {
                s.updated_at
            },
        };
    }

    apply_due_resets(&mut store.state, now);
    store.state.last_cloud_sync_at = Some(now_iso);
    store.state.last_cloud_sync_error = None;
    store.save_atomic()?;

    Ok(store.state.accounts.len())
}

pub fn merge_pulled_cloud_state(
    store: &mut AppStore,
    pulled: CloudPullResponse,
) -> Result<usize> {
    merge_pulled_cloud_state_at(store, pulled, Utc::now())
}

pub async fn run_debounce_loop<F, Fut>(
    mut rx: mpsc::UnboundedReceiver<()>,
    debounce: Duration,
    mut on_flush: F,
) where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let sleep = tokio::time::sleep(Duration::ZERO);
    tokio::pin!(sleep);
    let mut pending = false;

    loop {
        tokio::select! {
            maybe_msg = rx.recv() => {
                match maybe_msg {
                    Some(()) => {
                        while rx.try_recv().is_ok() {}
                        sleep.as_mut().reset(tokio::time::Instant::now() + debounce);
                        pending = true;
                    }
                    None => break,
                }
            }
            () = &mut sleep, if pending => {
                pending = false;
                on_flush().await;
            }
        }
    }
}

fn format_reqwest_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "云端同步超时（10s）".to_string()
    } else if err.is_connect() {
        "无法连接云端同步服务".to_string()
    } else {
        truncate_text(&format!("云端请求失败: {}", err), 200)
    }
}

fn extract_http_error(status: reqwest::StatusCode, body_text: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<CloudErrorBody>(body_text) {
        if let Some(msg) = parsed.error.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            return truncate_text(&msg, 200);
        }
    }
    match status.as_u16() {
        401 => "云端同步鉴权失败（X-API-Key 无效）".to_string(),
        503 => "云端服务端未配置 SYNC_API_KEY".to_string(),
        code => format!("云端返回 HTTP {}", code),
    }
}

pub async fn execute_push_http(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    payload: &serde_json::Value,
) -> std::result::Result<(), String> {
    let resp = client
        .post(endpoint)
        .header("X-API-Key", api_key)
        .json(payload)
        .send()
        .await
        .map_err(|e| format_reqwest_error(&e))?;

    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(extract_http_error(status, &body));
    }

    let parsed: CloudPushResponse = serde_json::from_str(&body).map_err(|e| {
        if body.trim_start().starts_with('<') {
            "云端返回了 HTML 页面而非同步 API 响应（请检查同步地址或关闭部署保护）".to_string()
        } else {
            truncate_text(&format!("云端推送响应解析失败（非预期 JSON）: {}", e), 200)
        }
    })?;

    if parsed.ok != Some(true) {
        let server_msg = parsed
            .error
            .or(parsed.message)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        return Err(match server_msg {
            Some(msg) => truncate_text(&msg, 200),
            None => "云端同步响应异常（未返回 ok: true）".to_string(),
        });
    }

    Ok(())
}

pub async fn execute_pull_http(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
) -> std::result::Result<CloudPullResponse, String> {
    let resp = client
        .get(endpoint)
        .header("X-API-Key", api_key)
        .send()
        .await
        .map_err(|e| format_reqwest_error(&e))?;

    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(extract_http_error(status, &body));
    }

    let parsed: CloudPullResponse =
        serde_json::from_str(&body).map_err(|e| truncate_text(&format!("解析云端响应失败: {}", e), 200))?;
    if !parsed.ok {
        return Err("云端响应状态异常".to_string());
    }
    Ok(parsed)
}

fn emit_current_snapshot(app: &AppHandle, state: &AppState) {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = state
        .store
        .lock()
        .ok()
        .and_then(|mut store| build_snapshot(&mut store, &collector_status, pinned, syncing).ok());
    if let Some(snap) = snap {
        broadcast_snapshot(app, &snap);
    }
}

fn record_sync_error_and_broadcast(
    app: &AppHandle,
    state: &AppState,
    err: &str,
) {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = state.store.lock().ok().and_then(|mut store| {
        store.state.last_cloud_sync_error = Some(truncate_text(err, 240));
        let _ = store.save_atomic();
        build_snapshot(&mut store, &collector_status, pinned, false).ok()
    });
    if let Some(snap) = snap {
        broadcast_snapshot(app, &snap);
    }
}

async fn push_snapshot_inner(
    app: &AppHandle,
    client: &reqwest::Client,
    confirm_empty_prune: bool,
    skip_if_empty_without_confirm: bool,
    silent_when_unconfigured: bool,
) -> std::result::Result<Option<crate::models::HudBridgeSnapshot>, String> {
    use tauri::Manager;

    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态未初始化".to_string());
    };
    let _sync_guard = state.cloud_sync_lock.lock().await;

    let (endpoint, api_key, payload) = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let _ = store.read_state_with_resets(Utc::now());

        if !is_configured(&store.config) {
            if silent_when_unconfigured {
                return Ok(None);
            }
            if store.config.cloud_sync_url.trim().is_empty() {
                return Err("请先填写并保存云端同步地址（Vercel 域名）".to_string());
            }
            return Err("请先填写并保存云端同步密钥（SYNC_API_KEY）".to_string());
        }

        if skip_if_empty_without_confirm && !confirm_empty_prune && store.state.accounts.is_empty()
        {
            return Ok(None);
        }

        let endpoint = match normalize_sync_endpoint(&store.config.cloud_sync_url) {
            Ok(url) => url,
            Err(err) => {
                drop(store);
                record_sync_error_and_broadcast(app, &state, &err);
                return Err(err);
            }
        };
        let api_key = store.config.cloud_sync_api_key.trim().to_string();
        if store.state.accounts.len() > 100 || store.state.accounts.iter().any(|a| a.pools.len() > 60) {
            let msg = "账号或额度项超出同步上限，未发送不完整快照".to_string();
            drop(store);
            record_sync_error_and_broadcast(app, &state, &msg);
            return Err(msg);
        }
        let payload = build_snapshot_sync_payload(&store.state, confirm_empty_prune);
        (endpoint, api_key, payload)
    };

    state.cloud_sync_in_flight.store(true, Ordering::Relaxed);
    let in_flight_guard = ResetInFlightOnDrop(state.cloud_sync_in_flight.clone());
    emit_current_snapshot(app, &state);

    let push_res = execute_push_http(client, &endpoint, &api_key, &payload).await;
    drop(in_flight_guard);

    match push_res {
        Ok(()) => {
            let pinned = state.pinned.load(Ordering::Relaxed);
            let collector_status = state.collector.snapshot_state();
            let snap = {
                let mut store = state
                    .store
                    .lock()
                    .map_err(|_| "状态锁已损坏".to_string())?;
                store.state.last_cloud_sync_at = Some(Utc::now().to_rfc3339());
                store.state.last_cloud_sync_error = None;
                store
                    .save_atomic()
                    .map_err(|e| format!("保存同步状态失败: {}", e))?;
                build_snapshot(&mut store, &collector_status, pinned, false)?
            };
            broadcast_snapshot(app, &snap);
            Ok(Some(snap))
        }
        Err(err) => {
            record_sync_error_and_broadcast(app, &state, &err);
            Err(err)
        }
    }
}

async fn pull_snapshot_inner(
    app: &AppHandle,
    client: &reqwest::Client,
    only_if_local_empty: bool,
) -> std::result::Result<(crate::models::HudBridgeSnapshot, usize), String> {
    use tauri::Manager;

    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态未初始化".to_string());
    };
    let _sync_guard = state.cloud_sync_lock.lock().await;

    let (endpoint, api_key) = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let _ = store.read_state_with_resets(Utc::now());

        if only_if_local_empty && !store.state.accounts.is_empty() {
            let pinned = state.pinned.load(Ordering::Relaxed);
            let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
            let collector_status = state.collector.snapshot_state();
            let count = store.state.accounts.len();
            let snap = build_snapshot(&mut store, &collector_status, pinned, syncing)?;
            return Ok((snap, count));
        }

        if store.config.cloud_sync_url.trim().is_empty() {
            return Err("请先填写并保存云端同步地址（Vercel 域名）".to_string());
        }
        if store.config.cloud_sync_api_key.trim().is_empty() {
            return Err("请先填写并保存云端同步密钥（SYNC_API_KEY）".to_string());
        }

        let endpoint = match normalize_sync_endpoint(&store.config.cloud_sync_url) {
            Ok(url) => url,
            Err(err) => {
                drop(store);
                record_sync_error_and_broadcast(app, &state, &err);
                return Err(err);
            }
        };
        let api_key = store.config.cloud_sync_api_key.trim().to_string();
        (endpoint, api_key)
    };

    state.cloud_sync_in_flight.store(true, Ordering::Relaxed);
    let in_flight_guard = ResetInFlightOnDrop(state.cloud_sync_in_flight.clone());
    emit_current_snapshot(app, &state);

    let pull_res = execute_pull_http(client, &endpoint, &api_key).await;
    drop(in_flight_guard);

    match pull_res {
        Ok(pulled) => {
            let pinned = state.pinned.load(Ordering::Relaxed);
            let collector_status = state.collector.snapshot_state();
            let (snap, count) = {
                let mut store = state
                    .store
                    .lock()
                    .map_err(|_| "状态锁已损坏".to_string())?;
                if only_if_local_empty && !store.state.accounts.is_empty() {
                    let count = store.state.accounts.len();
                    let snap = build_snapshot(&mut store, &collector_status, pinned, false)?;
                    (snap, count)
                } else {
                    let count = merge_pulled_cloud_state(&mut store, pulled)
                        .map_err(|e| format!("保存云端拉取状态失败: {}", e))?;
                    let snap = build_snapshot(&mut store, &collector_status, pinned, false)?;
                    (snap, count)
                }
            };
            broadcast_snapshot(app, &snap);
            Ok((snap, count))
        }
        Err(err) => {
            record_sync_error_and_broadcast(app, &state, &err);
            Err(err)
        }
    }
}

pub struct CloudSyncWorker;

impl CloudSyncWorker {
    pub fn spawn(app: AppHandle, rx: mpsc::UnboundedReceiver<()>) {
        let client = shared_http_client();
        tauri::async_runtime::spawn(async move {
            run_debounce_loop(rx, Duration::from_secs(3), move || {
                let app_handle = app.clone();
                async move {
                    let _ = push_snapshot_inner(&app_handle, client, false, true, true).await;
                }
            })
            .await;
        });
    }
}

pub fn spawn_startup_cloud_bootstrap(app: AppHandle) {
    let client = shared_http_client();
    tauri::async_runtime::spawn(async move {
        match pull_snapshot_inner(&app, client, true).await {
            Ok((_, count)) if count > 0 => {}
            _ => {
                cdp_collector::bootstrap_unmapped_profiles_force(app);
            }
        }
    });
}

#[tauri::command]
pub async fn push_cloud_snapshot_now(
    app: AppHandle,
    _state: State<'_, AppState>,
    confirm_empty_prune: Option<bool>,
) -> std::result::Result<crate::models::HudBridgeSnapshot, String> {
    push_snapshot_inner(
        &app,
        shared_http_client(),
        confirm_empty_prune.unwrap_or(false),
        false,
        false,
    )
    .await?
    .ok_or_else(|| "请先配置云端同步地址和密钥".to_string())
}

#[tauri::command]
pub async fn pull_cloud_snapshot_now(
    app: AppHandle,
    _state: State<'_, AppState>,
) -> std::result::Result<crate::models::HudBridgeSnapshot, String> {
    let (snapshot, _) = pull_snapshot_inner(&app, shared_http_client(), false).await?;
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::LocalPool;
    use chrono::TimeZone;
    use std::sync::atomic::AtomicUsize;
    use tempfile::tempdir;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn sample_pool(
        id: &str,
        account_id: &str,
        pool_key: &str,
        mode: &str,
        reset_type: &str,
    ) -> LocalPool {
        LocalPool {
            id: id.to_string(),
            account_id: account_id.to_string(),
            category: if mode == "numeric" {
                "credits".to_string()
            } else {
                "antigravity".to_string()
            },
            layer: "core".to_string(),
            enabled: true,
            name: pool_key.to_string(),
            pool_key: pool_key.to_string(),
            mode: mode.to_string(),
            status: if mode == "status" {
                Some("half".to_string())
            } else {
                None
            },
            percentage: Some(50.0),
            remaining_value: if mode == "numeric" { Some(850.0) } else { None },
            total_value: if mode == "numeric" { Some(1000.0) } else { None },
            unit: if mode == "numeric" {
                Some("Credits".to_string())
            } else {
                None
            },
            quick_step: if mode == "numeric" { Some(50.0) } else { None },
            quick_step_secondary: if mode == "numeric" { Some(100.0) } else { None },
            reset_type: reset_type.to_string(),
            cooldown_hours: if reset_type == "rolling_cooldown" {
                Some(5.0)
            } else {
                None
            },
            daily_reset_time: None,
            reset_day_of_month: if reset_type == "monthly_day" {
                Some(15)
            } else {
                None
            },
            window_hours: if reset_type == "rolling_cooldown" {
                Some(5.0)
            } else {
                None
            },
            window_label: if reset_type == "rolling_cooldown" {
                Some("5h".to_string())
            } else {
                None
            },
            next_reset_at: Some("2026-12-12T12:00:00Z".to_string()),
            alert_days_before_reset: 0,
            alert_dismissed_cycle: None,
            sort_order: 0,
            last_updated_by: "api".to_string(),
            updated_at: "2026-12-11T10:00:00Z".to_string(),
        }
    }

    fn sample_account(id: &str, email: &str, pools: Vec<LocalPool>) -> LocalAccount {
        LocalAccount {
            id: id.to_string(),
            account_key: Some(email.to_string()),
            name: "Alpha".to_string(),
            email_hint: Some(email.to_string()),
            chrome_profile: Some("Alpha".to_string()),
            color_tag: "#10B981".to_string(),
            plan_tier: "AI Pro".to_string(),
            ecosystem_tags: vec!["gemini".to_string()],
            billing_day: Some(15),
            renewal_date: None,
            expiry_date: None,
            monthly_cost: Some(19.99),
            currency: Some("USD".to_string()),
            billing_provider: Some("Google Play".to_string()),
            billing_alert_dismissed_cycle: None,
            last_synced_at: Some("2026-12-11T10:00:00Z".to_string()),
            sync_status: "synced".to_string(),
            last_sync_error: None,
            sort_order: 2,
            created_at: "2026-12-01T00:00:00Z".to_string(),
            updated_at: "2026-12-11T10:00:00Z".to_string(),
            pools,
        }
    }

    #[test]
    fn test_build_snapshot_sync_payload_disables_prune_when_accounts_empty() {
        let state = LocalState::default();

        let safe_payload = build_snapshot_sync_payload(&state, false);
        assert_eq!(safe_payload["mode"], "snapshot_sync");
        assert_eq!(safe_payload["source"], "quotapilot_desktop");
        assert_eq!(safe_payload["pruneMissingPools"], false);
        assert_eq!(safe_payload["pruneMissingAccounts"], false);
        assert_eq!(safe_payload["confirmEmptyPrune"], false);
        assert_eq!(safe_payload["accounts"].as_array().unwrap().len(), 0);

        let confirmed_payload = build_snapshot_sync_payload(&state, true);
        assert_eq!(confirmed_payload["pruneMissingAccounts"], true);
        assert_eq!(confirmed_payload["confirmEmptyPrune"], true);
        assert_eq!(confirmed_payload["accounts"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn test_build_snapshot_sync_payload_includes_metadata_and_pools() {
        let acc_id = "11111111-1111-4111-8111-111111111111";
        let pool_id = "22222222-2222-4222-8222-222222222222";
        let mut pool = sample_pool(pool_id, acc_id, "ai_credits", "numeric", "monthly_day");
        pool.next_reset_at = Some("2027-01-15T00:00:00+08:00".to_string());

        let mut state = LocalState::default();
        state
            .accounts
            .push(sample_account(acc_id, "alpha@gmail.com", vec![pool]));

        let payload = build_snapshot_sync_payload(&state, false);
        assert_eq!(payload["mode"], "snapshot_sync");
        assert_eq!(payload["pruneMissingPools"], false);
        assert_eq!(payload["pruneMissingAccounts"], false);
        let confirmed = build_snapshot_sync_payload(&state, true);
        assert_eq!(confirmed["pruneMissingPools"], true);
        assert_eq!(confirmed["pruneMissingAccounts"], true);
        assert_eq!(payload["confirmEmptyPrune"], false);

        let accounts = payload["accounts"].as_array().unwrap();
        assert_eq!(accounts.len(), 1);
        let acc = &accounts[0];
        assert_eq!(acc["id"], acc_id);
        assert_eq!(acc["accountKey"], "alpha@gmail.com");
        assert_eq!(acc["name"], "Alpha");
        assert_eq!(acc["colorTag"], "#10B981");
        assert_eq!(acc["billingProvider"], "Google Play");
        assert_eq!(acc["sortOrder"], 2);
        assert_eq!(acc["planTier"], "AI Pro");
        assert_eq!(acc["lastSyncedAt"], "2026-12-11T10:00:00.000Z");

        let pools = acc["pools"].as_array().unwrap();
        assert_eq!(pools.len(), 1);
        let p = &pools[0];
        assert_eq!(p["id"], pool_id);
        assert_eq!(p["poolKey"], "ai_credits");
        assert_eq!(p["remainingValue"], 850.0);
        assert_eq!(p["totalValue"], 1000.0);
        assert_eq!(p["quickStep"], 50.0);
        assert_eq!(p["quickStepSecondary"], 100.0);
        assert_eq!(p["nextResetAt"], "2027-01-14T16:00:00.000Z");
    }

    #[test]
    fn test_build_snapshot_sync_payload_sanitizes_invalid_fields() {
        let mut bad_pool =
            sample_pool("not-a-uuid", "bad-acc", "ag_gemini", "status", "rolling_cooldown");
        bad_pool.quick_step = Some(0.0);
        bad_pool.quick_step_secondary = Some(-10.0);
        bad_pool.next_reset_at = Some("invalid-timestamp".to_string());
        bad_pool.daily_reset_time = Some("bad".to_string());
        bad_pool.cooldown_hours = Some(0.0);
        bad_pool.sort_order = -3;

        let mut bad_acc = sample_account("not-a-uuid", "studio@gmail.com", vec![bad_pool]);
        bad_acc.color_tag = "cyan".to_string();
        bad_acc.last_synced_at = Some("not-a-date".to_string());
        bad_acc.sort_order = -1;
        bad_acc.monthly_cost = Some(-5.0);

        let mut state = LocalState::default();
        state.accounts.push(bad_acc);

        let payload = build_snapshot_sync_payload(&state, false);
        let acc = &payload["accounts"][0];
        assert!(acc.get("id").is_none());
        assert_eq!(acc["colorTag"], "#3B82F6");
        assert!(acc["lastSyncedAt"].is_null());
        assert_eq!(acc["sortOrder"], 0);
        assert!(acc["monthlyCost"].is_null());

        let pool = &acc["pools"][0];
        assert!(pool.get("id").is_none());
        assert!(pool["quickStep"].is_null());
        assert!(pool["quickStepSecondary"].is_null());
        assert!(pool["nextResetAt"].is_null());
        assert!(pool["dailyResetTime"].is_null());
        assert!(pool["cooldownHours"].is_null());
        assert_eq!(pool["sortOrder"], 0);
    }

    #[test]
    fn test_merge_pulled_cloud_accounts_aligns_with_local_profiles() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let cloud_uuid = "550e8400-e29b-41d4-a716-446655440099";
        let profile_dir = store.account_profile_dir(cloud_uuid);
        std::fs::create_dir_all(&profile_dir).unwrap();
        assert!(store.has_account_profile(cloud_uuid));

        let now = Utc.with_ymd_and_hms(2026, 12, 12, 12, 0, 0).unwrap();

        let mut due_pool = sample_pool(
            "660e8400-e29b-41d4-a716-446655440001",
            cloud_uuid,
            "ag_gemini",
            "status",
            "rolling_cooldown",
        );
        due_pool.status = Some("limited".to_string());
        due_pool.percentage = Some(0.0);
        due_pool.next_reset_at = Some("2026-12-12T10:00:00Z".to_string());

        let pulled = CloudPullResponse {
            ok: true,
            server_time: Some(now.to_rfc3339()),
            settings: Some(LocalSettings {
                id: "default".to_string(),
                default_reset_alert_days: 7,
                billing_alert_days: 4,
                expiring_soon_hours: 6,
                updated_at: now.to_rfc3339(),
            }),
            accounts: vec![sample_account(cloud_uuid, "dev@gmail.com", vec![due_pool])],
        };

        let count = merge_pulled_cloud_state_at(&mut store, pulled, now).unwrap();
        assert_eq!(count, 1);
        assert_eq!(store.state.accounts[0].id, cloud_uuid);
        assert!(store.has_account_profile(&store.state.accounts[0].id));
        assert_eq!(store.state.settings.default_reset_alert_days, 7);
        assert_eq!(store.state.settings.billing_alert_days, 4);
        assert_eq!(store.state.settings.expiring_soon_hours, 6);
        assert_eq!(
            store.state.accounts[0].pools[0].status.as_deref(),
            Some("full")
        );
        assert_eq!(store.state.accounts[0].pools[0].percentage, Some(100.0));
        assert_eq!(
            store.state.accounts[0].pools[0].last_updated_by,
            "auto_reset"
        );
        assert_eq!(
            store.state.last_cloud_sync_at.as_deref(),
            Some(now.to_rfc3339().as_str())
        );
        assert!(store.state.last_cloud_sync_error.is_none());

        let reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(reloaded.state.accounts.len(), 1);
        assert_eq!(reloaded.state.accounts[0].id, cloud_uuid);
    }

    #[test]
    fn test_normalize_sync_endpoint_handles_trailing_slashes_and_rejects_invalid() {
        assert_eq!(
            normalize_sync_endpoint("https://qp.example.com/").unwrap(),
            "https://qp.example.com/api/v1/quota/sync"
        );
        assert_eq!(
            normalize_sync_endpoint("  http://localhost:3000/api/v1/quota/sync/ ").unwrap(),
            "http://localhost:3000/api/v1/quota/sync"
        );
        assert!(normalize_sync_endpoint("").is_err());
        assert!(normalize_sync_endpoint("ftp://bad.example.com").is_err());
        assert!(normalize_sync_endpoint("https://").is_err());
    }

    #[tokio::test]
    async fn test_debounce_loop_coalesces_burst_mutations() {
        let (tx, rx) = mpsc::unbounded_channel::<()>();
        let flushes = Arc::new(AtomicUsize::new(0));
        let flushes_clone = flushes.clone();

        let handle = tokio::spawn(async move {
            run_debounce_loop(rx, Duration::from_millis(60), move || {
                let counter = flushes_clone.clone();
                async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                }
            })
            .await;
        });

        for _ in 0..5 {
            tx.send(()).unwrap();
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(flushes.load(Ordering::SeqCst), 1);

        drop(tx);
        handle.await.unwrap();
    }

    #[tokio::test]
    async fn test_push_and_pull_http_roundtrip_and_auth_error() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            for _ in 0..3 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 8192];
                let n = socket.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();

                let (status, body) = if !req.to_ascii_lowercase().contains("x-api-key: secret-123")
                {
                    ("401 Unauthorized", r#"{"error":"无效或缺失 X-API-Key"}"#)
                } else if req.starts_with("POST /api/v1/quota/sync") {
                    (
                        "200 OK",
                        r#"{"ok":true,"mode":"snapshot_sync","syncedAccounts":1,"deletedAccounts":0,"prunedPools":0}"#,
                    )
                } else if req.starts_with("GET /api/v1/quota/sync") {
                    (
                        "200 OK",
                        r#"{"ok":true,"serverTime":"2026-12-12T12:00:00Z","settings":{"id":"default","defaultResetAlertDays":5,"billingAlertDays":3,"expiringSoonHours":3,"updatedAt":"2026-12-12T12:00:00Z"},"accounts":[]}"#,
                    )
                } else {
                    ("404 Not Found", r#"{"error":"not found"}"#)
                };

                let resp = format!(
                    "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    status,
                    body.len(),
                    body
                );
                socket.write_all(resp.as_bytes()).await.unwrap();
            }
        });

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let endpoint = format!("http://{}/api/v1/quota/sync", addr);

        let payload = build_snapshot_sync_payload(&LocalState::default(), false);
        execute_push_http(&client, &endpoint, "secret-123", &payload)
            .await
            .unwrap();

        let pulled = execute_pull_http(&client, &endpoint, "secret-123")
            .await
            .unwrap();
        assert!(pulled.ok);
        assert!(pulled.accounts.is_empty());

        let unauth_err = execute_pull_http(&client, &endpoint, "wrong-key")
            .await
            .unwrap_err();
        assert!(unauth_err.contains("X-API-Key"));

        server.await.unwrap();
    }

    #[tokio::test]
    async fn test_execute_push_http_validates_json_ok_response() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let responses: Vec<(&'static str, &'static str)> = vec![
            ("text/html; charset=utf-8", "<html><body>Sign in</body></html>"),
            ("application/json", r#"{"ok":false,"error":"SYNC_REJECTED"}"#),
            ("application/json", r#"{"mode":"snapshot_sync"}"#),
            ("application/json", r#"{"ok":true}"#),
        ];

        let server = tokio::spawn(async move {
            for (content_type, body) in responses {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 8192];
                let _ = socket.read(&mut buf).await.unwrap();

                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    content_type,
                    body.len(),
                    body
                );
                socket.write_all(resp.as_bytes()).await.unwrap();
            }
        });

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let endpoint = format!("http://{}/api/v1/quota/sync", addr);
        let payload = build_snapshot_sync_payload(&LocalState::default(), false);

        // 1. 200 OK HTML (e.g., Vercel SSO / Deployment Protection) must fail
        let html_err = execute_push_http(&client, &endpoint, "secret-123", &payload)
            .await
            .unwrap_err();
        assert!(
            html_err.contains("HTML") || html_err.contains("解析"),
            "unexpected html error message: {}",
            html_err
        );

        // 2. 200 OK JSON with ok=false must fail with server error message
        let false_err = execute_push_http(&client, &endpoint, "secret-123", &payload)
            .await
            .unwrap_err();
        assert!(
            false_err.contains("SYNC_REJECTED"),
            "unexpected ok=false error message: {}",
            false_err
        );

        // 3. 200 OK JSON missing ok:true must fail
        let missing_ok_err = execute_push_http(&client, &endpoint, "secret-123", &payload)
            .await
            .unwrap_err();
        assert!(
            missing_ok_err.contains("ok: true") || missing_ok_err.contains("异常"),
            "unexpected missing-ok error message: {}",
            missing_ok_err
        );

        // 4. 200 OK JSON with {"ok":true} must succeed
        execute_push_http(&client, &endpoint, "secret-123", &payload)
            .await
            .unwrap();

        server.await.unwrap();
    }
}
