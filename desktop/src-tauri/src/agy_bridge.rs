use std::collections::HashMap;
use std::ffi::OsStr;
use std::fmt;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use chrono::{DateTime, Datelike, Utc};
use notify::{EventKind, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::models::{
    AgyInboxPayload, BatchAccountMetaInput, BatchPoolInput, BatchSyncInput, HudBridgeSnapshot,
    LocalAccount, LocalConfig, LocalState,
};
use crate::store::{
    apply_batch_sync_to_state, apply_due_resets, resolve_data_dir, write_atomic_json_fast,
    AppStore,
};
use crate::{broadcast_snapshot, build_snapshot, schedule_cloud_sync, AppState};

pub const AGY_INBOX_FILENAME: &str = "agy-inbox.json";
const QUOTAPILOT_HOOK_KEY: &str = "quotapilot-agy-sync";
const STATUSLINE_FLAG: &str = "--report-agy-statusline";
const STOP_HOOK_FLAG: &str = "--report-agy-stop";
const STOP_HOOK_TIMEOUT_SECS: u64 = 15;
const STOP_CLI_WAIT_BUDGET: Duration = Duration::from_secs(8);
const STALE_HOOK_PATH_WARNING: &str =
    "检测到旧版 Antigravity Hook 路径，请点击「开启」自动更新为当前程序路径";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgyHookError {
    ForeignStatusLineExists(String),
    InvalidJson { path: PathBuf, reason: String },
    Io { path: PathBuf, reason: String },
}

impl fmt::Display for AgyHookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ForeignStatusLineExists(cmd) => write!(
                f,
                "检测到已有自定义 statusLine ({})，请确认后点击「覆盖安装」",
                cmd
            ),
            Self::InvalidJson { path, reason } => {
                write!(f, "配置文件 JSON 格式无效 ({}): {}", path.display(), reason)
            }
            Self::Io { path, reason } => {
                write!(f, "读写配置文件失败 ({}): {}", path.display(), reason)
            }
        }
    }
}

impl std::error::Error for AgyHookError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyHookInspectResult {
    pub installed: bool,
    pub conflict_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyBridgeStatus {
    pub agy_hooks_installed: bool,
    pub agy_active_email: Option<String>,
    pub agy_bound_account_id: Option<String>,
    pub has_pending_agy_snapshot: bool,
    pub pending_agy_summary: Option<String>,
    pub agy_conflict_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IngestOutcome {
    pub state_changed: bool,
    pub config_changed: bool,
    pub updated_account_id: Option<String>,
    pub active_email: Option<String>,
    pub pending_stored: bool,
}

#[derive(Clone, Default)]
pub struct InboxTracker {
    last_raw: Arc<Mutex<Option<String>>>,
}

impl InboxTracker {
    pub fn new() -> Self {
        Self {
            last_raw: Arc::new(Mutex::new(None)),
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct AgyBucketMeta {
    pool_key: &'static str,
    name: &'static str,
    cooldown_hours: f64,
    window_hours: f64,
    window_label: &'static str,
    order: usize,
}

fn map_bucket_id_to_pool_meta(bucket_id: &str) -> Option<AgyBucketMeta> {
    match bucket_id.trim() {
        "gemini-5h" => Some(AgyBucketMeta {
            pool_key: "ag_gemini",
            name: "Antigravity · Gemini 5h",
            cooldown_hours: 5.0,
            window_hours: 5.0,
            window_label: "5h",
            order: 0,
        }),
        "gemini-weekly" => Some(AgyBucketMeta {
            pool_key: "ag_gemini_weekly",
            name: "Antigravity · Gemini 每周",
            cooldown_hours: 168.0,
            window_hours: 168.0,
            window_label: "每周",
            order: 1,
        }),
        "3p-5h" => Some(AgyBucketMeta {
            pool_key: "ag_claude",
            name: "Antigravity · Claude/第三方 5h",
            cooldown_hours: 5.0,
            window_hours: 5.0,
            window_label: "5h",
            order: 2,
        }),
        "3p-weekly" => Some(AgyBucketMeta {
            pool_key: "ag_claude_weekly",
            name: "Antigravity · Claude 每周",
            cooldown_hours: 168.0,
            window_hours: 168.0,
            window_label: "每周",
            order: 3,
        }),
        _ => None,
    }
}

fn normalize_reset_iso(raw: Option<&str>) -> Option<String> {
    let text = raw.map(str::trim).filter(|s| !s.is_empty())?;
    let dt = DateTime::parse_from_rfc3339(text).ok()?.with_timezone(&Utc);
    // agy returns 1970-01-01T00:00:00Z (or 1971) when bucket is at 100% / idle
    if dt.year() <= 1971 {
        return None;
    }
    Some(dt.to_rfc3339())
}

fn map_plan_tier(raw: Option<&str>) -> Option<String> {
    let text = raw.map(str::trim).filter(|s| !s.is_empty())?;
    let lower = text.to_ascii_lowercase();
    if lower.contains("ultra") {
        Some("AI Ultra".to_string())
    } else if lower.contains("pro") || lower.contains("premium") {
        Some("AI Pro".to_string())
    } else if lower.contains("plus") {
        Some("AI Plus".to_string())
    } else if lower == "free" || lower == "custom" {
        Some("Custom".to_string())
    } else {
        None
    }
}

fn build_agy_pool(
    meta: AgyBucketMeta,
    remaining_fraction: f64,
    next_reset_at: Option<String>,
) -> (BatchPoolInput, String) {
    let clamped = if remaining_fraction.is_finite() {
        remaining_fraction.clamp(0.0, 1.0)
    } else {
        1.0
    };
    let pct = (clamped * 100.0).round();
    let short_name = meta.name.strip_prefix("Antigravity · ").unwrap_or(meta.name);
    let summary_part = format!("{} {}%", short_name, pct as i64);

    let pool = BatchPoolInput {
        pool_key: meta.pool_key.to_string(),
        category: Some("antigravity".to_string()),
        layer: Some("core".to_string()),
        name: Some(meta.name.to_string()),
        mode: Some("status".to_string()),
        status: None,
        percentage: Some(pct),
        remaining_value: None,
        total_value: None,
        unit: None,
        quick_step: None,
        quick_step_secondary: None,
        reset_type: Some("rolling_cooldown".to_string()),
        cooldown_hours: Some(meta.cooldown_hours),
        daily_reset_time: None,
        reset_day_of_month: None,
        window_hours: Some(meta.window_hours),
        window_label: Some(meta.window_label.to_string()),
        next_reset_at: Some(next_reset_at),
    };
    (pool, summary_part)
}

fn build_summary_from_pools(pools: &[BatchPoolInput]) -> Option<String> {
    let parts: Vec<String> = pools
        .iter()
        .filter_map(|p| {
            let pct = p.percentage?;
            let raw_name = p.name.as_deref().unwrap_or(&p.pool_key);
            let short_name = raw_name
                .strip_prefix("Antigravity · ")
                .unwrap_or(raw_name);
            Some(format!("{} {}%", short_name, pct.round() as i64))
        })
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" · "))
    }
}

#[derive(Debug, Deserialize)]
struct StatusLineQuotaBucket {
    remaining_fraction: Option<f64>,
    #[serde(default)]
    reset_time: Option<String>,
    #[serde(default)]
    reset_in_seconds: Option<i64>,
    #[serde(default)]
    disabled: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct StatusLineRaw {
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    plan_tier: Option<String>,
    #[serde(default)]
    quota: Option<HashMap<String, StatusLineQuotaBucket>>,
}

pub fn parse_statusline_payload(raw: &str) -> Result<AgyInboxPayload, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty statusLine payload".to_string());
    }

    let parsed: StatusLineRaw = serde_json::from_str(trimmed)
        .map_err(|e| format!("invalid statusLine JSON: {}", e))?;

    let email = parsed
        .email
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    if email.as_deref().is_some_and(|s| !crate::accounts::valid_email(s)) {
        return Err("Antigravity 上报邮箱无效".into());
    }
    let plan_tier = map_plan_tier(parsed.plan_tier.as_deref());

    let now = Utc::now();
    let mut ordered_pools: Vec<(usize, BatchPoolInput, String)> = Vec::new();

    if let Some(quota_map) = parsed.quota {
        for (bucket_id, bucket) in quota_map {
            if bucket.disabled == Some(true) {
                continue;
            }
            let Some(meta) = map_bucket_id_to_pool_meta(&bucket_id) else {
                continue;
            };
            let Some(fraction) = bucket.remaining_fraction else {
                continue;
            };

            let has_explicit_reset = bucket
                .reset_time
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);

            let next_reset_at = if has_explicit_reset {
                normalize_reset_iso(bucket.reset_time.as_deref())
            } else if let Some(secs) = bucket.reset_in_seconds.filter(|s| *s > 0) {
                let pct = (fraction.clamp(0.0, 1.0) * 100.0).round();
                if pct < 100.0 {
                    Some((now + chrono::Duration::seconds(secs)).to_rfc3339())
                } else {
                    None
                }
            } else {
                None
            };

            let (pool, summary_part) = build_agy_pool(meta, fraction, next_reset_at);
            ordered_pools.push((meta.order, pool, summary_part));
        }
    }

    ordered_pools.sort_by_key(|(order, _, _)| *order);

    let mut pools = Vec::with_capacity(ordered_pools.len());
    let mut summary_parts = Vec::with_capacity(ordered_pools.len());
    for (_, pool, summary_part) in ordered_pools {
        pools.push(pool);
        summary_parts.push(summary_part);
    }

    if email.is_none() && pools.is_empty() {
        return Err("statusLine payload contained neither email nor quota pools".to_string());
    }

    Ok(AgyInboxPayload {
        email,
        plan_tier,
        summary: if summary_parts.is_empty() {
            None
        } else {
            Some(summary_parts.join(" · "))
        },
        captured_at: now.to_rfc3339(),
        pools,
        source: Some("statusline".to_string()),
    })
}

#[derive(Debug, Deserialize)]
struct AgyUsageBucket {
    id: Option<String>,
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageGroup {
    #[serde(default)]
    buckets: Vec<AgyUsageBucket>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageData {
    email: Option<String>,
    #[serde(default)]
    groups: Vec<AgyUsageGroup>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageCommand {
    name: Option<String>,
    data: Option<AgyUsageData>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageRoot {
    status: Option<String>,
    email: Option<String>,
    command: Option<AgyUsageCommand>,
}

pub fn parse_agy_usage_json(raw: &str) -> Result<Vec<BatchPoolInput>, String> {
    parse_agy_usage_report(raw).map(|(_, pools)| pools)
}

fn parse_agy_usage_report(raw: &str) -> Result<(Option<String>, Vec<BatchPoolInput>), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty agy usage output".to_string());
    }

    let parsed: AgyUsageRoot =
        serde_json::from_str(trimmed).map_err(|e| format!("invalid agy usage JSON: {}", e))?;
    // Older hook reports can omit these fields. Never accept an explicit failure.
    if parsed.status.as_deref().is_some_and(|s| s != "SUCCESS")
        || parsed.command.as_ref().and_then(|c| c.name.as_deref()).is_some_and(|n| n != "usage")
    {
        return Err("Antigravity 用量查询失败".into());
    }
    let data = parsed.command.and_then(|c| c.data);
    let mut email = None;
    for raw_email in [parsed.email.as_ref(), data.as_ref().and_then(|d| d.email.as_ref())].into_iter().flatten() {
        let value = raw_email.trim().to_ascii_lowercase();
        if value.is_empty() { continue; }
        if !crate::accounts::valid_email(&value) || email.as_ref().is_some_and(|prev| prev != &value) {
            return Err("Antigravity 上报邮箱无效或不一致".into());
        }
        email = Some(value);
    }
    let groups = data.map(|d| d.groups).unwrap_or_default();

    let mut ordered: Vec<(usize, BatchPoolInput)> = Vec::new();
    for group in groups {
        for bucket in group.buckets {
            let Some(bucket_id) = bucket.id.as_deref() else {
                continue;
            };
            let Some(meta) = map_bucket_id_to_pool_meta(bucket_id) else {
                continue;
            };
            let Some(fraction) = bucket.remaining_fraction else { continue; };
            let next_reset_at = normalize_reset_iso(bucket.reset_time.as_deref());
            let (pool, _) = build_agy_pool(meta, fraction, next_reset_at);
            ordered.push((meta.order, pool));
        }
    }

    ordered.sort_by_key(|(order, _)| *order);
    Ok((email, ordered.into_iter().map(|(_, p)| p).collect()))
}

// Only verified_poll can construct a report. Origin belongs to the caller, not the JSON.
pub(crate) struct VerifiedPoll(AgyInboxPayload);

pub(crate) enum PollOrigin<'a> {
    Local(&'a mut LocalConfig),
    // Reserved for independently authorized collectors. No background transport yet.
    #[cfg_attr(not(test), expect(dead_code, reason = "secondary polling is not connected yet"))]
    Other {
        expected_email: &'a str,
    },
}

pub(crate) fn ingest_poll(
    state: &mut LocalState,
    origin: PollOrigin<'_>,
    report: VerifiedPoll,
    now: DateTime<Utc>,
) -> Result<IngestOutcome, String> {
    let inbox = report.0;
    let expected = match origin {
        PollOrigin::Local(config) => return Ok(ingest_inbox_into_state(state, config, &inbox, now)),
        PollOrigin::Other { expected_email } => expected_email.trim(),
    };
    let email = inbox.email.as_deref().ok_or("缺少 Antigravity 身份")?;
    if !email.eq_ignore_ascii_case(expected) {
        return Err("Antigravity 来源与预期账号不符".into());
    }
    let captured =
        DateTime::parse_from_rfc3339(&inbox.captured_at).map_err(|_| "无效的采集时间")?.with_timezone(&Utc);
    if captured > now {
        return Err("Antigravity 采集时间异常".into());
    }
    let mut outcome = IngestOutcome {
        state_changed: false,
        config_changed: false,
        updated_account_id: None,
        active_email: state.active_agy_email.clone(),
        pending_stored: false,
    };
    let mut target = None;
    for account in &state.accounts {
        let mut identities = [account.account_key.as_deref(), account.email_hint.as_deref()]
            .into_iter()
            .flatten()
            .map(str::trim)
            .filter(|s| s.contains('@'));
        if !identities.clone().any(|s| s.eq_ignore_ascii_case(email)) {
            continue;
        }
        if target.is_some() || identities.any(|s| !s.eq_ignore_ascii_case(email)) {
            return Err("Antigravity 账号信息冲突".into());
        }
        target = Some(account);
    }
    if let Some(account) = target {
        if state.agy_verified_history.get(&account.id).is_some_and(|(who, at)| who == email && *at >= captured)
        {
            return Ok(outcome);
        }
        for pool in &account.pools {
            if let Some(next) = inbox.pools.iter().find(|p| p.pool_key == pool.pool_key) {
                if next.category.as_deref() != Some(pool.category.as_str()) {
                    return Err("Antigravity 额度类型冲突".into());
                }
                if DateTime::parse_from_rfc3339(&pool.updated_at).is_ok_and(|at| at > captured) {
                    return Ok(outcome);
                }
            }
        }
    }
    let id = target.map(|a| a.id.clone());
    let batch = BatchSyncInput {
        account_key: email.to_owned(),
        source: Some("agy_cli".into()),
        account: target
            .is_none()
            .then(|| BatchAccountMetaInput { email_hint: Some(email.to_owned()), ..Default::default() }),
        sync_status: None,
        sync_error: None,
        pools: inbox.pools,
    };
    let updated = apply_batch_sync_to_state(state, batch, id.as_deref(), captured)
        .map_err(|_| "无法保存 Antigravity 额度")?;
    state.agy_verified_history.insert(updated.id.clone(), (email.to_owned(), captured));
    outcome.state_changed = true;
    outcome.updated_account_id = Some(updated.id);
    Ok(outcome)
}

pub(crate) fn identity(s: &str) -> Option<String> {
    let email = s.trim().strip_prefix("Signed in as ")?.split_whitespace().next()?.to_ascii_lowercase();
    crate::accounts::valid_email(&email).then_some(email)
}

/// Read-only companion for standalone checks. No app store, hooks or credit prompts.
pub async fn preflight_usage(path: &Path) -> Result<AgyInboxPayload, String> {
    use crate::agy_poll::query;
    let before = query(path, &["login", "--status"]).await?;
    identity(&before).ok_or("无法确认登录身份")?;
    let usage = query(path, &["usage", "--json"]).await?;
    let after = query(path, &["login", "--status"]).await?;
    let raw: Value = serde_json::from_str(&usage).map_err(|_| "无效的用量报告")?;
    if raw["status"] != "SUCCESS" || raw["command"]["name"] != "usage" {
        return Err("用量查询失败".into());
    }
    Ok(verified_poll(&before, &usage, None, &after)?.0)
}

pub(crate) fn verified_poll(
    before: &str,
    usage: &str,
    credits: Option<&str>,
    after: &str,
) -> Result<VerifiedPoll, String> {
    let email = identity(before).ok_or("无法确认 Antigravity 登录邮箱")?;
    let (reported, mut pools) = parse_agy_usage_report(usage)?;
    if identity(after).as_ref() != Some(&email) || reported.as_ref().is_some_and(|s| s != &email) {
        return Err("查询期间 Antigravity 账号发生变化，未写入".into());
    }
    if pools.is_empty() {
        return Err("Antigravity 未返回有效额度".into());
    }
    if let Some(data) = credits.and_then(|s| serde_json::from_str::<Value>(s).ok()) {
        if data["command"]["name"] == "credits" && data["status"] == "SUCCESS" {
            for who in [&data["email"], &data["command"]["data"]["email"]] {
                if !who.is_null() && !who.as_str().is_some_and(|s| s.trim().eq_ignore_ascii_case(&email)) {
                    return Err("Antigravity 积分与查询账号不符".into());
                }
            }
            if let Some(n) = data["command"]["data"]["remaining_credits"].as_f64().filter(|v| *v >= 0.0) {
                let pool = serde_json::from_value(json!({
                    "poolKey":"ag_ai_credits","name":"Antigravity 积分","mode":"numeric",
                    "category":"credits","layer":"optional","remainingValue":n,"unit":"Credits",
                    "resetType":"manual","quickStep":1
                }))
                .map_err(|_| "积分格式无效")?;
                pools.push(pool);
            }
        }
    }
    Ok(VerifiedPoll(AgyInboxPayload {
        email: Some(email),
        plan_tier: None,
        summary: build_summary_from_pools(&pools),
        captured_at: Utc::now().to_rfc3339(),
        pools,
        source: Some("agy_cli".into()),
    }))
}

pub fn resolve_inbox_path(data_dir: &Path) -> PathBuf {
    data_dir.join(AGY_INBOX_FILENAME)
}

pub fn resolve_gemini_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("QUOTAPILOT_GEMINI_DIR") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    #[cfg(target_os = "windows")]
    let home = std::env::var("USERPROFILE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| std::env::var("HOME").ok().filter(|s| !s.trim().is_empty()))
        .unwrap_or_else(|| ".".to_string());

    #[cfg(not(target_os = "windows"))]
    let home = std::env::var("HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| ".".to_string());

    PathBuf::from(home).join(".gemini")
}

pub fn resolve_current_exe_path() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("quotapilot"));
    #[cfg(target_os = "windows")]
    {
        let text = exe.to_string_lossy();
        if let Some(stripped) = text.strip_prefix(r"\\?\") {
            if !stripped.starts_with("UNC\\") {
                return PathBuf::from(stripped);
            }
        }
    }
    exe
}

/// Search `agy` CLI executable path identically to `src/lib/collector/agy-cli.ts`,
/// plus `PATH` fallback.
pub fn detect_agy_executable() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("AGY_EXECUTABLE_PATH") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let local_app = std::env::var("LOCALAPPDATA")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string());
                PathBuf::from(home).join("AppData").join("Local")
            });
        candidates.push(local_app.join("agy").join("bin").join("agy.exe"));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        candidates.push(PathBuf::from(home).join(".local").join("bin").join("agy"));
        candidates.push(PathBuf::from("/usr/local/bin/agy"));
        candidates.push(PathBuf::from("/usr/bin/agy"));
        candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
    }

    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            #[cfg(target_os = "windows")]
            for name in ["agy.exe", "agy.cmd"] {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let candidate = dir.join("agy");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

pub fn write_statusline_inbox_from_str(raw: &str, data_dir: &Path) -> Result<bool> {
    let Ok(payload) = parse_statusline_payload(raw) else {
        return Ok(false);
    };
    let inbox_path = resolve_inbox_path(data_dir);
    write_atomic_json_fast(&inbox_path, &payload)?;
    Ok(true)
}

/// Fast-path handler for `quotapilot --report-agy-statusline`.
/// Never emits anything to stdout and gracefully tolerates empty/partial/invalid stdin.
pub fn run_cli_report_statusline() -> Result<()> {
    let mut raw = String::new();
    let _ = std::io::stdin().read_to_string(&mut raw);
    let data_dir = resolve_data_dir();
    let _ = write_statusline_inbox_from_str(&raw, &data_dir);
    Ok(())
}

/// Fast-path handler for `quotapilot --report-agy-stop`.
/// Spawns `agy usage --json` silently (with `CREATE_NO_WINDOW` on Windows) and writes `agy-inbox.json`.
pub fn run_cli_report_stop() -> Result<()> {
    let Some(agy_path) = detect_agy_executable() else {
        return Ok(());
    };

    let mut cmd = Command::new(&agy_path);
    cmd.args(["usage", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let Ok(mut child) = cmd.spawn() else {
        return Ok(());
    };

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = pipe.read_to_string(&mut buf);
            buf
        })
    });

    let started = Instant::now();
    let exit_ok = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) => {
                if started.elapsed() >= STOP_CLI_WAIT_BUDGET {
                    let _ = child.kill();
                    let _ = child.wait();
                    break false;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };

    let stdout_str = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if !exit_ok || stdout_str.trim().is_empty() {
        return Ok(());
    }

    let Ok((email, pools)) = parse_agy_usage_report(&stdout_str) else {
        return Ok(());
    };
    if pools.is_empty() {
        return Ok(());
    }

    let payload = AgyInboxPayload {
        email,
        plan_tier: None,
        summary: build_summary_from_pools(&pools),
        captured_at: Utc::now().to_rfc3339(),
        pools,
        source: Some("stop_hook".to_string()),
    };

    let inbox_path = resolve_inbox_path(&resolve_data_dir());
    write_atomic_json_fast(&inbox_path, &payload)?;
    Ok(())
}

/// Inspect CLI args before Tauri initialization for `--report-agy-statusline` and `--report-agy-stop`.
pub fn maybe_handle_cli_flag() -> bool {
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            STATUSLINE_FLAG => {
                let _ = run_cli_report_statusline();
                return true;
            }
            STOP_HOOK_FLAG => {
                let _ = run_cli_report_stop();
                return true;
            }
            _ => {}
        }
    }
    false
}

fn find_account_by_email<'a>(state: &'a LocalState, email: &str) -> Option<&'a LocalAccount> {
    state.accounts.iter().find(|a| {
        a.account_key.as_deref().filter(|k| k.contains('@')).or(a.email_hint.as_deref())
            .is_some_and(|k| k.trim().eq_ignore_ascii_case(email))
    })
}

/// Route an incoming `AgyInboxPayload` into `state` & `config` while strictly preventing cross-account mixup:
/// - With `email` (`statusLine`): creates/updates ONLY the exact matching account and binds `active_agy_email` + `agy_bound_account_id`.
/// - Reports without email require an explicit user binding. Otherwise keep them pending.
fn ingest_inbox_into_state(
    state: &mut LocalState,
    config: &mut LocalConfig,
    inbox: &AgyInboxPayload,
    now: DateTime<Utc>,
) -> IngestOutcome {
    let resets = apply_due_resets(state, now);
    let mut state_changed = resets > 0;
    let prev_bound = config.agy_bound_account_id.clone();

    let normalized_email = inbox
        .email
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    if let Some(email) = normalized_email {
        let existing = find_account_by_email(state, &email).cloned();
        let existing_id = existing.as_ref().map(|a| a.id.clone());
        let batch = BatchSyncInput {
            account_key: email.clone(),
            source: inbox.source.clone(),
            account: Some(BatchAccountMetaInput {
                default_name: Some(
                    email
                        .split('@')
                        .next()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&email)
                        .to_string(),
                ),
                email_hint: Some(email.clone()),
                plan_tier: inbox.plan_tier.clone().filter(|_| existing.as_ref().is_none_or(|a| a.plan_tier == "Custom")),
                ..Default::default()
            }),
            sync_status: None,
            sync_error: None,
            pools: inbox.pools.clone(),
        };

        if let Ok(updated) = apply_batch_sync_to_state(state, batch, existing_id.as_deref(), now) {
            state.active_agy_email = Some(email.clone());
            state.agy_verified_id = Some(updated.id.clone());
            if !inbox.pools.is_empty() {
                let at = DateTime::parse_from_rfc3339(&inbox.captured_at)
                    .map(|t| t.with_timezone(&Utc).min(now)).unwrap_or(now);
                state.agy_verified_history.insert(updated.id.clone(), (email.clone(), at));
            }
            if prev_bound.as_ref() != Some(&updated.id) {
                config.agy_binding_confirmed = false;
            }
            config.agy_bound_account_id = Some(updated.id.clone());
            if !inbox.pools.is_empty() {
                state.pending_agy_snapshot = None;
            }
            state_changed = true;

            return IngestOutcome {
                state_changed,
                config_changed: prev_bound != config.agy_bound_account_id,
                updated_account_id: Some(updated.id),
                active_email: Some(email),
                pending_stored: false,
            };
        }

        return IngestOutcome {
            state_changed,
            config_changed: false,
            updated_account_id: None,
            active_email: state.active_agy_email.clone(),
            pending_stored: false,
        };
    }

    // No email in payload (e.g. Stop hook `agy usage --json`): only write if bound to an existing account
    if let Some(bound_id) = config.agy_bound_account_id.clone().filter(|_| config.agy_binding_confirmed) {
        if let Some(bound_acc) = state.accounts.iter().find(|a| a.id == bound_id).cloned() {
            if inbox.pools.is_empty() {
                return IngestOutcome {
                    state_changed,
                    config_changed: false,
                    updated_account_id: None,
                    active_email: state.active_agy_email.clone(),
                    pending_stored: false,
                };
            }

            let key = bound_acc
                .account_key
                .clone()
                .or_else(|| bound_acc.email_hint.clone())
                .unwrap_or_else(|| format!("account:{}", bound_acc.id));

            let batch = BatchSyncInput {
                account_key: key,
                source: Some("stop_hook".to_string()),
                account: None,
                sync_status: Some("synced".to_string()),
                sync_error: None,
                pools: inbox.pools.clone(),
            };

            if let Ok(updated) = apply_batch_sync_to_state(state, batch, Some(&bound_id), now) {
                state.pending_agy_snapshot = None;
                state_changed = true;
                return IngestOutcome {
                    state_changed,
                    config_changed: false,
                    updated_account_id: Some(updated.id),
                    active_email: state.active_agy_email.clone(),
                    pending_stored: false,
                };
            }
        } else {
            // Bound account no longer exists; clear stale binding so it falls back cleanly
            config.agy_bound_account_id = None;
            config.agy_binding_confirmed = false;
        }
    }

    if !inbox.pools.is_empty() {
        state.pending_agy_snapshot = Some(inbox.clone());
        state_changed = true;
    }

    IngestOutcome {
        state_changed,
        config_changed: prev_bound != config.agy_bound_account_id,
        updated_account_id: None,
        active_email: state.active_agy_email.clone(),
        pending_stored: !inbox.pools.is_empty(),
    }
}

fn settings_paths(gemini_dir: &Path) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
    let settings_path = gemini_dir.join("antigravity-cli").join("settings.json");
    let settings_bak = gemini_dir
        .join("antigravity-cli")
        .join("settings.json.quotapilot.bak");
    let hooks_path = gemini_dir.join("config").join("hooks.json");
    let hooks_bak = gemini_dir.join("config").join("hooks.json.quotapilot.bak");
    (settings_path, settings_bak, hooks_path, hooks_bak)
}

fn read_json_object_or_empty(path: &Path) -> std::result::Result<Map<String, Value>, AgyHookError> {
    if !path.exists() {
        return Ok(Map::new());
    }
    let raw = fs::read_to_string(path).map_err(|e| AgyHookError::Io {
        path: path.to_path_buf(),
        reason: e.to_string(),
    })?;
    if raw.trim().is_empty() {
        return Ok(Map::new());
    }
    let val: Value = serde_json::from_str(&raw).map_err(|e| AgyHookError::InvalidJson {
        path: path.to_path_buf(),
        reason: e.to_string(),
    })?;
    match val {
        Value::Object(map) => Ok(map),
        _ => Err(AgyHookError::InvalidJson {
            path: path.to_path_buf(),
            reason: "root JSON value must be an object".to_string(),
        }),
    }
}

fn extract_statusline_command(map: &Map<String, Value>) -> Option<String> {
    let val = map.get("statusLine")?;
    match val {
        Value::Object(obj) => obj
            .get("command")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        _ => None,
    }
}

fn is_quotapilot_statusline_command(cmd: &str) -> bool {
    cmd.contains(STATUSLINE_FLAG)
}

fn extract_command_executable(cmd: &str) -> Option<&str> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        let end = rest.find('"')?;
        let token = rest[..end].trim();
        return if token.is_empty() { None } else { Some(token) };
    }
    if let Some(rest) = trimmed.strip_prefix('\'') {
        let end = rest.find('\'')?;
        let token = rest[..end].trim();
        return if token.is_empty() { None } else { Some(token) };
    }
    trimmed.split_whitespace().next().filter(|s| !s.is_empty())
}

fn normalize_exe_path_for_compare(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = if let Some(rest) = trimmed.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = trimmed.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        trimmed.to_string()
    };

    #[cfg(target_os = "windows")]
    {
        stripped.replace('/', "\\").to_ascii_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        stripped
    }
}

fn command_matches_exe_path(cmd: &str, exe_path: &Path) -> bool {
    let Some(token) = extract_command_executable(cmd) else {
        return false;
    };
    let expected = exe_path.to_string_lossy();
    normalize_exe_path_for_compare(token) == normalize_exe_path_for_compare(&expected)
}

fn extract_quotapilot_stop_commands(hooks_map: &Map<String, Value>) -> Vec<String> {
    hooks_map
        .get(QUOTAPILOT_HOOK_KEY)
        .and_then(|v| v.get("Stop"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|entry| {
                    entry
                        .get("command")
                        .and_then(|c| c.as_str())
                        .map(str::trim)
                        .filter(|s| s.contains(STOP_HOOK_FLAG))
                        .map(ToString::to_string)
                })
                .collect()
        })
        .unwrap_or_default()
}

fn backup_file_if_needed(
    src: &Path,
    bak: &Path,
    already_managed_by_quotapilot: bool,
) -> std::result::Result<(), AgyHookError> {
    if !src.exists() {
        return Ok(());
    }
    if bak.exists() && already_managed_by_quotapilot {
        return Ok(());
    }
    if let Some(parent) = bak.parent() {
        fs::create_dir_all(parent).map_err(|e| AgyHookError::Io {
            path: bak.to_path_buf(),
            reason: e.to_string(),
        })?;
    }
    fs::copy(src, bak).map_err(|e| AgyHookError::Io {
        path: bak.to_path_buf(),
        reason: e.to_string(),
    })?;
    Ok(())
}

pub fn inspect_hooks_status(gemini_dir: &Path, exe_path: &Path) -> AgyHookInspectResult {
    let (settings_path, _, hooks_path, _) = settings_paths(gemini_dir);

    let settings_map = match read_json_object_or_empty(&settings_path) {
        Ok(map) => map,
        Err(err) => {
            return AgyHookInspectResult {
                installed: false,
                conflict_warning: Some(err.to_string()),
            };
        }
    };

    let hooks_map = match read_json_object_or_empty(&hooks_path) {
        Ok(map) => map,
        Err(err) => {
            return AgyHookInspectResult {
                installed: false,
                conflict_warning: Some(err.to_string()),
            };
        }
    };

    let statusline_cmd = extract_statusline_command(&settings_map);
    let mut conflict_warning: Option<String> = None;
    let mut has_stale_path = false;

    let has_our_statusline = match statusline_cmd.as_deref() {
        Some(cmd) if is_quotapilot_statusline_command(cmd) => {
            if command_matches_exe_path(cmd, exe_path) {
                true
            } else {
                has_stale_path = true;
                false
            }
        }
        Some(foreign) => {
            conflict_warning = Some(format!(
                "检测到已有自定义 statusLine: {}（默认保护不覆盖）",
                foreign
            ));
            false
        }
        None => false,
    };

    let stop_cmds = extract_quotapilot_stop_commands(&hooks_map);
    let has_our_stop = if stop_cmds.is_empty() {
        false
    } else if stop_cmds
        .iter()
        .all(|cmd| command_matches_exe_path(cmd, exe_path))
    {
        true
    } else {
        has_stale_path = true;
        false
    };

    if conflict_warning.is_none() && has_stale_path {
        conflict_warning = Some(STALE_HOOK_PATH_WARNING.to_string());
    }

    let installed = has_our_statusline && has_our_stop && conflict_warning.is_none();

    AgyHookInspectResult {
        installed,
        conflict_warning,
    }
}

pub fn install_hooks_in_dir(
    gemini_dir: &Path,
    exe_path: &Path,
    force_replace_statusline: bool,
) -> std::result::Result<(), AgyHookError> {
    let (settings_path, settings_bak, hooks_path, hooks_bak) = settings_paths(gemini_dir);

    let mut settings_map = read_json_object_or_empty(&settings_path)?;
    let mut hooks_map = read_json_object_or_empty(&hooks_path)?;

    if let Some(existing_cmd) = extract_statusline_command(&settings_map) {
        if !is_quotapilot_statusline_command(&existing_cmd) && !force_replace_statusline {
            return Err(AgyHookError::ForeignStatusLineExists(existing_cmd));
        }
    }

    let settings_already_ours = extract_statusline_command(&settings_map)
        .as_deref()
        .map(is_quotapilot_statusline_command)
        .unwrap_or(false);
    let hooks_already_ours = hooks_map.contains_key(QUOTAPILOT_HOOK_KEY);

    backup_file_if_needed(&settings_path, &settings_bak, settings_already_ours)?;
    backup_file_if_needed(&hooks_path, &hooks_bak, hooks_already_ours)?;

    settings_map.insert(
        "statusLine".to_string(),
        json!({
            "type": "command",
            "command": format!("\"{}\" {}", exe_path.display(), STATUSLINE_FLAG),
            "stack_with_default": true
        }),
    );

    hooks_map.insert(
        QUOTAPILOT_HOOK_KEY.to_string(),
        json!({
            "Stop": [
                {
                    "type": "command",
                    "command": format!("\"{}\" {}", exe_path.display(), STOP_HOOK_FLAG),
                    "timeout": STOP_HOOK_TIMEOUT_SECS
                }
            ]
        }),
    );

    write_atomic_json_fast(&settings_path, &Value::Object(settings_map)).map_err(|e| {
        AgyHookError::Io {
            path: settings_path,
            reason: e.to_string(),
        }
    })?;
    write_atomic_json_fast(&hooks_path, &Value::Object(hooks_map)).map_err(|e| {
        AgyHookError::Io {
            path: hooks_path,
            reason: e.to_string(),
        }
    })?;

    Ok(())
}

pub fn uninstall_hooks_in_dir(gemini_dir: &Path) -> std::result::Result<(), AgyHookError> {
    let (settings_path, settings_bak, hooks_path, _) = settings_paths(gemini_dir);

    if settings_path.exists() {
        let mut settings_map = read_json_object_or_empty(&settings_path)?;
        if extract_statusline_command(&settings_map)
            .as_deref()
            .map(is_quotapilot_statusline_command)
            .unwrap_or(false)
        {
            let restored_statusline = if settings_bak.exists() {
                read_json_object_or_empty(&settings_bak)
                    .ok()
                    .and_then(|bak_map| {
                        let cmd = extract_statusline_command(&bak_map)?;
                        if is_quotapilot_statusline_command(&cmd) {
                            None
                        } else {
                            bak_map.get("statusLine").cloned()
                        }
                    })
            } else {
                None
            };

            if let Some(orig) = restored_statusline {
                settings_map.insert("statusLine".to_string(), orig);
            } else {
                settings_map.remove("statusLine");
            }

            write_atomic_json_fast(&settings_path, &Value::Object(settings_map)).map_err(|e| {
                AgyHookError::Io {
                    path: settings_path,
                    reason: e.to_string(),
                }
            })?;
        }
    }

    if hooks_path.exists() {
        let mut hooks_map = read_json_object_or_empty(&hooks_path)?;
        if hooks_map.remove(QUOTAPILOT_HOOK_KEY).is_some() {
            write_atomic_json_fast(&hooks_path, &Value::Object(hooks_map)).map_err(|e| {
                AgyHookError::Io {
                    path: hooks_path,
                    reason: e.to_string(),
                }
            })?;
        }
    }

    Ok(())
}

pub fn inspect_current_hooks_status() -> AgyHookInspectResult {
    inspect_hooks_status(&resolve_gemini_dir(), &resolve_current_exe_path())
}

fn read_inbox_raw_with_retry(inbox_path: &Path) -> Option<String> {
    for attempt in 0..2 {
        match fs::read_to_string(inbox_path) {
            Ok(raw) => {
                if !raw.trim().is_empty() {
                    return Some(raw);
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return None,
            Err(_) => {}
        }
        if attempt == 0 {
            std::thread::sleep(Duration::from_millis(15));
        }
    }
    None
}

fn compute_inbox_digest(raw: &str) -> String {
    let normalized = raw.trim();
    // 128-bit FNV-1a + length for deterministic, dependency-free cross-restart deduplication
    let mut hash: u128 = 0x6c62272e07bb0142_62b821756295c58d;
    const PRIME: u128 = 0x0000000001000000_000000000000013b;
    for byte in normalized.as_bytes() {
        hash ^= *byte as u128;
        hash = hash.wrapping_mul(PRIME);
    }
    format!("fnv1a128:{:032x}:{}", hash, normalized.len())
}

pub fn ingest_inbox_file_into_store(
    inbox_path: &Path,
    store: &mut AppStore,
    tracker: &InboxTracker,
    now: DateTime<Utc>,
) -> Option<IngestOutcome> {
    let raw = read_inbox_raw_with_retry(inbox_path)?;

    {
        let guard = tracker.last_raw.lock().unwrap_or_else(|e| e.into_inner());
        if guard.as_deref() == Some(raw.as_str()) {
            return None;
        }
    }

    let digest = compute_inbox_digest(&raw);
    if store.state.last_ingested_inbox_digest.as_deref() == Some(digest.as_str()) {
        let mut guard = tracker.last_raw.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(raw);
        return None;
    }

    let Ok(inbox) = serde_json::from_str::<AgyInboxPayload>(&raw) else {
        return None;
    };

    if !matches!(inbox.source.as_deref(), Some("statusline" | "stop_hook")) {
        return None;
    }
    let outcome = ingest_inbox_into_state(&mut store.state, &mut store.config, &inbox, now);
    let ingested_payload = outcome.updated_account_id.is_some() || outcome.pending_stored;
    if ingested_payload
        && store.state.last_ingested_inbox_digest.as_deref() != Some(digest.as_str())
    {
        store.state.last_ingested_inbox_digest = Some(digest);
    }

    if outcome.state_changed || ingested_payload {
        let _ = store.save_atomic();
    }
    if outcome.config_changed {
        let _ = store.save_config_atomic();
    }

    {
        let mut guard = tracker.last_raw.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(raw);
    }

    Some(outcome)
}

pub fn ingest_inbox_on_boot(store: &mut AppStore, tracker: &InboxTracker) -> bool {
    let inbox_path = resolve_inbox_path(&store.data_dir);
    ingest_inbox_file_into_store(&inbox_path, store, tracker, Utc::now())
        .map(|o| o.state_changed || o.config_changed)
        .unwrap_or(false)
}

pub fn spawn_inbox_watcher(app: AppHandle, tracker: InboxTracker) {
    let data_dir = app
        .try_state::<AppState>()
        .and_then(|st| st.store.lock().ok().map(|s| s.data_dir.clone()))
        .unwrap_or_else(resolve_data_dir);

    let inbox_path = resolve_inbox_path(&data_dir);
    let _ = fs::create_dir_all(&data_dir);

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
    let watcher_res = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else {
            return;
        };
        if matches!(event.kind, EventKind::Access(_) | EventKind::Remove(_)) {
            return;
        }
        let touches_inbox = event
            .paths
            .iter()
            .any(|p| p.file_name() == Some(OsStr::new(AGY_INBOX_FILENAME)));
        if touches_inbox {
            let _ = tx.send(());
        }
    });

    let Ok(mut watcher) = watcher_res else {
        return;
    };
    if watcher.watch(&data_dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }

    tauri::async_runtime::spawn(async move {
        let _keep_watcher_alive = watcher;

        while rx.recv().await.is_some() {
            tokio::time::sleep(Duration::from_millis(25)).await;
            while rx.try_recv().is_ok() {}

            let Some(state) = app.try_state::<AppState>() else {
                break;
            };

            let (changed, snap_to_broadcast) = {
                let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
                let syncing = state
                    .cloud_sync_in_flight
                    .load(std::sync::atomic::Ordering::Relaxed);
                let collector_status = state.collector.snapshot_state();
                let Ok(mut store) = state.store.lock() else {
                    continue;
                };
                if let Some(outcome) =
                    ingest_inbox_file_into_store(&inbox_path, &mut store, &tracker, Utc::now())
                {
                    if outcome.state_changed || outcome.config_changed {
                        let snap =
                            build_snapshot(&mut store, &collector_status, pinned, syncing).ok();
                        (true, snap)
                    } else {
                        (false, None)
                    }
                } else {
                    (false, None)
                }
            };

            if let Some(snap) = snap_to_broadcast {
                broadcast_snapshot(&app, &snap);
            }
            if changed {
                schedule_cloud_sync(&state);
            }
        }
    });
}

#[tauri::command]
pub fn install_agy_hooks(
    app: AppHandle,
    state: State<'_, AppState>,
    force_replace: Option<bool>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let gemini_dir = resolve_gemini_dir();
    let exe_path = resolve_current_exe_path();
    install_hooks_in_dir(&gemini_dir, &exe_path, force_replace.unwrap_or(false))
        .map_err(|e| e.to_string())?;

    let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
    let syncing = state
        .cloud_sync_in_flight
        .load(std::sync::atomic::Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn uninstall_agy_hooks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let gemini_dir = resolve_gemini_dir();
    uninstall_hooks_in_dir(&gemini_dir).map_err(|e| e.to_string())?;

    let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
    let syncing = state
        .cloud_sync_in_flight
        .load(std::sync::atomic::Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn bind_pending_agy_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let target_id = account_id.trim().to_string();
    if target_id.is_empty() {
        return Err("请选择要绑定的账号".to_string());
    }

    let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
    let syncing = state
        .cloud_sync_in_flight
        .load(std::sync::atomic::Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let now = Utc::now();
        apply_due_resets(&mut store.state, now);

        let Some(target_acc) = store
            .state
            .accounts
            .iter()
            .find(|a| a.id == target_id)
            .cloned()
        else {
            return Err(format!("账号不存在: {}", target_id));
        };

        store.config.agy_bound_account_id = Some(target_id.clone());
        store.config.agy_binding_confirmed = true;
        store
            .save_config_atomic()
            .map_err(|e| format!("保存 AGY 绑定配置失败: {}", e))?;

        store.state.active_agy_email = None;

        if let Some(pending) = store.state.pending_agy_snapshot.take() {
            if !pending.pools.is_empty() {
                let key = target_acc
                    .account_key
                    .clone()
                    .or_else(|| target_acc.email_hint.clone())
                    .unwrap_or_else(|| format!("account:{}", target_acc.id));

                let batch = BatchSyncInput {
                    account_key: key,
                    source: Some("stop_hook".to_string()),
                    account: None,
                    sync_status: Some("synced".to_string()),
                    sync_error: None,
                    pools: pending.pools,
                };
                apply_batch_sync_to_state(&mut store.state, batch, Some(&target_id), now)
                    .map_err(|e| format!("绑定 AGY 快照失败: {}", e))?;
            }
        }

        store
            .save_atomic()
            .map_err(|e| format!("保存 AGY 绑定状态失败: {}", e))?;

        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };

    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
pub fn get_agy_bridge_status(
    state: State<'_, AppState>,
) -> std::result::Result<AgyBridgeStatus, String> {
    let mut store = state
        .store
        .lock()
        .map_err(|_| "状态锁已损坏".to_string())?;
    store
        .read_state_with_resets(Utc::now())
        .map_err(|e| format!("读取本地状态失败: {}", e))?;

    let inspect = inspect_current_hooks_status();
    let has_pending = store.state.pending_agy_snapshot.is_some();
    let pending_summary = store
        .state
        .pending_agy_snapshot
        .as_ref()
        .and_then(|s| s.summary.clone());
    let active_email = store.state.active_agy_email.clone().filter(|_| store.agy_poll_error.is_none()).or_else(|| {
        store
            .state
            .pending_agy_snapshot
            .as_ref()
            .and_then(|s| s.email.clone())
    });

    Ok(AgyBridgeStatus {
        agy_hooks_installed: inspect.installed,
        agy_active_email: active_email,
        agy_bound_account_id: store.config.agy_bound_account_id.clone(),
        has_pending_agy_snapshot: has_pending,
        pending_agy_summary: pending_summary,
        agy_conflict_warning: inspect.conflict_warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{LocalAccount, LocalPool};
    use chrono::TimeZone;
    use serde_json::json;
    use tempfile::tempdir;

    fn sample_agy_pool(account_id: &str, pct: f64) -> LocalPool {
        LocalPool {
            id: format!("pool-ag-{}", account_id),
            account_id: account_id.to_string(),
            category: "antigravity".to_string(),
            layer: "core".to_string(),
            enabled: true,
            name: "Antigravity · Gemini 5h".to_string(),
            pool_key: "ag_gemini".to_string(),
            mode: "status".to_string(),
            status: Some("half".to_string()),
            percentage: Some(pct),
            remaining_value: None,
            total_value: None,
            unit: None,
            quick_step: None,
            quick_step_secondary: None,
            reset_type: "rolling_cooldown".to_string(),
            cooldown_hours: Some(5.0),
            daily_reset_time: None,
            reset_day_of_month: None,
            window_hours: Some(5.0),
            window_label: Some("5h".to_string()),
            next_reset_at: None,
            alert_days_before_reset: 0,
            alert_dismissed_cycle: None,
            sort_order: 0,
            last_updated_by: "api".to_string(),
            updated_at: "2026-12-10T00:00:00Z".to_string(),
        }
    }

    fn sample_account(id: &str, email: &str, agy_pct: f64) -> LocalAccount {
        LocalAccount {
            id: id.to_string(),
            account_key: Some(email.to_lowercase()),
            name: email.split('@').next().unwrap_or("Account").to_string(),
            email_hint: Some(email.to_lowercase()),
            chrome_profile: None,
            color_tag: "#06B6D4".to_string(),
            plan_tier: "AI Pro".to_string(),
            ecosystem_tags: vec![],
            billing_day: None,
            renewal_date: None,
            expiry_date: None,
            monthly_cost: None,
            currency: Some("USD".to_string()),
            billing_provider: None,
            billing_alert_dismissed_cycle: None,
            last_synced_at: Some("2026-12-10T00:00:00Z".to_string()),
            sync_status: "synced".to_string(),
            last_sync_error: None,
            sort_order: 0,
            created_at: "2026-12-10T00:00:00Z".to_string(),
            updated_at: "2026-12-10T00:00:00Z".to_string(),
            pools: vec![sample_agy_pool(id, agy_pct)],
        }
    }

    #[test]
    fn test_parse_statusline_payload_maps_email_tier_and_4_buckets() {
        let raw = json!({
            "email": "Dev@Gmail.com ",
            "plan_tier": "Pro",
            "quota": {
                "gemini-5h": {
                    "remaining_fraction": 0.86,
                    "reset_time": "2026-12-12T05:00:00Z"
                },
                "gemini-weekly": {
                    "remaining_fraction": 0.61,
                    "reset_time": "2026-12-18T00:00:00Z"
                },
                "3p-5h": {
                    "remaining_fraction": 1.0,
                    "reset_time": "1970-01-01T00:00:00Z"
                },
                "3p-weekly": {
                    "remaining_fraction": 0.42,
                    "reset_in_seconds": 7200
                }
            }
        })
        .to_string();

        let parsed = parse_statusline_payload(&raw).unwrap();
        assert_eq!(parsed.email.as_deref(), Some("dev@gmail.com"));
        assert_eq!(parsed.plan_tier.as_deref(), Some("AI Pro"));
        assert_eq!(parsed.source.as_deref(), Some("statusline"));
        assert_eq!(parsed.pools.len(), 4);

        let gemini_5h = parsed
            .pools
            .iter()
            .find(|p| p.pool_key == "ag_gemini")
            .unwrap();
        assert_eq!(gemini_5h.percentage, Some(86.0));
        assert_eq!(gemini_5h.category.as_deref(), Some("antigravity"));
        assert_eq!(gemini_5h.layer.as_deref(), Some("core"));
        assert!(gemini_5h
            .next_reset_at
            .as_ref()
            .and_then(|o| o.as_ref())
            .is_some());

        let claude_5h = parsed
            .pools
            .iter()
            .find(|p| p.pool_key == "ag_claude")
            .unwrap();
        assert_eq!(claude_5h.percentage, Some(100.0));
        assert_eq!(claude_5h.next_reset_at, Some(None));

        let claude_weekly = parsed
            .pools
            .iter()
            .find(|p| p.pool_key == "ag_claude_weekly")
            .unwrap();
        assert_eq!(claude_weekly.percentage, Some(42.0));
        assert!(claude_weekly
            .next_reset_at
            .as_ref()
            .and_then(|o| o.as_ref())
            .is_some());

        // Gracefully rejects empty or malformed payloads without panicking
        assert!(parse_statusline_payload("").is_err());
        assert!(parse_statusline_payload("{not-json").is_err());
        assert!(parse_statusline_payload("{}").is_err());
    }

    #[test]
    fn test_parse_agy_usage_treats_1970_sentinel_as_none() {
        let raw = json!({
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {
                                    "id": "gemini-5h",
                                    "remaining_fraction": 0.94,
                                    "reset_time": "2026-12-12T04:00:00Z"
                                },
                                {
                                    "id": "gemini-weekly",
                                    "remaining_fraction": 0.63,
                                    "reset_time": "1971-01-01T00:00:00Z"
                                }
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-5h",
                                    "remaining_fraction": 1.0,
                                    "reset_time": "1970-01-01T00:00:00Z"
                                },
                                {
                                    "id": "3p-weekly",
                                    "remaining_fraction": 0.55,
                                    "reset_time": "2026-12-16T08:00:00Z"
                                }
                            ]
                        }
                    ]
                }
            }
        })
        .to_string();

        let pools = parse_agy_usage_json(&raw).unwrap();
        assert_eq!(pools.len(), 4);

        let ag_claude = pools.iter().find(|p| p.pool_key == "ag_claude").unwrap();
        assert_eq!(ag_claude.percentage, Some(100.0));
        assert_eq!(ag_claude.next_reset_at, Some(None));

        let ag_gemini_weekly = pools
            .iter()
            .find(|p| p.pool_key == "ag_gemini_weekly")
            .unwrap();
        assert_eq!(ag_gemini_weekly.next_reset_at, Some(None));

        let ag_gemini = pools.iter().find(|p| p.pool_key == "ag_gemini").unwrap();
        assert_eq!(ag_gemini.percentage, Some(94.0));
        assert!(ag_gemini
            .next_reset_at
            .as_ref()
            .and_then(|o| o.as_ref())
            .is_some());
    }

    #[test]
    fn test_install_refuses_foreign_statusline_without_force_and_preserves_other_keys() {
        let dir = tempdir().unwrap();
        let gemini_dir = dir.path().join(".gemini");
        let exe_path = PathBuf::from(r"C:\Program Files\QuotaPilot\quotapilot.exe");

        let settings_path = gemini_dir.join("antigravity-cli").join("settings.json");
        let hooks_path = gemini_dir.join("config").join("hooks.json");
        std::fs::create_dir_all(settings_path.parent().unwrap()).unwrap();
        std::fs::create_dir_all(hooks_path.parent().unwrap()).unwrap();

        let initial_settings = json!({
            "theme": "aurora",
            "statusLine": {
                "type": "command",
                "command": "python custom_status.py"
            }
        });
        let initial_hooks = json!({
            "other-plugin": {
                "PreToolUse": [{ "type": "command", "command": "echo keep-me" }]
            }
        });

        std::fs::write(
            &settings_path,
            serde_json::to_string_pretty(&initial_settings).unwrap(),
        )
        .unwrap();
        std::fs::write(
            &hooks_path,
            serde_json::to_string_pretty(&initial_hooks).unwrap(),
        )
        .unwrap();

        let pre_inspect = inspect_hooks_status(&gemini_dir, &exe_path);
        assert!(!pre_inspect.installed);
        assert!(pre_inspect.conflict_warning.is_some());

        // Refuses silent overwrite without force
        let err = install_hooks_in_dir(&gemini_dir, &exe_path, false).unwrap_err();
        assert!(matches!(err, AgyHookError::ForeignStatusLineExists(_)));
        let after_refuse: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(after_refuse, initial_settings);

        // Force replace installs cleanly and leaves .quotapilot.bak backups
        install_hooks_in_dir(&gemini_dir, &exe_path, true).unwrap();

        let settings_bak = gemini_dir
            .join("antigravity-cli")
            .join("settings.json.quotapilot.bak");
        let hooks_bak = gemini_dir.join("config").join("hooks.json.quotapilot.bak");
        assert!(settings_bak.exists());
        assert!(hooks_bak.exists());

        let installed_settings: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(installed_settings["theme"], "aurora");
        assert_eq!(installed_settings["statusLine"]["type"], "command");
        assert_eq!(
            installed_settings["statusLine"]["stack_with_default"],
            true
        );
        assert!(installed_settings["statusLine"]["command"]
            .as_str()
            .unwrap()
            .contains("--report-agy-statusline"));

        let installed_hooks: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&hooks_path).unwrap()).unwrap();
        assert_eq!(installed_hooks["other-plugin"], initial_hooks["other-plugin"]);
        assert!(installed_hooks["quotapilot-agy-sync"]["Stop"][0]["command"]
            .as_str()
            .unwrap()
            .contains("--report-agy-stop"));
        assert_eq!(
            installed_hooks["quotapilot-agy-sync"]["Stop"][0]["timeout"],
            15
        );

        let mid_inspect = inspect_hooks_status(&gemini_dir, &exe_path);
        assert!(mid_inspect.installed);
        assert!(mid_inspect.conflict_warning.is_none());

        // Uninstall preserves unrelated keys and .quotapilot.bak backups
        uninstall_hooks_in_dir(&gemini_dir).unwrap();
        assert!(settings_bak.exists());
        assert!(hooks_bak.exists());

        let uninstalled_settings: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(uninstalled_settings["theme"], "aurora");
        assert_eq!(
            uninstalled_settings["statusLine"]["command"],
            "python custom_status.py"
        );

        let uninstalled_hooks: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&hooks_path).unwrap()).unwrap();
        assert_eq!(uninstalled_hooks["other-plugin"], initial_hooks["other-plugin"]);
        assert!(uninstalled_hooks.get("quotapilot-agy-sync").is_none());
    }

    #[test]
    fn test_install_and_uninstall_without_prior_statusline_removes_statusline_and_keeps_backups() {
        let dir = tempdir().unwrap();
        let gemini_dir = dir.path().join(".gemini");
        let exe_path = PathBuf::from("/Applications/QuotaPilot.app/Contents/MacOS/QuotaPilot");

        let settings_path = gemini_dir.join("antigravity-cli").join("settings.json");
        let hooks_path = gemini_dir.join("config").join("hooks.json");
        std::fs::create_dir_all(settings_path.parent().unwrap()).unwrap();
        std::fs::create_dir_all(hooks_path.parent().unwrap()).unwrap();

        std::fs::write(&settings_path, r#"{"compact": true}"#).unwrap();
        std::fs::write(&hooks_path, r#"{"user-hook": {"Start": []}}"#).unwrap();

        install_hooks_in_dir(&gemini_dir, &exe_path, false).unwrap();
        assert!(inspect_hooks_status(&gemini_dir, &exe_path).installed);

        uninstall_hooks_in_dir(&gemini_dir).unwrap();
        assert!(!inspect_hooks_status(&gemini_dir, &exe_path).installed);

        let after_settings: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(after_settings["compact"], true);
        assert!(after_settings.get("statusLine").is_none());

        let after_hooks: Value =
            serde_json::from_str(&std::fs::read_to_string(&hooks_path).unwrap()).unwrap();
        assert_eq!(after_hooks["user-hook"], json!({"Start": []}));
        assert!(after_hooks.get("quotapilot-agy-sync").is_none());

        assert!(gemini_dir
            .join("antigravity-cli")
            .join("settings.json.quotapilot.bak")
            .exists());
        assert!(gemini_dir
            .join("config")
            .join("hooks.json.quotapilot.bak")
            .exists());
    }

    #[test]
    fn stop_report_preserves_its_own_identity_and_skips_missing_values() {
        let (email, pools) = parse_agy_usage_report(r#"{"command":{"data":{"email":"B@X.org","groups":[
            {"buckets":[{"id":"gemini-5h"},{"id":"gemini-weekly","remaining_fraction":0.0}]}]}}}"#).unwrap();
        assert_eq!(email.as_deref(), Some("b@x.org"));
        assert_eq!(pools.len(), 1);
        assert_eq!(pools[0].percentage, Some(0.0));
        assert!(parse_agy_usage_report(r#"{"email":"a@x.org","command":{"data":{"email":"b@x.org"}}}"#).is_err());
    }

    #[test]
    fn poll_identifies_cli_account_without_trusting_a_manual_binding() {
        let raw=r#"{"command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":0.72}]}]}}}"#;
        let status="Signed in as User@example.org (Google OAuth).";
        let credit=r#"{"status":"SUCCESS","command":{"name":"credits","data":{"remaining_credits":0}}}"#;
        let report=verified_poll(status,raw,Some(credit),status).unwrap().0;
        assert_eq!(report.email.as_deref(),Some("user@example.org"));
        assert_eq!(report.pools[0].percentage,Some(72.0));
        assert_eq!(report.pools[1].remaining_value,Some(0.0));
        assert!(verified_poll(status,raw,None,"Signed in as other@example.org (Google OAuth).").is_err());
        assert!(verified_poll("Signed out",raw,None,"Signed out").is_err());
        assert!(verified_poll(status,&raw.replacen("{",r#"{"email":"wrong@example.org","#,1),None,status).is_err());
        assert_eq!(verified_poll(status,raw,Some("{}"),status).unwrap().0.pools.len(),1);
    }

    #[test]
    fn agy_updates_only_its_own_quota_and_never_repairs_a_google_login() {
        let now = Utc.with_ymd_and_hms(2026, 12, 13, 1, 0, 0).unwrap();
        let mut state = LocalState::default();
        let mut config = LocalConfig::default();
        let google = sample_account("a", "a@example.org", 98.0);
        let mut ag = sample_account("b", "b@example.org", 45.0);
        ag.sync_status = "needs_login".into();
        ag.last_sync_error = Some("Google login expired".into());
        ag.last_synced_at = None;
        state.accounts = vec![google.clone(), ag];
        let report = parse_statusline_payload(&json!({
            "email": "b@example.org",
            "quota": {"gemini-5h":{"remaining_fraction": 0.23}}
        }).to_string()).unwrap();
        ingest_inbox_into_state(&mut state, &mut config, &report, now);
        assert_eq!(state.accounts[0], google);
        assert_eq!(state.accounts[1].pools[0].percentage, Some(23.0));
        assert_eq!(state.accounts[1].sync_status, "needs_login");
        assert_eq!(state.accounts[1].last_sync_error.as_deref(), Some("Google login expired"));
        assert_eq!(state.accounts[1].last_synced_at, None);
    }

    #[test]
    fn failed_cli_response_cannot_refresh_an_old_quota() {
        let login = "Signed in as b@example.org";
        let stale = r#"{"status":"ERROR","command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":1}]}]}}}"#;
        assert!(verified_poll(login, stale, None, login).is_err());
    }

    #[test]
    fn other_polls_cannot_take_over_local_state_or_reverse_a_later_zero() {
        let now = Utc.with_ymd_and_hms(2026, 12, 13, 2, 0, 0).unwrap();
        let mut state = LocalState::default();
        let mut config = LocalConfig::default();
        let mut b = sample_account("b", "b@example.org", 75.0);
        b.account_key = Some("account:b".into());
        b.plan_tier = "Custom".into();
        b.monthly_cost = Some(12.0);
        b.billing_day = Some(9);
        b.sync_status = "needs_login".into();
        b.last_sync_error = Some("expired".into());
        let mut web = sample_agy_pool("b", 81.0);
        web.id = "web".into();
        web.pool_key = "gemini_web".into();
        web.category = "gemini".into();
        b.pools.push(web.clone());
        state.accounts = vec![sample_account("a", "a@example.org", 52.0), b.clone()];
        let local_login = "Signed in as a@example.org";
        let local = verified_poll(local_login,
            r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":0.52}]}]}}}"#,
            None, local_login).unwrap();
        ingest_poll(&mut state, PollOrigin::Local(&mut config), local, now).unwrap();
        assert_eq!(state.agy_verified_id.as_deref(), Some("a"));
        assert_eq!(config.agy_bound_account_id.as_deref(), Some("a"));
        state.last_gemini_web_id = Some("b".into());
        config.agy_binding_confirmed = true;
        state.pending_agy_snapshot =
            Some(parse_statusline_payload(r#"{"quota":{"gemini-5h":{"remaining_fraction":0.44}}}"#).unwrap());
        let initial = state.clone();
        let initial_config = config.clone();

        let submit = |state: &mut LocalState, expected: &str, who: &str, at: i64, value: f64| {
            let login = format!("Signed in as {who}@example.org");
            let raw = json!({"status":"SUCCESS","command":{"name":"usage","data":{
                "groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":value}]}]
            }}})
            .to_string();
            let mut report = verified_poll(&login, &raw, None, &login)?;
            report.0.captured_at = (now + chrono::Duration::seconds(at)).to_rfc3339();
            ingest_poll(
                state,
                PollOrigin::Other { expected_email: expected },
                report,
                now + chrono::Duration::seconds(60),
            )
        };
        submit(&mut state, "c@example.org", "c", 10, 0.3).unwrap();
        submit(&mut state, "B@example.org", "b", 20, 0.0).unwrap();
        let saved = state.clone();
        submit(&mut state, "b@example.org", "b", 20, 0.0).unwrap();
        submit(&mut state, "b@example.org", "b", 15, 0.9).unwrap();
        assert_eq!(state, saved);
        assert!(submit(&mut state, "b@example.org", "a", 30, 0.8).is_err());
        assert!(verified_poll("Signed out", "{}", None, "Signed out").is_err());
        let raw = r#"{"command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":0.2}]}]}}}"#;
        let wrong = r#"{"status":"SUCCESS","command":{"name":"credits","data":{"email":"c@example.org","remaining_credits":0}}}"#;
        assert!(verified_poll(local_login, raw, Some(wrong), local_login).is_err());
        assert_eq!(state, saved);
        submit(&mut state, "c@example.org", "c", 40, 0.6).unwrap();
        assert_eq!(state.accounts.len(), 3);
        assert_eq!(state.accounts[0], initial.accounts[0]);
        let updated = &state.accounts[1];
        assert_eq!(updated.account_key, b.account_key);
        assert_eq!(updated.pools.len(), 2);
        assert_eq!(updated.pools[0].percentage, Some(0.0));
        assert_eq!(updated.pools[1], web);
        assert_eq!(updated.plan_tier, b.plan_tier);
        assert_eq!(updated.monthly_cost, b.monthly_cost);
        assert_eq!(updated.billing_day, b.billing_day);
        assert_eq!(updated.sync_status, b.sync_status);
        assert_eq!(updated.last_synced_at, b.last_synced_at);
        assert_eq!(updated.last_sync_error, b.last_sync_error);
        assert_eq!(state.accounts[2].pools[0].percentage, Some(60.0));
        assert_eq!(state.agy_verified_history.len(), 3);
        assert_eq!(state.active_agy_email, initial.active_agy_email);
        assert_eq!(state.agy_verified_id, initial.agy_verified_id);
        assert_eq!(state.last_gemini_web_id, initial.last_gemini_web_id);
        assert_eq!(state.pending_agy_snapshot, initial.pending_agy_snapshot);
        assert_eq!(config, initial_config);
    }

    #[test]
    fn local_switch_retains_verified_cards_and_never_relabels_on_failure() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let mut ids = Vec::new();
        for (name, fraction) in [("a", 0.0), ("b", 0.6)] {
            let login = format!("Signed in as {name}@example.org");
            let usage = json!({"status":"SUCCESS","command":{"name":"usage","data":{
                "groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":fraction}]}]
            }}}).to_string();
            let report = verified_poll(&login, &usage, None, &login).unwrap();
            let outcome = ingest_poll(&mut store.state, PollOrigin::Local(&mut store.config), report, Utc::now()).unwrap();
            ids.push(outcome.updated_account_id.unwrap());
        }
        store.save_atomic().unwrap();
        let runtime = crate::cdp_collector::CollectorRuntime::new().snapshot_state();
        let snap = build_snapshot(&mut store, &runtime, false, false).unwrap();
        assert_eq!(snap.bridge_status.agy_verified_ids, ids);
        assert_eq!(snap.bridge_status.agy_verified_id.as_ref(), Some(&ids[1]));
        assert_eq!(snap.accounts[0].pools[0].percentage, Some(0.0));
        let mut reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(reloaded.state.agy_verified_id.is_none());
        assert!(reloaded.state.active_agy_email.is_none());
        assert_eq!(snap.bridge_status.agy_checked_at.len(), 2);
        reloaded.agy_poll_error = Some("offline".into());
        let snap = build_snapshot(&mut reloaded, &runtime, false, false).unwrap();
        assert_eq!(snap.bridge_status.agy_verified_ids, ids);
        assert!(snap.bridge_status.agy_verified_id.is_none());
        assert!(snap.bridge_status.agy_active_email.is_none());
    }

    #[test]
    fn other_verification_survives_reload_without_marking_a_local_client() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let login = "Signed in as b@example.org";
        let usage = r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":0}]}]}}}"#;
        let report = verified_poll(login, usage, None, login).unwrap();
        let outcome = ingest_poll(
            &mut store.state,
            PollOrigin::Other { expected_email: "b@example.org" },
            report,
            Utc::now(),
        )
        .unwrap();
        let id = outcome.updated_account_id.unwrap();
        assert!(!outcome.config_changed);
        store.save_atomic().unwrap();

        let mut reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        reloaded.agy_poll_error = Some("offline".into());
        let runtime = crate::cdp_collector::CollectorRuntime::new().snapshot_state();
        let snapshot = build_snapshot(&mut reloaded, &runtime, false, false).unwrap();
        assert_eq!(snapshot.bridge_status.agy_verified_ids, vec![id.clone()]);
        assert!(snapshot.bridge_status.agy_verified_id.is_none());
        assert!(snapshot.bridge_status.agy_active_email.is_none());
        assert!(snapshot.bridge_status.agy_bound_account_id.is_none());
        assert_eq!(snapshot.accounts[0].pools[0].percentage, Some(0.0));
        reloaded.delete_account(&id).unwrap();
        assert!(reloaded.state.agy_verified_history.is_empty());
    }

    #[test]
    fn poll_payload_cannot_enter_through_the_local_hook_file() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let path = resolve_inbox_path(dir.path());
        let mut payload = parse_statusline_payload(
            r#"{"email":"b@example.org","quota":{"gemini-5h":{"remaining_fraction":0}}}"#,
        )
        .unwrap();
        payload.source = Some("agy_cli".into());
        write_atomic_json_fast(&path, &payload).unwrap();
        let before = store.state.clone();
        assert!(ingest_inbox_file_into_store(&path, &mut store, &InboxTracker::new(), Utc::now()).is_none());
        assert_eq!(store.state, before);
    }

    #[test]
    fn test_anti_mixup_routing() {
        let now = Utc.with_ymd_and_hms(2026, 12, 12, 1, 0, 0).unwrap();
        let mut state = LocalState::default();
        let mut config = LocalConfig::default();

        state
            .accounts
            .push(sample_account("acc-alpha", "alpha@gmail.com", 50.0));

        // 1. Stop hook without email & without agy_bound_account_id -> stores pending_agy_snapshot, leaves acc-alpha untouched
        let stop_raw = json!({
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [{
                        "name": "Gemini",
                        "buckets": [{
                            "id": "gemini-5h",
                            "remaining_fraction": 0.25,
                            "reset_time": "2026-12-12T06:00:00Z"
                        }]
                    }]
                }
            }
        })
        .to_string();
        let stop_pools = parse_agy_usage_json(&stop_raw).unwrap();
        let stop_inbox_1 = AgyInboxPayload {
            email: None,
            plan_tier: None,
            summary: Some("Gemini 5h 25%".to_string()),
            captured_at: now.to_rfc3339(),
            pools: stop_pools,
            source: Some("stop_hook".to_string()),
        };

        let out1 = ingest_inbox_into_state(&mut state, &mut config, &stop_inbox_1, now);
        assert!(out1.pending_stored);
        assert!(state.pending_agy_snapshot.is_some());
        assert_eq!(state.accounts.len(), 1);
        assert_eq!(state.accounts[0].pools[0].percentage, Some(50.0));
        assert_eq!(state.active_agy_email, None);

        // 2. statusLine with email "dev@gmail.com" -> creates exact matching account, updates active_agy_email & agy_bound_account_id, leaves acc-alpha untouched
        let sl_raw = json!({
            "email": "dev@gmail.com",
            "plan_tier": "Pro",
            "quota": {
                "gemini-5h": {
                    "remaining_fraction": 0.86,
                    "reset_time": "2026-12-12T06:00:00Z"
                }
            }
        })
        .to_string();
        let sl_inbox = parse_statusline_payload(&sl_raw).unwrap();
        let out2 = ingest_inbox_into_state(&mut state, &mut config, &sl_inbox, now);
        assert!(!out2.pending_stored);
        assert!(state.pending_agy_snapshot.is_none());
        assert_eq!(state.accounts.len(), 2);
        assert_eq!(state.active_agy_email.as_deref(), Some("dev@gmail.com"));

        let dev_acc = state
            .accounts
            .iter()
            .find(|a| a.account_key.as_deref() == Some("dev@gmail.com"))
            .unwrap();
        assert_eq!(
            config.agy_bound_account_id.as_deref(),
            Some(dev_acc.id.as_str())
        );
        assert_eq!(dev_acc.plan_tier, "AI Pro");
        assert_eq!(dev_acc.pools[0].percentage, Some(86.0));

        let alpha_acc = state
            .accounts
            .iter()
            .find(|a| a.id == "acc-alpha")
            .unwrap();
        assert_eq!(alpha_acc.pools[0].percentage, Some(50.0));

        // 3. A previous report alone does not prove the identity of a new email-less report.
        let stop_inbox_2 = AgyInboxPayload {
            email: None,
            plan_tier: None,
            summary: Some("Gemini 5h 72%".to_string()),
            captured_at: (now + chrono::Duration::seconds(10)).to_rfc3339(),
            pools: parse_agy_usage_json(
                &json!({
                    "command": { "data": { "groups": [{ "buckets": [{
                        "id": "gemini-5h",
                        "remaining_fraction": 0.72,
                        "reset_time": "2026-12-12T06:00:00Z"
                    }]}]}}
                })
                .to_string(),
            )
            .unwrap(),
            source: Some("stop_hook".to_string()),
        };

        let pending = ingest_inbox_into_state(&mut state, &mut config, &stop_inbox_2, now);
        assert!(pending.pending_stored);
        assert_eq!(state.accounts[1].pools[0].percentage, Some(86.0));
        config.agy_binding_confirmed = true;
        let out3 = ingest_inbox_into_state(&mut state, &mut config, &stop_inbox_2, now);
        assert!(!out3.pending_stored);
        assert_eq!(
            out3.updated_account_id.as_deref(),
            config.agy_bound_account_id.as_deref()
        );

        let dev_acc_after = state
            .accounts
            .iter()
            .find(|a| a.account_key.as_deref() == Some("dev@gmail.com"))
            .unwrap();
        assert_eq!(dev_acc_after.pools[0].percentage, Some(72.0));

        let alpha_acc_after = state
            .accounts
            .iter()
            .find(|a| a.id == "acc-alpha")
            .unwrap();
        assert_eq!(alpha_acc_after.pools[0].percentage, Some(50.0));
    }

    #[test]
    fn test_inbox_boot_ingest_and_deduplication() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let tracker = InboxTracker::new();

        let statusline_json = json!({
            "email": "studio@gmail.com",
            "plan_tier": "Ultra",
            "quota": {
                "gemini-5h": {
                    "remaining_fraction": 0.77,
                    "reset_time": "1970-01-01T00:00:00Z"
                }
            }
        })
        .to_string();

        assert!(write_statusline_inbox_from_str(&statusline_json, dir.path()).unwrap());
        assert!(resolve_inbox_path(dir.path()).exists());

        // Malformed payload does not overwrite valid inbox file
        assert!(!write_statusline_inbox_from_str("{bad json", dir.path()).unwrap());

        assert!(ingest_inbox_on_boot(&mut store, &tracker));
        assert_eq!(store.state.accounts.len(), 1);
        assert_eq!(
            store.state.active_agy_email.as_deref(),
            Some("studio@gmail.com")
        );
        assert_eq!(store.state.accounts[0].plan_tier, "AI Ultra");
        assert_eq!(store.state.accounts[0].pools[0].next_reset_at, None);

        // Duplicate read of identical inbox content is skipped cleanly
        assert!(!ingest_inbox_on_boot(&mut store, &tracker));

        // Deleting the bound/active account clears agy_bound_account_id & active_agy_email
        let bound_id = store.config.agy_bound_account_id.clone().unwrap();
        store.delete_account(&bound_id).unwrap();
        assert_eq!(store.config.agy_bound_account_id, None);
        assert_eq!(store.state.active_agy_email, None);
    }

    #[test]
    fn test_restart_does_not_reingest_stale_inbox_or_resurrect_deleted_account() {
        let dir = tempdir().unwrap();
        let inbox_path = resolve_inbox_path(dir.path());
        let t1 = Utc.with_ymd_and_hms(2026, 12, 12, 1, 0, 0).unwrap();
        let t2 = Utc.with_ymd_and_hms(2026, 12, 12, 2, 0, 0).unwrap();

        let statusline_json = json!({
            "email": "studio@gmail.com",
            "plan_tier": "Ultra",
            "quota": {
                "gemini-5h": {
                    "remaining_fraction": 0.77,
                    "reset_time": "2026-12-12T06:00:00Z"
                }
            }
        })
        .to_string();
        assert!(write_statusline_inbox_from_str(&statusline_json, dir.path()).unwrap());

        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let tracker = InboxTracker::new();
        let first_outcome =
            ingest_inbox_file_into_store(&inbox_path, &mut store, &tracker, t1).unwrap();
        assert!(first_outcome.state_changed);
        assert_eq!(store.state.accounts.len(), 1);
        let initial_digest = store
            .state
            .last_ingested_inbox_digest
            .clone()
            .expect("digest should be persisted on ingest");
        let acc_id = store.state.accounts[0].id.clone();

        // Delete the AGY account while the leftover agy-inbox.json remains on disk
        store.delete_account(&acc_id).unwrap();
        assert!(store.state.accounts.is_empty());
        assert_eq!(
            store.state.last_ingested_inbox_digest.as_deref(),
            Some(initial_digest.as_str())
        );
        assert!(inbox_path.exists());

        // Simulate app restart: fresh AppStore from disk and fresh InboxTracker in memory
        let mut reloaded_store = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(
            reloaded_store.state.last_ingested_inbox_digest.as_deref(),
            Some(initial_digest.as_str())
        );
        let fresh_tracker = InboxTracker::new();
        let restart_outcome =
            ingest_inbox_file_into_store(&inbox_path, &mut reloaded_store, &fresh_tracker, t2);
        assert!(
            restart_outcome.is_none(),
            "stale agy-inbox.json must not be re-ingested after restart"
        );
        assert!(
            reloaded_store.state.accounts.is_empty(),
            "deleted AGY account must stay deleted after restart"
        );

        // Importing a backup preserves last_ingested_inbox_digest so stale inbox stays blocked
        let backup_json = json!({
            "schemaVersion": 2,
            "settings": {
                "defaultResetAlertDays": 5,
                "billingAlertDays": 3,
                "expiringSoonHours": 3
            },
            "accounts": []
        })
        .to_string();
        reloaded_store.import_backup_json(&backup_json, t2).unwrap();
        let post_import_store = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(
            post_import_store.state.last_ingested_inbox_digest.as_deref(),
            Some(initial_digest.as_str())
        );

        // A genuinely new stop_hook payload updates last_ingested_inbox_digest (pending_agy_snapshot)
        let stop_payload = AgyInboxPayload {
            email: None,
            plan_tier: None,
            summary: Some("Gemini 5h 60%".to_string()),
            captured_at: t2.to_rfc3339(),
            pools: vec![BatchPoolInput {
                pool_key: "ag_gemini".to_string(),
                category: Some("antigravity".to_string()),
                layer: Some("core".to_string()),
                name: Some("Antigravity · Gemini 5h".to_string()),
                mode: Some("status".to_string()),
                status: None,
                percentage: Some(60.0),
                remaining_value: None,
                total_value: None,
                unit: None,
                quick_step: None,
                quick_step_secondary: None,
                reset_type: Some("rolling_cooldown".to_string()),
                cooldown_hours: Some(5.0),
                daily_reset_time: None,
                reset_day_of_month: None,
                window_hours: Some(5.0),
                window_label: Some("5h".to_string()),
                next_reset_at: Some(None),
            }],
            source: Some("stop_hook".to_string()),
        };
        write_atomic_json_fast(&inbox_path, &stop_payload).unwrap();

        let mut store3 = AppStore::load_from_dir(dir.path()).unwrap();
        let tracker3 = InboxTracker::new();
        let pending_outcome =
            ingest_inbox_file_into_store(&inbox_path, &mut store3, &tracker3, t2).unwrap();
        assert!(pending_outcome.pending_stored);
        assert!(store3.state.pending_agy_snapshot.is_some());
        let pending_digest = store3.state.last_ingested_inbox_digest.clone().unwrap();
        assert_ne!(pending_digest, initial_digest);

        // Reload with fresh tracker -> identical pending inbox is skipped cleanly
        let mut store4 = AppStore::load_from_dir(dir.path()).unwrap();
        let tracker4 = InboxTracker::new();
        assert!(
            ingest_inbox_file_into_store(&inbox_path, &mut store4, &tracker4, t2).is_none()
        );
    }

    #[test]
    fn test_inspect_hooks_status_detects_stale_executable_paths() {
        let dir = tempdir().unwrap();
        let gemini_dir = dir.path().join(".gemini");
        let old_exe = PathBuf::from(r"C:\Apps\QuotaPilot-v1\quotapilot.exe");
        let new_exe = PathBuf::from(r"C:\Apps\QuotaPilot-v2\quotapilot.exe");

        // Install hooks pointing to old_exe
        install_hooks_in_dir(&gemini_dir, &old_exe, false).unwrap();
        let at_old = inspect_hooks_status(&gemini_dir, &old_exe);
        assert!(at_old.installed);
        assert!(at_old.conflict_warning.is_none());

        // Inspecting from new_exe must flag stale path instead of reporting installed=true
        let at_new = inspect_hooks_status(&gemini_dir, &new_exe);
        assert!(
            !at_new.installed,
            "stale executable path must report installed == false"
        );
        assert_eq!(
            at_new.conflict_warning.as_deref(),
            Some("检测到旧版 Antigravity Hook 路径，请点击「开启」自动更新为当前程序路径")
        );

        // Verbatim `\\?\` prefix (and case differences on Windows) normalize cleanly to match
        let settings_path = gemini_dir.join("antigravity-cli").join("settings.json");
        let hooks_path = gemini_dir.join("config").join("hooks.json");
        let verbatim_new_exe = PathBuf::from(r"\\?\C:\Apps\QuotaPilot-v2\quotapilot.exe");
        install_hooks_in_dir(&gemini_dir, &verbatim_new_exe, false).unwrap();
        let with_verbatim = inspect_hooks_status(&gemini_dir, &new_exe);
        assert!(with_verbatim.installed);
        assert!(with_verbatim.conflict_warning.is_none());

        #[cfg(target_os = "windows")]
        {
            let upper_new_exe = PathBuf::from(r"c:\apps\QUOTAPILOT-V2\QUOTAPILOT.EXE");
            let case_folded = inspect_hooks_status(&gemini_dir, &upper_new_exe);
            assert!(case_folded.installed);
            assert!(case_folded.conflict_warning.is_none());
        }

        // Unquoted stale statusLine + current Stop hook also reports stale
        std::fs::write(
            &settings_path,
            serde_json::to_string_pretty(&json!({
                "statusLine": {
                    "type": "command",
                    "command": "/opt/quotapilot-v1/quotapilot --report-agy-statusline",
                    "stack_with_default": true
                }
            }))
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            &hooks_path,
            serde_json::to_string_pretty(&json!({
                "quotapilot-agy-sync": {
                    "Stop": [{
                        "type": "command",
                        "command": "/opt/quotapilot-v2/quotapilot --report-agy-stop",
                        "timeout": 15
                    }]
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let unix_new_exe = PathBuf::from("/opt/quotapilot-v2/quotapilot");
        let mixed_inspect = inspect_hooks_status(&gemini_dir, &unix_new_exe);
        assert!(!mixed_inspect.installed);
        assert!(mixed_inspect.conflict_warning.is_some());

        // Matching unquoted path succeeds cleanly
        std::fs::write(
            &settings_path,
            serde_json::to_string_pretty(&json!({
                "statusLine": {
                    "type": "command",
                    "command": "/opt/quotapilot-v2/quotapilot --report-agy-statusline",
                    "stack_with_default": true
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let matched_unquoted = inspect_hooks_status(&gemini_dir, &unix_new_exe);
        assert!(matched_unquoted.installed);
        assert!(matched_unquoted.conflict_warning.is_none());

        // Stale Stop hook alone also triggers warning
        std::fs::write(
            &hooks_path,
            serde_json::to_string_pretty(&json!({
                "quotapilot-agy-sync": {
                    "Stop": [{
                        "type": "command",
                        "command": "\"/opt/quotapilot-v1/quotapilot\" --report-agy-stop",
                        "timeout": 15
                    }]
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let stale_stop_only = inspect_hooks_status(&gemini_dir, &unix_new_exe);
        assert!(!stale_stop_only.installed);
        assert!(stale_stop_only.conflict_warning.is_some());

        // Re-installing with force=false updates stale QuotaPilot hooks automatically
        install_hooks_in_dir(&gemini_dir, &unix_new_exe, false).unwrap();
        let after_repair = inspect_hooks_status(&gemini_dir, &unix_new_exe);
        assert!(after_repair.installed);
        assert!(after_repair.conflict_warning.is_none());
    }
}
