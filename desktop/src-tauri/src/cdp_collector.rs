use std::collections::{HashMap, HashSet};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Utc};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::net::TcpStream;
use tokio::process::{Child, Command};
use tokio::sync::Semaphore;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

use crate::models::{
    BatchAccountMetaInput, BatchPoolInput, BatchSyncInput, HudBridgeSnapshot,
};
use crate::store::AppStore;
use crate::{build_snapshot, schedule_cloud_sync, AppState};

const PARSERS_BUNDLE_JS: &str = include_str!("../resources/parsers-bundle.js");

const SNAPSHOT_CAPTURE_JS: &str = r#"(() => {
  const MAX_BODY_CHARS = 60000;
  const accountHints = [];
  const seenHints = new Set();
  const hintSelectors = [
    "[aria-label*='@']",
    "[alt*='@']",
    "[title*='@']",
    "[data-email]",
    "[aria-label*='Google Account']",
    "[aria-label*='Google 账号']",
    "[aria-label*='Google 账户']",
  ];

  try {
    document.querySelectorAll(hintSelectors.join(",")).forEach((el) => {
      const candidates = [
        el.getAttribute("data-email"),
        el.getAttribute("aria-label"),
        el.getAttribute("alt"),
        el.getAttribute("title"),
      ];
      for (const text of candidates) {
        if (!text) continue;
        const trimmed = text.trim().slice(0, 240);
        if (trimmed && !seenHints.has(trimmed)) {
          seenHints.add(trimmed);
          accountHints.push(trimmed);
        }
      }
    });
  } catch {}

  const alertTexts = [];
  const seenAlerts = new Set();
  try {
    document
      .querySelectorAll(
        "[role='alert'], [role='status'], [aria-live='polite'], [aria-live='assertive']"
      )
      .forEach((el) => {
        const text = (el.innerText || el.textContent || "").trim();
        if (text && text.length <= 600 && !seenAlerts.has(text)) {
          seenAlerts.add(text);
          alertTexts.push(text);
        }
      });
  } catch {}

  return {
    url: window.location.href,
    title: document.title || "",
    bodyText: ((document.body && document.body.innerText) || "").slice(0, MAX_BODY_CHARS),
    accountHints: accountHints.slice(0, 12),
    alertTexts: alertTexts.slice(0, 12),
    capturedAt: new Date().toISOString(),
  };
})()"#;

const GEMINI_USAGE_URL: &str = "https://gemini.google.com/usage";
const AI_CREDITS_URL: &str = "https://one.google.com/ai/activity";
const GOOGLE_ONE_URL: &str = "https://one.google.com/settings?expand=upgrade";
const CLOUD_BILLING_URL: &str = "https://console.cloud.google.com/billing";

const PAGE_LOAD_BUDGET: Duration = Duration::from_secs(8);
const ACCOUNT_SWEEP_BUDGET: Duration = Duration::from_secs(90);
const INTERACTIVE_LOGIN_TIMEOUT: Duration = Duration::from_secs(180);

pub const BLOCKED_URL_PATTERNS: &[&str] = &[
    "*.png",
    "*.png?*",
    "*.jpg",
    "*.jpg?*",
    "*.jpeg",
    "*.jpeg?*",
    "*.gif",
    "*.gif?*",
    "*.webp",
    "*.webp?*",
    "*.avif",
    "*.avif?*",
    "*.ico",
    "*.ico?*",
    "*.svg",
    "*.svg?*",
    "*.woff",
    "*.woff?*",
    "*.woff2",
    "*.woff2?*",
    "*.ttf",
    "*.ttf?*",
    "*.otf",
    "*.otf?*",
    "*.eot",
    "*.eot?*",
    "*.mp4",
    "*.mp4?*",
    "*.webm",
    "*.webm?*",
    "*.mp3",
    "*.mp3?*",
    "*google-analytics.com*",
    "*googletagmanager.com*",
    "*analytics.google.com*",
    "*doubleclick.net*",
    "*play.google.com/log*",
    "*pagead2.googlesyndication.com*",
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedAccountMeta {
    pub plan_tier: Option<String>,
    pub monthly_cost: Option<f64>,
    pub currency: Option<String>,
    pub billing_day: Option<i32>,
    pub renewal_date: Option<String>,
    pub expiry_date: Option<String>,
    pub billing_provider: Option<String>,
}

impl ParsedAccountMeta {
    pub fn has_any_field(&self) -> bool {
        self.plan_tier
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
            || self.monthly_cost.is_some()
            || self.billing_day.is_some()
            || self.renewal_date.is_some() || self.expiry_date.is_some()
            || self
                .billing_provider
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedPageResult {
    pub source: Option<String>,
    #[serde(default)]
    pub matched: bool,
    #[serde(default)]
    pub blocked: bool,
    pub block_reason: Option<String>,
    pub detected_email: Option<String>,
    #[serde(default)]
    pub account: ParsedAccountMeta,
    #[serde(default)]
    pub pools: Vec<BatchPoolInput>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergeStatus {
    Synced,
    NeedsLogin,
    Error,
}

#[derive(Debug, Clone)]
pub struct MergeOutcome {
    pub status: MergeStatus,
    pub account_id: Option<String>,
    pub account_key: Option<String>,
    pub summary: String,
    pub error: Option<String>,
    pub pools_merged: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectorRuntimeState {
    pub collector_busy: bool,
    pub collector_available: bool,
    pub refreshing_account_id: Option<String>,
    pub refresh_progress_label: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug)]
struct CollectorInner {
    busy: bool,
    job_id: u64,
    cancelled: bool,
    refreshing_account_id: Option<String>,
    refresh_progress_label: Option<String>,
    last_error: Option<String>,
    active_pids: HashSet<u32>,
    last_auto_refresh_at: Instant,
}

pub struct CollectorRuntime {
    inner: Mutex<CollectorInner>,
}

impl Default for CollectorRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl CollectorRuntime {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(CollectorInner {
                busy: false,
                job_id: 0,
                cancelled: false,
                refreshing_account_id: None,
                refresh_progress_label: None,
                last_error: None,
                active_pids: HashSet::new(),
                last_auto_refresh_at: Instant::now(),
            }),
        }
    }

    pub fn snapshot_state(&self) -> CollectorRuntimeState {
        let available = detect_local_chrome(None).is_some();
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        CollectorRuntimeState {
            collector_busy: guard.busy,
            collector_available: available,
            refreshing_account_id: guard.refreshing_account_id.clone(),
            refresh_progress_label: guard.refresh_progress_label.clone(),
            last_error: guard.last_error.clone(),
        }
    }

    pub fn is_busy(&self) -> bool {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .busy
    }

    fn try_begin_job(
        &self,
        refreshing_account_id: Option<String>,
        progress_label: String,
    ) -> std::result::Result<u64, String> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.busy {
            return Err("已有采集或登录任务正在进行中，请稍候".to_string());
        }
        guard.job_id = guard.job_id.wrapping_add(1);
        guard.busy = true;
        guard.cancelled = false;
        guard.refreshing_account_id = refreshing_account_id;
        guard.refresh_progress_label = Some(progress_label);
        guard.last_error = None;
        Ok(guard.job_id)
    }

    fn set_progress(
        &self,
        job_id: u64,
        refreshing_account_id: Option<String>,
        progress_label: Option<String>,
    ) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.job_id != job_id || guard.cancelled {
            return;
        }
        guard.refreshing_account_id = refreshing_account_id;
        guard.refresh_progress_label = progress_label;
    }

    fn finish_job(&self, job_id: u64, last_error: Option<String>) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.job_id != job_id {
            return;
        }
        guard.busy = false;
        guard.refreshing_account_id = None;
        guard.refresh_progress_label = None;
        guard.last_error = last_error;
    }

    fn is_cancelled(&self, job_id: u64) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.cancelled || guard.job_id != job_id
    }

    fn register_pid(&self, pid: u32) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_pids.insert(pid);
    }

    fn unregister_pid(&self, pid: u32) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_pids.remove(&pid);
    }

    pub fn cancel_all(&self) -> bool {
        let pids: Vec<u32>;
        let was_busy: bool;
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            was_busy = guard.busy;
            guard.cancelled = true;
            guard.job_id = guard.job_id.wrapping_add(1);
            guard.busy = false;
            guard.refreshing_account_id = None;
            guard.refresh_progress_label = None;
            pids = guard.active_pids.drain().collect();
        }
        for pid in pids {
            terminate_pid(pid);
        }
        was_busy
    }

    fn mark_auto_refresh_now(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.last_auto_refresh_at = Instant::now();
    }

    fn is_auto_refresh_due(&self, interval_minutes: u32) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.busy {
            return false;
        }
        let mins = interval_minutes.clamp(5, 1440) as u64;
        guard.last_auto_refresh_at.elapsed() >= Duration::from_secs(mins * 60)
    }
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn terminate_pid_unix_sequence<F>(
    pid: u32,
    poll_attempts: usize,
    poll_interval: Duration,
    mut signal_fn: F,
) where
    F: FnMut(&str, u32) -> bool,
{
    if !signal_fn("-TERM", pid) {
        return;
    }

    for _ in 0..poll_attempts {
        if !signal_fn("-0", pid) {
            return;
        }
        if !poll_interval.is_zero() {
            std::thread::sleep(poll_interval);
        }
    }

    if signal_fn("-0", pid) {
        let _ = signal_fn("-KILL", pid);
        for _ in 0..5 {
            if !signal_fn("-0", pid) {
                return;
            }
            if !poll_interval.is_zero() {
                std::thread::sleep(Duration::from_millis(40));
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn unix_kill_signal(signal: &str, pid: u32) -> bool {
    std::process::Command::new("kill")
        .args([signal, &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn terminate_pid(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    #[cfg(not(target_os = "windows"))]
    {
        // Send SIGTERM, poll kill -0 up to ~1s so Chrome releases SingletonLock,
        // and escalate to SIGKILL if still alive.
        terminate_pid_unix_sequence(pid, 10, Duration::from_millis(100), unix_kill_signal);
    }
}

/// Detect local Chrome or Edge executable path across Windows, macOS, and Linux.
pub fn detect_local_chrome(custom_path: Option<&str>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(PathBuf::from(custom));
    }

    if let Ok(env_path) = std::env::var("CHROME_EXECUTABLE_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let pf = std::env::var("ProgramFiles")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| r"C:\Program Files".to_string());
        let pf86 = std::env::var("ProgramFiles(x86)")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| r"C:\Program Files (x86)".to_string());

        candidates.push(
            Path::new(&pf)
                .join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe"),
        );
        candidates.push(
            Path::new(&pf86)
                .join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe"),
        );
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let trimmed = local_app.trim();
            if !trimmed.is_empty() {
                candidates.push(
                    Path::new(trimmed)
                        .join("Google")
                        .join("Chrome")
                        .join("Application")
                        .join("chrome.exe"),
                );
            }
        }
        candidates.push(
            Path::new(&pf86)
                .join("Microsoft")
                .join("Edge")
                .join("Application")
                .join("msedge.exe"),
        );
        candidates.push(
            Path::new(&pf)
                .join("Microsoft")
                .join("Edge")
                .join("Application")
                .join("msedge.exe"),
        );
    }

    #[cfg(target_os = "macos")]
    {
        candidates.push(PathBuf::from(
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ));
        candidates.push(PathBuf::from(
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ));
        candidates.push(PathBuf::from(
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ));
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        candidates.push(PathBuf::from("/usr/bin/google-chrome"));
        candidates.push(PathBuf::from("/usr/bin/chromium"));
        candidates.push(PathBuf::from("/usr/bin/chromium-browser"));
        candidates.push(PathBuf::from("/usr/bin/microsoft-edge"));
    }

    candidates.into_iter().find(|p| p.is_file())
}

fn glob_match_ci(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().map(|c| c.to_ascii_lowercase()).collect();
    let t: Vec<char> = text.chars().map(|c| c.to_ascii_lowercase()).collect();

    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_pi, mut star_ti) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

/// Evaluate whether a resource URL should be blocked by headless CDP network interception.
pub fn should_block_resource_url(url: &str) -> bool {
    let candidate = url.split('#').next().unwrap_or(url).trim();
    if candidate.is_empty() {
        return false;
    }
    BLOCKED_URL_PATTERNS
        .iter()
        .any(|pattern| glob_match_ci(pattern, candidate))
}

fn find_existing_account_id(
    store: &AppStore,
    account_id: Option<&str>,
    detected_email: Option<&str>,
    fallback_key: &str,
) -> Option<String> {
    if let Some(hint) = account_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(acc) = store.state.accounts.iter().find(|a| a.id == hint) {
            return Some(acc.id.clone());
        }
    }
    if let Some(email) = detected_email
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
    {
        if let Some(acc) = store.state.accounts.iter().find(|a| {
            a.account_key.as_deref() == Some(email.as_str())
                || a.email_hint
                    .as_deref()
                    .map(|e| e.trim().to_ascii_lowercase() == email)
                    .unwrap_or(false)
        }) {
            return Some(acc.id.clone());
        }
    }
    let norm_fallback = fallback_key.trim().to_ascii_lowercase();
    if !norm_fallback.is_empty() && !norm_fallback.starts_with("account:") {
        if let Some(acc) = store.state.accounts.iter().find(|a| {
            a.account_key.as_deref() == Some(norm_fallback.as_str())
                || a.email_hint
                    .as_deref()
                    .map(|e| e.trim().to_ascii_lowercase() == norm_fallback)
                    .unwrap_or(false)
        }) {
            return Some(acc.id.clone());
        }
    }
    None
}

fn login_email(page: &ParsedPageResult) -> Option<String> {
    if page.blocked || page.source.as_deref() == Some("google_auth") {
        return None;
    }
    page.detected_email.as_deref().map(|e| e.trim().to_ascii_lowercase())
        .filter(|e| e.contains('@') && !e.contains(char::is_whitespace))
}

/// Merge parsed CDP page snapshots into `AppStore` atomically while protecting existing pools
/// on auth walls / CAPTCHA / zero-field parses.
pub fn merge_parsed_results_into_store(
    store: &mut AppStore,
    account_id: Option<&str>,
    fallback_key: &str,
    results: &[ParsedPageResult],
    now: DateTime<Utc>,
) -> Result<MergeOutcome> {
    store.read_state_with_resets(now)?;
    let emails: HashSet<String> = results.iter().filter_map(login_email).collect();
    let detected_email = emails.iter().next().cloned();
    let target = account_id.and_then(|id| store.state.accounts.iter().find(|a| a.id == id));
    let expected = target.and_then(|a| {
        a.account_key.as_deref().filter(|key| key.contains('@')).or(a.email_hint.as_deref())
    }).filter(|e| e.contains('@'));
    if account_id.is_some() && target.is_none() && !fallback_key.starts_with("account:") {
        bail!("目标账号已移除");
    }
    if emails.len() > 1 || matches!((expected, detected_email.as_deref()),
        (Some(a), Some(b)) if !a.trim().eq_ignore_ascii_case(b)) {
        let msg = "登录账号与目标不一致，已保留原数据。请核对邮箱后重新连接。";
        if let Some(id) = target.map(|a| a.id.clone()) {
            store.mark_account_sync_failure(&id, "needs_login", msg, now)?;
        }
        return Ok(MergeOutcome {
            status: MergeStatus::NeedsLogin,
            account_id: None, account_key: None, summary: msg.into(),
            error: Some(msg.into()), pools_merged: 0,
        });
    }

    // Adding an identified account must not depend on every optional page being readable.
    let blocked = results.iter().any(|r| r.blocked);
    let adding = account_id.is_none() && detected_email.is_some();
    if let Some(blocked_res) = results.iter().find(|r| r.blocked && !adding) {
        let msg = if !blocked_res.summary.trim().is_empty() {
            blocked_res.summary.trim().to_string()
        } else {
            "Google 登录态已过期或触发人机验证，请重新登录".to_string()
        };

        let existing_id =
            find_existing_account_id(store, account_id, detected_email.as_deref(), fallback_key);
        if let Some(id) = existing_id.as_deref() {
            store.mark_account_sync_failure(id, "needs_login", &msg, now)?;
        }

        return Ok(MergeOutcome {
            status: MergeStatus::NeedsLogin,
            account_id: existing_id,
            account_key: detected_email.or_else(|| {
                let k = fallback_key.trim().to_ascii_lowercase();
                if k.is_empty() {
                    None
                } else {
                    Some(k)
                }
            }),
            summary: msg.clone(),
            error: Some(msg),
            pools_merged: 0,
        });
    }

    let mut merged_meta = BatchAccountMetaInput::default();
    let mut pool_order: Vec<String> = Vec::new();
    let mut pool_map: HashMap<String, BatchPoolInput> = HashMap::new();
    let mut summary_parts: Vec<String> = Vec::new();

    for res in results.iter().filter(|r| !r.blocked) {
        if blocked && login_email(res).is_none() {
            continue;
        }
        if let Some(tier) = res
            .account
            .plan_tier
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            merged_meta.plan_tier = Some(tier.to_string());
        }
        if let Some(cost) = res.account.monthly_cost {
            merged_meta.monthly_cost = Some(cost);
        }
        if let Some(currency) = res
            .account
            .currency
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            merged_meta.currency = Some(currency.to_string());
        }
        if res.account.renewal_date.is_some() || res.account.expiry_date.is_some() {
            merged_meta.renewal_date = res.account.renewal_date.clone();
            merged_meta.expiry_date = res.account.expiry_date.clone();
        }
        if let Some(day) = res.account.billing_day {
            merged_meta.billing_day = Some(day);
        }
        if let Some(provider) = res
            .account
            .billing_provider
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            merged_meta.billing_provider = Some(provider.to_string());
        }

        for pool in &res.pools {
            let key = pool.pool_key.trim();
            if key.is_empty() {
                continue;
            }
            if !pool_map.contains_key(key) {
                pool_order.push(key.to_string());
            }
            pool_map.insert(key.to_string(), pool.clone());
        }

        if res.matched && !res.summary.trim().is_empty() {
            summary_parts.push(res.summary.trim().to_string());
        }
    }

    let merged_pools: Vec<BatchPoolInput> = pool_order
        .into_iter()
        .filter_map(|k| pool_map.remove(&k))
        .collect();

    let has_meta_fields = merged_meta.plan_tier.is_some()
        || merged_meta.monthly_cost.is_some()
        || merged_meta.billing_day.is_some()
        || merged_meta.renewal_date.is_some() || merged_meta.expiry_date.is_some()
        || merged_meta.billing_provider.is_some();

    let no_fields = merged_pools.is_empty() && !has_meta_fields;
    if no_fields && !adding {
        let err_msg = "未从页面提取到真实额度或订阅字段，请确认登录状态后重试".to_string();
        let existing_id =
            find_existing_account_id(store, account_id, detected_email.as_deref(), fallback_key);
        if let Some(id) = existing_id.as_deref() {
            store.mark_account_sync_failure(id, "error", &err_msg, now)?;
        }

        return Ok(MergeOutcome {
            status: MergeStatus::Error,
            account_id: existing_id,
            account_key: detected_email,
            summary: err_msg.clone(),
            error: Some(err_msg),
            pools_merged: 0,
        });
    }

    let existing_acc =
        find_existing_account_id(store, account_id, detected_email.as_deref(), fallback_key)
            .and_then(|id| store.state.accounts.iter().find(|a| a.id == id).cloned());

    let account_key = detected_email
        .clone()
        .or_else(|| existing_acc.as_ref().and_then(|a| a.account_key.clone()))
        .or_else(|| {
            existing_acc
                .as_ref()
                .and_then(|a| a.email_hint.as_deref())
                .map(|e| e.trim().to_ascii_lowercase())
                .filter(|e| !e.is_empty())
        })
        .or_else(|| {
            let trimmed = fallback_key.trim().to_ascii_lowercase();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        })
        .unwrap_or_else(|| format!("account:{}", Uuid::new_v4()));

    if let Some(email) = detected_email {
        merged_meta.email_hint = Some(email);
    } else if let Some(existing_email) = existing_acc.as_ref().and_then(|a| a.email_hint.clone()) {
        merged_meta.email_hint = Some(existing_email);
    }
    if merged_meta.chrome_profile.is_none() {
        merged_meta.chrome_profile = Some(
            existing_acc
                .as_ref()
                .and_then(|a| a.chrome_profile.clone())
                .unwrap_or_else(|| "本机独立会话".to_string()),
        );
    }

    let (status, sync_status, warning) = if blocked {
        (MergeStatus::NeedsLogin, "needs_login", Some("账号已保存，部分页面需要验证。请点击「需重登」。".to_string()))
    } else if no_fields {
        (MergeStatus::Error, "stale", Some("账号已保存，尚未读到额度。可稍后刷新或手动补充。".to_string()))
    } else {
        (MergeStatus::Synced, "synced", None)
    };
    let pools_merged = merged_pools.len();
    let batch_input = BatchSyncInput {
        account_key: account_key.clone(),
        source: Some("local_collector".to_string()),
        account: Some(merged_meta),
        sync_status: Some(sync_status.to_string()),
        sync_error: warning.clone(),
        pools: merged_pools,
    };

    let existing_id = existing_acc.as_ref().map(|a| a.id.as_str());
    let saved = store.upsert_account_from_batch(batch_input, existing_id.or(account_id), now)?;
    let summary = if summary_parts.is_empty() {
        "已同步真实额度".to_string()
    } else {
        summary_parts.join(" · ")
    };

    Ok(MergeOutcome {
        status,
        account_id: Some(saved.id),
        account_key: saved.account_key.or(Some(account_key)),
        summary: warning.clone().unwrap_or(summary),
        error: warning,
        pools_merged,
    })
}

fn find_free_local_port() -> Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").context("无法分配本地 CDP 调试端口")?;
    Ok(listener.local_addr()?.port())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CdpTarget {
    id: String,
    #[serde(rename = "type")]
    target_type: String,
    url: Option<String>,
    web_socket_debugger_url: Option<String>,
}

struct ManagedChrome {
    child: Child,
    port: u16,
    pid: Option<u32>,
    runtime: Arc<CollectorRuntime>,
    cleaned: bool,
}

impl ManagedChrome {
    fn spawn(
        chrome_path: &Path,
        profile_dir: &Path,
        headless: bool,
        initial_url: &str,
        runtime: Arc<CollectorRuntime>,
    ) -> Result<Self> {
        std::fs::create_dir_all(profile_dir)
            .with_context(|| format!("创建 Chrome 配置目录失败: {:?}", profile_dir))?;
        let port = find_free_local_port()?;

        let mut cmd = Command::new(chrome_path);
        cmd.arg(format!("--user-data-dir={}", profile_dir.display()))
            .arg(format!("--remote-debugging-port={}", port))
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg("--disable-background-networking")
            .arg("--disable-default-apps");

        if headless {
            cmd.arg("--headless=new")
                .arg("--mute-audio")
                .arg("--disable-gpu")
                .arg("--window-size=1280,860");
            #[cfg(target_os = "windows")]
            {
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
        } else {
            cmd.arg("--new-window")
                .arg("--window-position=140,80")
                .arg("--window-size=1100,820");
        }

        cmd.arg(initial_url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let child = cmd
            .spawn()
            .with_context(|| format!("启动本机 Chrome 失败: {:?}", chrome_path))?;
        let pid = child.id();
        if let Some(p) = pid {
            runtime.register_pid(p);
        }

        Ok(Self {
            child,
            port,
            pid,
            runtime,
            cleaned: false,
        })
    }

    fn has_exited(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(Some(_)))
    }

    async fn close_gracefully(&mut self, mut cdp: Option<CdpClient>) {
        if let Some(mut client) = cdp.take() {
            let _ = tokio::time::timeout(
                Duration::from_millis(1200),
                client.call_raw("Browser.close", json!({})),
            )
            .await;
            drop(client);
        }

        let deadline = Instant::now() + Duration::from_millis(2400);
        while Instant::now() < deadline {
            if self.has_exited() {
                self.finish_cleanup();
                return;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }

        self.force_kill();
    }

    fn force_kill(&mut self) {
        let _ = self.child.start_kill();
        if let Some(pid) = self.pid {
            terminate_pid(pid);
        }
        self.finish_cleanup();
    }

    fn finish_cleanup(&mut self) {
        if !self.cleaned {
            self.cleaned = true;
            if let Some(pid) = self.pid {
                self.runtime.unregister_pid(pid);
            }
        }
    }
}

impl Drop for ManagedChrome {
    fn drop(&mut self) {
        if !self.cleaned {
            if !self.has_exited() {
                let _ = self.child.start_kill();
                if let Some(pid) = self.pid {
                    terminate_pid(pid);
                }
            }
            self.finish_cleanup();
        }
    }
}

async fn fetch_cdp_page_targets(http: &reqwest::Client, port: u16) -> Result<Vec<CdpTarget>> {
    let url = format!("http://127.0.0.1:{}/json/list", port);
    let resp = http
        .get(&url)
        .timeout(Duration::from_secs(2))
        .send()
        .await?;
    if !resp.status().is_success() {
        bail!("CDP /json/list HTTP {}", resp.status());
    }
    let targets: Vec<CdpTarget> = resp.json().await?;
    Ok(targets
        .into_iter()
        .filter(|t| {
            t.target_type == "page"
                && t.web_socket_debugger_url.is_some()
                && !t
                    .url
                    .as_deref()
                    .map(|u| u.starts_with("devtools://"))
                    .unwrap_or(false)
        })
        .collect())
}

async fn wait_for_cdp_page_target(
    http: &reqwest::Client,
    chrome: &mut ManagedChrome,
    job_id: u64,
    timeout: Duration,
) -> Result<CdpTarget> {
    let deadline = Instant::now() + timeout;
    let mut tried_new_tab = false;

    while Instant::now() < deadline {
        if chrome.runtime.is_cancelled(job_id) {
            bail!("采集已取消");
        }
        if chrome.has_exited() {
            bail!("Chrome 窗口已关闭");
        }

        if let Ok(targets) = fetch_cdp_page_targets(http, chrome.port).await {
            if let Some(target) = targets.into_iter().next() {
                return Ok(target);
            }
            if !tried_new_tab && Instant::now() + Duration::from_secs(1) < deadline {
                let new_url = format!("http://127.0.0.1:{}/json/new?about:blank", chrome.port);
                let _ = http
                    .put(&new_url)
                    .timeout(Duration::from_secs(2))
                    .send()
                    .await;
                tried_new_tab = true;
            }
        }

        tokio::time::sleep(Duration::from_millis(200)).await;
    }

    bail!("启动 Chrome CDP 调试通道超时")
}

struct CdpClient {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    next_id: u64,
    load_fired: bool,
}

impl CdpClient {
    async fn connect(ws_url: &str) -> Result<Self> {
        let (ws, _) = connect_async(ws_url)
            .await
            .with_context(|| format!("连接 CDP WebSocket 失败: {}", ws_url))?;
        Ok(Self {
            ws,
            next_id: 1,
            load_fired: false,
        })
    }

    async fn call_raw(&mut self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        let payload = json!({
            "id": id,
            "method": method,
            "params": params,
        });
        self.ws
            .send(Message::text(payload.to_string()))
            .await
            .with_context(|| format!("发送 CDP 命令失败: {}", method))?;

        while let Some(frame) = self.ws.next().await {
            match frame? {
                Message::Text(txt) => {
                    let Ok(val) = serde_json::from_str::<Value>(&txt) else {
                        continue;
                    };
                    if val.get("method").and_then(|m| m.as_str()) == Some("Page.loadEventFired") {
                        self.load_fired = true;
                    }
                    if val.get("id").and_then(|v| v.as_u64()) == Some(id) {
                        if let Some(err) = val.get("error") {
                            bail!("CDP {} 返回错误: {}", method, err);
                        }
                        return Ok(val.get("result").cloned().unwrap_or(Value::Null));
                    }
                }
                Message::Ping(p) => {
                    let _ = self.ws.send(Message::Pong(p)).await;
                }
                Message::Close(_) => {
                    bail!("Chrome CDP 连接已关闭");
                }
                _ => {}
            }
        }

        bail!("Chrome CDP WebSocket 意外断开")
    }

    async fn call(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
        runtime: &CollectorRuntime,
        job_id: u64,
    ) -> Result<Value> {
        if runtime.is_cancelled(job_id) {
            bail!("采集已取消");
        }
        let fut = self.call_raw(method, params);
        tokio::time::timeout(timeout, fut)
            .await
            .map_err(|_| anyhow!("CDP {} 调用超时", method))?
    }

    async fn wait_for_load_event(
        &mut self,
        timeout: Duration,
        runtime: &CollectorRuntime,
        job_id: u64,
    ) -> Result<()> {
        if self.load_fired {
            return Ok(());
        }
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if runtime.is_cancelled(job_id) {
                bail!("采集已取消");
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            let slice = remaining.min(Duration::from_millis(300));
            match tokio::time::timeout(slice, self.ws.next()).await {
                Ok(Some(Ok(Message::Text(txt)))) => {
                    if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                        if matches!(
                            val.get("method").and_then(|m| m.as_str()),
                            Some("Page.loadEventFired")
                        ) {
                            return Ok(());
                        }
                    }
                }
                Ok(Some(Ok(Message::Ping(p)))) => {
                    let _ = self.ws.send(Message::Pong(p)).await;
                }
                Ok(Some(Ok(Message::Close(_)))) | Ok(None) => {
                    bail!("Chrome 页面已关闭");
                }
                Ok(Some(Err(err))) => return Err(err.into()),
                Ok(Some(Ok(_))) => {}
                Err(_) => {}
            }
        }
        Ok(())
    }

    async fn evaluate_json(
        &mut self,
        expression: &str,
        timeout: Duration,
        runtime: &CollectorRuntime,
        job_id: u64,
    ) -> Result<Value> {
        let res = self
            .call(
                "Runtime.evaluate",
                json!({
                    "expression": expression,
                    "returnByValue": true,
                    "awaitPromise": false,
                }),
                timeout,
                runtime,
                job_id,
            )
            .await?;

        if let Some(exc) = res.get("exceptionDetails") {
            bail!("页面脚本执行异常: {}", exc);
        }

        Ok(res
            .get("result")
            .and_then(|r| r.get("value"))
            .cloned()
            .unwrap_or(Value::Null))
    }

    async fn navigate_and_settle(
        &mut self,
        url: &str,
        budget: Duration,
        runtime: &CollectorRuntime,
        job_id: u64,
    ) -> Result<()> {
        let started = Instant::now();
        self.load_fired = false;
        let _ = self
            .call(
                "Page.navigate",
                json!({ "url": url }),
                Duration::from_secs(5),
                runtime,
                job_id,
            )
            .await?;

        let load_budget = budget.saturating_sub(Duration::from_millis(900)).min(Duration::from_secs(6));
        if !load_budget.is_zero() {
            let _ = self.wait_for_load_event(load_budget, runtime, job_id).await;
        }

        if sleep_cancellable(Duration::from_millis(700), runtime, job_id).await {
            bail!("采集已取消");
        }

        // Wait briefly for SPA hydration if bodyText is still very short and budget remains
        for _ in 0..2 {
            if started.elapsed() >= budget.saturating_sub(Duration::from_millis(500)) {
                break;
            }
            let len_val = self
                .evaluate_json(
                    "((document.body && document.body.innerText) || '').trim().length",
                    Duration::from_secs(2),
                    runtime,
                    job_id,
                )
                .await
                .unwrap_or(json!(0));
            if len_val.as_u64().unwrap_or(0) >= 30 {
                break;
            }
            if sleep_cancellable(Duration::from_millis(450), runtime, job_id).await {
                bail!("采集已取消");
            }
        }

        Ok(())
    }

    async fn ensure_parsers_and_capture(
        &mut self,
        runtime: &CollectorRuntime,
        job_id: u64,
    ) -> Result<ParsedPageResult> {
        let ready = self
            .evaluate_json(
                "typeof globalThis.__QP_PARSERS__ === 'object' && typeof globalThis.__QP_PARSERS__.parsePageSnapshot === 'function'",
                Duration::from_secs(3),
                runtime,
                job_id,
            )
            .await
            .unwrap_or(json!(false));

        if ready.as_bool() != Some(true) {
            let inject_expr = format!("{}\n;true;", PARSERS_BUNDLE_JS);
            let res = self
                .call(
                    "Runtime.evaluate",
                    json!({
                        "expression": inject_expr,
                        "returnByValue": false,
                        "awaitPromise": false,
                    }),
                    Duration::from_secs(4),
                    runtime,
                    job_id,
                )
                .await?;
            if let Some(exc) = res.get("exceptionDetails") {
                bail!("注入解析器脚本异常: {}", exc);
            }
        }

        let expr = format!(
            "globalThis.__QP_PARSERS__.parsePageSnapshot({})",
            SNAPSHOT_CAPTURE_JS
        );
        let parsed_val = self
            .evaluate_json(&expr, Duration::from_secs(4), runtime, job_id)
            .await?;

        let parsed: ParsedPageResult =
            serde_json::from_value(parsed_val).context("解析页面快照结果失败")?;
        Ok(parsed)
    }
}

async fn sleep_cancellable(duration: Duration, runtime: &CollectorRuntime, job_id: u64) -> bool {
    let deadline = Instant::now() + duration;
    while Instant::now() < deadline {
        if runtime.is_cancelled(job_id) {
            return true;
        }
        let step = deadline
            .saturating_duration_since(Instant::now())
            .min(Duration::from_millis(120));
        tokio::time::sleep(step).await;
    }
    runtime.is_cancelled(job_id)
}

async fn collect_single_account_headless(
    chrome_path: &Path,
    profile_dir: &Path,
    include_cloud_billing: bool,
    runtime: Arc<CollectorRuntime>,
    job_id: u64,
) -> Result<Vec<ParsedPageResult>> {
    let http = reqwest::Client::new();
    let mut chrome = ManagedChrome::spawn(
        chrome_path,
        profile_dir,
        true,
        "about:blank",
        runtime.clone(),
    )?;

    let run_result = tokio::time::timeout(ACCOUNT_SWEEP_BUDGET, async {
        let target =
            wait_for_cdp_page_target(&http, &mut chrome, job_id, Duration::from_secs(12)).await?;
        let ws_url = target
            .web_socket_debugger_url
            .ok_or_else(|| anyhow!("CDP 目标缺少 webSocketDebuggerUrl"))?;
        let mut cdp = CdpClient::connect(&ws_url).await?;

        cdp.call("Page.enable", json!({}), Duration::from_secs(3), &runtime, job_id)
            .await?;
        cdp.call(
            "Runtime.enable",
            json!({}),
            Duration::from_secs(3),
            &runtime,
            job_id,
        )
        .await?;
        cdp.call(
            "Network.enable",
            json!({}),
            Duration::from_secs(3),
            &runtime,
            job_id,
        )
        .await?;
        cdp.call(
            "Network.setBlockedURLs",
            json!({ "urls": BLOCKED_URL_PATTERNS }),
            Duration::from_secs(3),
            &runtime,
            job_id,
        )
        .await?;

        let mut urls = vec![
            GEMINI_USAGE_URL, GOOGLE_ONE_URL, AI_CREDITS_URL, "https://flow.google.com/",
            "https://colab.research.google.com/signup", "https://me.developers.google.com/benefits",
            "https://aistudio.google.com/billing",
        ];
        if include_cloud_billing {
            urls.push(CLOUD_BILLING_URL);
        }

        let mut results = Vec::with_capacity(urls.len());
        for url in urls {
            if runtime.is_cancelled(job_id) {
                bail!("采集已取消");
            }
            if cdp
                .navigate_and_settle(url, PAGE_LOAD_BUDGET, &runtime, job_id)
                .await
                .is_err()
            {
                continue;
            }
            if let Ok(parsed) = cdp.ensure_parsers_and_capture(&runtime, job_id).await {
                // A separate product may require onboarding even after Google login succeeds.
                if url != GEMINI_USAGE_URL && (parsed.blocked || login_email(&parsed).is_none()) {
                    if parsed.block_reason.as_deref() == Some("captcha") { break; }
                    continue;
                }
                let blocked = parsed.blocked;
                results.push(parsed);
                if blocked {
                    break;
                }
            }
        }

        Ok::<(CdpClient, Vec<ParsedPageResult>), anyhow::Error>((cdp, results))
    })
    .await;

    match run_result {
        Ok(Ok((cdp, results))) => {
            chrome.close_gracefully(Some(cdp)).await;
            Ok(results)
        }
        Ok(Err(err)) => {
            chrome.close_gracefully(None).await;
            Err(err)
        }
        Err(_) => {
            chrome.force_kill();
            bail!("单账号静默采集超时（90s）")
        }
    }
}

async fn rename_with_retries<F>(
    src: &Path,
    dst: &Path,
    attempts: usize,
    retry_delay: Duration,
    rename_fn: &mut F,
) -> std::io::Result<()>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let max_attempts = attempts.max(1);
    let mut last_err = None;
    for attempt in 0..max_attempts {
        match rename_fn(src, dst) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                if attempt + 1 < max_attempts && !retry_delay.is_zero() {
                    tokio::time::sleep(retry_delay).await;
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::Other, "unknown rename error")
    }))
}

async fn move_profile_directory_with_rename<F>(
    from_dir: &Path,
    to_dir: &Path,
    attempts: usize,
    retry_delay: Duration,
    mut rename_fn: F,
) -> Result<()>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    if from_dir == to_dir {
        return Ok(());
    }
    if !from_dir.exists() {
        bail!("源配置目录不存在: {:?}", from_dir);
    }
    if let Some(parent) = to_dir.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("创建配置父目录失败: {:?}", parent))?;
    }

    let backup_dir = if to_dir.exists() {
        let base_name = to_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("profile");
        let ts = Utc::now().timestamp_millis();
        let mut candidate = to_dir.with_file_name(format!("{}.bak.{}", base_name, ts));
        let mut seq = 1u32;
        while candidate.exists() {
            candidate = to_dir.with_file_name(format!("{}.bak.{}.{}", base_name, ts, seq));
            seq += 1;
        }

        rename_with_retries(to_dir, &candidate, attempts, retry_delay, &mut rename_fn)
            .await
            .context("备份旧配置目录失败")?;
        Some(candidate)
    } else {
        None
    };

    if let Err(err) =
        rename_with_retries(from_dir, to_dir, attempts, retry_delay, &mut rename_fn).await
    {
        if let Some(bak) = backup_dir {
            if !to_dir.exists() && bak.exists() {
                let _ = rename_fn(&bak, to_dir);
            }
        }
        return Err(err).context("移动新配置目录失败");
    }

    if let Some(bak) = backup_dir {
        let _ = std::fs::remove_dir_all(bak);
    }
    Ok(())
}

async fn move_profile_directory(from_dir: &Path, to_dir: &Path) -> Result<()> {
    move_profile_directory_with_rename(
        from_dir,
        to_dir,
        8,
        Duration::from_millis(300),
        |src, dst| std::fs::rename(src, dst),
    )
    .await
}

fn emit_notify<R: Runtime>(app: &AppHandle<R>, kind: &str, text: impl Into<String>) {
    let _ = app.emit(
        "qp://notify",
        json!({ "kind": kind, "text": text.into() }),
    );
}

pub(crate) fn broadcast_state<R: Runtime>(app: &AppHandle<R>, ping_cloud: bool) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
    let syncing = state
        .cloud_sync_in_flight
        .load(std::sync::atomic::Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = state
        .store
        .lock()
        .ok()
        .and_then(|mut store| build_snapshot(&mut store, &collector_status, pinned, syncing).ok());
    if let Some(snap) = snap {
        crate::broadcast_snapshot(app, &snap);
    }
    if ping_cloud {
        schedule_cloud_sync(&state);
    }
}

async fn run_interactive_connect_job<R: Runtime>(
    app: AppHandle<R>,
    chrome_path: PathBuf,
    relogin_account_id: Option<String>,
    include_cloud_billing: bool,
    profile_dir: PathBuf,
    runtime: Arc<CollectorRuntime>,
    job_id: u64,
) {
    let http = reqwest::Client::new();
    let mut chrome = match ManagedChrome::spawn(
        &chrome_path,
        &profile_dir,
        false,
        GEMINI_USAGE_URL,
        runtime.clone(),
    ) {
        Ok(c) => c,
        Err(err) => {
            let _ = std::fs::remove_dir_all(&profile_dir);
            runtime.finish_job(job_id, Some(err.to_string()));
            emit_notify(&app, "error", format!("启动 Chrome 失败: {}", err));
            broadcast_state(&app, false);
            return;
        }
    };

    runtime.set_progress(job_id, relogin_account_id.clone(), Some("等待 Google 登录 · 请保持独立窗口打开（最长 3 分钟）".into()));
    broadcast_state(&app, false);
    let mut cdp_opt: Option<CdpClient> = None;
    let mut active_target_id: Option<String> = None;
    let mut collected_results: Vec<ParsedPageResult> = Vec::new();
    let mut cancelled = false;
    let mut logged_in_first: Option<ParsedPageResult> = None;

    let deadline = Instant::now() + INTERACTIVE_LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        if runtime.is_cancelled(job_id) || chrome.has_exited() {
            cancelled = true;
            break;
        }

        if let Ok(targets) = fetch_cdp_page_targets(&http, chrome.port).await {
            if targets.is_empty() {
                if active_target_id.is_some() {
                    cancelled = true;
                    break;
                }
            } else {
                let Some(preferred) = targets.iter().find(|t| {
                    t.url.as_deref().is_some_and(|url| {
                        url.starts_with("https://gemini.google.com/") ||
                        url.starts_with("https://one.google.com/")
                    })
                }) else {
                    cdp_opt = None;
                    active_target_id = None;
                    if sleep_cancellable(Duration::from_millis(500), &runtime, job_id).await {
                        cancelled = true;
                        break;
                    }
                    continue;
                };
                if active_target_id.as_deref() != Some(preferred.id.as_str()) {
                    if let Some(ws_url) = preferred.web_socket_debugger_url.as_deref() {
                        if let Ok(mut client) = CdpClient::connect(ws_url).await {
                            let _ = client
                                .call("Page.enable", json!({}), Duration::from_secs(3), &runtime, job_id)
                                .await;
                            let _ = client
                                .call("Runtime.enable", json!({}), Duration::from_secs(3), &runtime, job_id)
                                .await;
                            active_target_id = Some(preferred.id.clone());
                            cdp_opt = Some(client);
                        }
                    }
                }
            }
        }

        if let Some(cdp) = cdp_opt.as_mut() {
            let Ok(parsed) = cdp.ensure_parsers_and_capture(&runtime, job_id).await else {
                active_target_id = None;
                let _ = sleep_cancellable(Duration::from_millis(500), &runtime, job_id).await;
                continue;
            };
            if login_email(&parsed).is_some() {
                let _ = sleep_cancellable(Duration::from_millis(1400), &runtime, job_id).await;
                if let Ok(settled) = cdp.ensure_parsers_and_capture(&runtime, job_id).await {
                    if login_email(&settled) == login_email(&parsed) {
                        logged_in_first = Some(settled);
                        break;
                    }
                }
            }
        }

        if sleep_cancellable(Duration::from_secs(1), &runtime, job_id).await {
            cancelled = true;
            break;
        }
    }

    if cancelled {
        chrome.close_gracefully(cdp_opt).await;
        let _ = std::fs::remove_dir_all(&profile_dir);
        runtime.finish_job(job_id, None);
        emit_notify(&app, "info", "已取消 Google 登录");
        broadcast_state(&app, false);
        return;
    }

    let Some(first_parsed) = logged_in_first else {
        chrome.close_gracefully(cdp_opt).await;
        let _ = std::fs::remove_dir_all(&profile_dir);
        if let Some(relogin_id) = relogin_account_id.as_deref() {
            if let Some(state) = app.try_state::<AppState>() {
                if let Ok(mut store) = state.store.lock() {
                    let _ = store.mark_account_sync_failure(
                        relogin_id,
                        "needs_login",
                        "等待 Google 登录超时（180 秒），请重试",
                        Utc::now(),
                    );
                }
            }
        }
        runtime.finish_job(job_id, Some("等待 Google 登录超时".to_string()));
        emit_notify(&app, "error", "等待 Google 登录超时（180 秒），请重试");
        broadcast_state(&app, false);
        return;
    };

    runtime.set_progress(
        job_id,
        relogin_account_id.clone(),
        Some("已登录，正在采集其余数据源...".to_string()),
    );
    broadcast_state(&app, false);

    if let Some(cdp) = cdp_opt.as_mut() {
        // Ensure we captured gemini.google.com/usage if the login landed on another page
        if first_parsed.source.as_deref() == Some("gemini_web") && !first_parsed.pools.is_empty() {
            collected_results.push(first_parsed);
        } else {
            if first_parsed.detected_email.is_some() {
                collected_results.push(first_parsed);
            }
            if cdp
                .navigate_and_settle(GEMINI_USAGE_URL, PAGE_LOAD_BUDGET, &runtime, job_id)
                .await
                .is_ok()
            {
                if let Ok(p) = cdp.ensure_parsers_and_capture(&runtime, job_id).await {
                    collected_results.push(p);
                }
            }
        }

        let mut follow_ups = vec![AI_CREDITS_URL, GOOGLE_ONE_URL];
        if include_cloud_billing {
            follow_ups.push(CLOUD_BILLING_URL);
        }
        for url in follow_ups {
            if runtime.is_cancelled(job_id) {
                break;
            }
            if cdp
                .navigate_and_settle(url, PAGE_LOAD_BUDGET, &runtime, job_id)
                .await
                .is_err()
            {
                continue;
            }
            if let Ok(p) = cdp.ensure_parsers_and_capture(&runtime, job_id).await {
                let blocked = p.blocked;
                collected_results.push(p);
                if blocked {
                    break;
                }
            }
        }
    }

    chrome.close_gracefully(cdp_opt).await;

    if runtime.is_cancelled(job_id) {
        let _ = std::fs::remove_dir_all(&profile_dir);
        runtime.finish_job(job_id, None);
        emit_notify(&app, "info", "已取消 Google 采集");
        broadcast_state(&app, false);
        return;
    }

    let fallback_key = relogin_account_id
        .as_deref()
        .map(|id| format!("account:{}", id))
        .unwrap_or_else(|| format!("account:{}", Uuid::new_v4()));

    let merge_res = {
        let Some(state) = app.try_state::<AppState>() else {
            runtime.finish_job(job_id, Some("应用状态不可用".to_string()));
            return;
        };
        let Ok(mut store) = state.store.lock() else {
            runtime.finish_job(job_id, Some("状态锁已损坏".to_string()));
            return;
        };
        let outcome = if relogin_account_id.as_ref().is_some_and(|id| !store.state.accounts.iter().any(|a| &a.id == id)) {
            Err(anyhow!("目标账号已移除"))
        } else {
            merge_parsed_results_into_store(
                &mut store,
                relogin_account_id.as_deref(),
                &fallback_key,
                &collected_results,
                Utc::now(),
            )
        };
        let maybe_final_dir = outcome
            .as_ref()
            .ok()
            .and_then(|o| o.account_id.as_deref())
            .map(|acc_id| store.account_profile_dir(acc_id));
        (outcome, maybe_final_dir)
    };

    match merge_res {
        (Ok(outcome), final_dir) => {
            let synced = outcome.status == MergeStatus::Synced;
            // Identity conflicts return no target. A verified login can still lack usage fields.
            let saved = final_dir.is_some() && collected_results.iter().any(|r| login_email(r).is_some());
            let mut message = outcome.error.unwrap_or_else(|| format!("已同步 · {}", outcome.summary));
            let mut failed = !synced;
            if saved && !synced && relogin_account_id.is_some() {
                message = "已保存登录，未能读取全部权益。原有额度已保留，可稍后刷新。".into();
            }
            if saved {
                if let Some(dir) = final_dir {
                    if move_profile_directory(&profile_dir, &dir).await.is_err() {
                        failed = true;
                        message = "账号已保存，但未能保存登录状态。请关闭独立窗口后重新连接。".into();
                        if let (Some(state), Some(id)) = (app.try_state::<AppState>(), outcome.account_id.as_deref()) {
                            if let Ok(mut store) = state.store.lock() {
                                let _ = store.mark_account_sync_failure(id, "needs_login", &message, Utc::now());
                            }
                        }
                    }
                }
            } else {
                let _ = std::fs::remove_dir_all(&profile_dir);
            }
            runtime.finish_job(job_id, failed.then(|| message.clone()));
            emit_notify(&app, if failed { "error" } else { "info" }, message);
            broadcast_state(&app, saved);
        }
        (Err(err), _) => {
            let _ = std::fs::remove_dir_all(&profile_dir);
            let err_text = format!("保存采集结果失败: {}", err);
            runtime.finish_job(job_id, Some(err_text.clone()));
            emit_notify(&app, "error", err_text);
            broadcast_state(&app, false);
        }
    }
}

#[derive(Debug, Clone)]
struct RefreshTarget {
    account_id: String,
    account_name: String,
    fallback_key: String,
    profile_dir: PathBuf,
}

async fn run_parallel_headless_refresh<R: Runtime>(
    app: AppHandle<R>,
    chrome_path: PathBuf,
    targets: Vec<RefreshTarget>,
    max_concurrency: u32,
    include_cloud_billing: bool,
    bootstrap_mode: bool,
    runtime: Arc<CollectorRuntime>,
    job_id: u64,
) {
    let total = targets.len();
    let permits = max_concurrency.clamp(1, 5) as usize;
    let semaphore = Arc::new(Semaphore::new(permits));
    let completed = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let ok_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let fail_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let needs_login_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));

    let mut handles = Vec::with_capacity(total);
    for target in targets {
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let app_c = app.clone();
        let chrome_c = chrome_path.clone();
        let comp_c = completed.clone();
        let ok_c = ok_count.clone();
        let fail_c = fail_count.clone();
        let nl_c = needs_login_count.clone();

        handles.push(tauri::async_runtime::spawn(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                return;
            };
            if rt.is_cancelled(job_id) {
                return;
            }

            let sweep = collect_single_account_headless(
                &chrome_c,
                &target.profile_dir,
                include_cloud_billing,
                rt.clone(),
                job_id,
            )
            .await;

            if rt.is_cancelled(job_id) {
                return;
            }

            let mut any_saved = false;
            if let Some(state) = app_c.try_state::<AppState>() {
                if let Ok(mut store) = state.store.lock() {
                    let now = Utc::now();
                    match sweep {
                        Ok(results) => {
                            match merge_parsed_results_into_store(
                                &mut store,
                                Some(&target.account_id),
                                &target.fallback_key,
                                &results,
                                now,
                            ) {
                                Ok(outcome) => match outcome.status {
                                    MergeStatus::Synced => {
                                        ok_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                        any_saved = true;
                                    }
                                    MergeStatus::NeedsLogin => {
                                        nl_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                        fail_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                    }
                                    MergeStatus::Error => {
                                        fail_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                    }
                                },
                                Err(_) => {
                                    fail_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                }
                            }
                        }
                        Err(err) => {
                            if !bootstrap_mode {
                                let _ = store.mark_account_sync_failure(
                                    &target.account_id,
                                    "error",
                                    &err.to_string(),
                                    now,
                                );
                            }
                            fail_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        }
                    }
                }
            }

            let done_now = comp_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
            let label = if total == 1 {
                format!("正在刷新 {}...", target.account_name)
            } else {
                format!("并行刷新进度 {}/{}", done_now, total)
            };
            rt.set_progress(
                job_id,
                if total == 1 {
                    Some(target.account_id.clone())
                } else {
                    None
                },
                Some(label),
            );
            broadcast_state(&app_c, any_saved);
        }));
    }

    for handle in handles {
        let _ = handle.await;
    }

    if runtime.is_cancelled(job_id) {
        runtime.finish_job(job_id, None);
        broadcast_state(&app, false);
        return;
    }

    let ok_total = ok_count.load(std::sync::atomic::Ordering::Relaxed);
    let fail_total = fail_count.load(std::sync::atomic::Ordering::Relaxed);
    let nl_total = needs_login_count.load(std::sync::atomic::Ordering::Relaxed);

    if bootstrap_mode {
        runtime.finish_job(job_id, None);
        if ok_total > 0 {
            emit_notify(
                &app,
                "info",
                format!("已从本机登录态恢复 {} 个账号", ok_total),
            );
        }
        broadcast_state(&app, ok_total > 0);
        return;
    }

    if fail_total > 0 && ok_total == 0 {
        let msg = if nl_total > 0 {
            format!("{} 个账号需要重新登录 Google", nl_total)
        } else {
            format!("{} 个账号刷新失败，请检查网络或重新登录", fail_total)
        };
        runtime.finish_job(job_id, Some(msg.clone()));
        emit_notify(&app, "error", msg);
    } else if fail_total > 0 {
        let msg = format!(
            "已刷新 {} 个账号，另有 {} 个账号需重登或失败",
            ok_total, fail_total
        );
        runtime.finish_job(job_id, None);
        emit_notify(&app, "info", msg);
    } else {
        let msg = if total == 1 {
            "已静默刷新账号真实额度".to_string()
        } else {
            format!("已并行刷新 {} 个账号真实额度", ok_total)
        };
        runtime.finish_job(job_id, None);
        emit_notify(&app, "info", msg);
    }

    runtime.mark_auto_refresh_now();
    broadcast_state(&app, ok_total > 0);
}

fn prepare_connect_or_relogin<R: Runtime>(
    app: &AppHandle<R>,
    relogin_account_id: Option<String>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let Some(chrome_path) = detect_local_chrome(None) else {
        return Err("未在本机检测到 Google Chrome 或 Edge 浏览器".to_string());
    };
    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态未初始化".to_string());
    };

    let (include_cloud_billing, profile_dir, snapshot) = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let _ = store.read_state_with_resets(Utc::now());
        if let Some(ref relogin_id) = relogin_account_id {
            if !store.state.accounts.iter().any(|a| &a.id == relogin_id) {
                return Err(format!("账号不存在: {}", relogin_id));
            }
        }
        let label = if relogin_account_id.is_some() {
            "正在打开 Chrome 重新登录...".to_string()
        } else {
            "正在打开 Chrome 登录新账号...".to_string()
        };
        let job_id = state
            .collector
            .try_begin_job(relogin_account_id.clone(), label)?;

        // A wrong sign-in must not replace an existing account's working profile.
        let profile_dir = store.profiles_dir().join(format!("pending-{}", Uuid::new_v4()));
        let include_cloud_billing = store.config.include_cloud_billing;
        let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
        let syncing = state
            .cloud_sync_in_flight
            .load(std::sync::atomic::Ordering::Relaxed);
        let collector_status = state.collector.snapshot_state();
        let snap = build_snapshot(&mut store, &collector_status, pinned, syncing)?;

        let app_clone = app.clone();
        let runtime_clone = state.collector.clone();
        let relogin_clone = relogin_account_id.clone();
        let profile_clone = profile_dir.clone();
        tauri::async_runtime::spawn(async move {
            run_interactive_connect_job(
                app_clone,
                chrome_path,
                relogin_clone,
                include_cloud_billing,
                profile_clone,
                runtime_clone,
                job_id,
            )
            .await;
        });

        (include_cloud_billing, profile_dir, snap)
    };
    let _ = app.emit("qp://state-updated", &snapshot);
    let _ = (include_cloud_billing, profile_dir);

    Ok(snapshot)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SingleAccountRefreshMode {
    HeadlessProfile,
    ExtensionBridge,
    AgyCliOnly,
    NotConnected,
}

pub(crate) fn decide_single_account_refresh_mode(
    has_profile: bool,
    uses_extension: bool,
    browser_active: bool,
    should_poll_agy: bool,
    agy_available: bool,
) -> SingleAccountRefreshMode {
    if has_profile && (!browser_active || !uses_extension) {
        SingleAccountRefreshMode::HeadlessProfile
    } else if browser_active {
        SingleAccountRefreshMode::ExtensionBridge
    } else if should_poll_agy && agy_available {
        SingleAccountRefreshMode::AgyCliOnly
    } else {
        SingleAccountRefreshMode::NotConnected
    }
}

pub fn start_refresh_accounts<R: Runtime>(
    app: &AppHandle<R>,
    account_id: Option<String>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态未初始化".to_string());
    };

    let mut store = state
        .store
        .lock()
        .map_err(|_| "状态锁已损坏".to_string())?;
    let _ = store.read_state_with_resets(Utc::now());
    let pinned = state.pinned.load(std::sync::atomic::Ordering::Relaxed);
    let agy_available = crate::agy_bridge::detect_agy_executable().is_some();
    let should_poll_agy = match account_id.as_deref() {
        None => true,
        Some(target_id) => {
            store.state.agy_verified_id.as_deref() == Some(target_id)
                || store.state.agy_verified_id.is_none()
        }
    };

    let browser_active = crate::chrome_bridge::connected(&store.data_dir);

    if let Some(ref target_id) = account_id {
        let Some(acc) = store.state.accounts.iter().find(|a| &a.id == target_id) else {
            return Err(format!("账号不存在: {}", target_id));
        };
        let has_profile = store.has_account_profile(target_id);
        let uses_extension = acc.chrome_profile.as_deref() == Some("Chrome 扩展");
        let mode = decide_single_account_refresh_mode(
            has_profile,
            uses_extension,
            browser_active,
            should_poll_agy,
            agy_available,
        );

        match mode {
            SingleAccountRefreshMode::ExtensionBridge => {
                crate::chrome_bridge::request_refresh(&store.data_dir)
                    .map_err(|e| e.to_string())?;
                let snap = build_snapshot(
                    &mut store,
                    &state.collector.snapshot_state(),
                    pinned,
                    state
                        .cloud_sync_in_flight
                        .load(std::sync::atomic::Ordering::Relaxed),
                )?;
                drop(store);
                if should_poll_agy && agy_available {
                    crate::agy_poll::start(app);
                }
                emit_notify(app, "info", "已请求刷新当前账号，完成后自动更新");
                return Ok(snap);
            }
            SingleAccountRefreshMode::AgyCliOnly => {
                let snap = build_snapshot(
                    &mut store,
                    &state.collector.snapshot_state(),
                    pinned,
                    state
                        .cloud_sync_in_flight
                        .load(std::sync::atomic::Ordering::Relaxed),
                )?;
                drop(store);
                crate::agy_poll::start(app);
                emit_notify(app, "info", "正在刷新本机 Antigravity 额度");
                return Ok(snap);
            }
            SingleAccountRefreshMode::NotConnected => {
                return Err(
                    "当前账号尚未连接 Chrome 扩展或独立登录，请在「编辑」中连接".to_string(),
                );
            }
            SingleAccountRefreshMode::HeadlessProfile => {}
        }

        let Some(chrome_path) = detect_local_chrome(None) else {
            if should_poll_agy && agy_available {
                let snap = build_snapshot(
                    &mut store,
                    &state.collector.snapshot_state(),
                    pinned,
                    state
                        .cloud_sync_in_flight
                        .load(std::sync::atomic::Ordering::Relaxed),
                )?;
                drop(store);
                crate::agy_poll::start(app);
                emit_notify(app, "info", "未检测到 Chrome，已仅刷新本机 Antigravity 额度");
                return Ok(snap);
            }
            return Err("未在本机检测到 Google Chrome 或 Edge 浏览器".to_string());
        };

        let targets = vec![RefreshTarget {
            account_id: acc.id.clone(),
            account_name: acc.name.clone(),
            fallback_key: acc
                .account_key
                .clone()
                .or_else(|| acc.email_hint.clone())
                .unwrap_or_else(|| format!("account:{}", acc.id)),
            profile_dir: store.account_profile_dir(&acc.id),
        }];

        let progress_label = format!("正在静默刷新 {}...", targets[0].account_name);
        let job_id = state
            .collector
            .try_begin_job(account_id.clone(), progress_label)?;

        let max_concurrency = store.config.max_concurrency;
        let include_cloud_billing = store.config.include_cloud_billing;
        let collector_status = state.collector.snapshot_state();
        let syncing = state
            .cloud_sync_in_flight
            .load(std::sync::atomic::Ordering::Relaxed);
        let snapshot = build_snapshot(&mut store, &collector_status, pinned, syncing)?;
        drop(store);
        if should_poll_agy && agy_available {
            crate::agy_poll::start(app);
        }
        let _ = app.emit("qp://state-updated", &snapshot);

        let app_clone = app.clone();
        let runtime_clone = state.collector.clone();
        tauri::async_runtime::spawn(async move {
            run_parallel_headless_refresh(
                app_clone,
                chrome_path,
                targets,
                max_concurrency,
                include_cloud_billing,
                false,
                runtime_clone,
                job_id,
            )
            .await;
        });

        return Ok(snapshot);
    }

    if browser_active {
        crate::chrome_bridge::request_refresh(&store.data_dir).map_err(|e| e.to_string())?;
        let fallback_needed = store.state.accounts.iter().any(|a| {
            a.chrome_profile.as_deref() != Some("Chrome 扩展")
                && store.has_account_profile(&a.id)
        });
        if !fallback_needed {
            let snap = build_snapshot(
                &mut store,
                &state.collector.snapshot_state(),
                pinned,
                state
                    .cloud_sync_in_flight
                    .load(std::sync::atomic::Ordering::Relaxed),
            )?;
            drop(store);
            crate::agy_poll::start(app);
            emit_notify(app, "info", "已请求已连接的 Chrome 资料更新，完成后自动显示");
            return Ok(snap);
        }
    }

    let targets: Vec<RefreshTarget> = {
        let list: Vec<RefreshTarget> = store
            .state
            .accounts
            .iter()
            .filter(|a| {
                store.has_account_profile(&a.id)
                    && (!browser_active || a.chrome_profile.as_deref() != Some("Chrome 扩展"))
            })
            .map(|acc| RefreshTarget {
                account_id: acc.id.clone(),
                account_name: acc.name.clone(),
                fallback_key: acc
                    .account_key
                    .clone()
                    .or_else(|| acc.email_hint.clone())
                    .unwrap_or_else(|| format!("account:{}", acc.id)),
                profile_dir: store.account_profile_dir(&acc.id),
            })
            .collect();
        if list.is_empty() {
            if agy_available {
                let snap = build_snapshot(
                    &mut store,
                    &state.collector.snapshot_state(),
                    pinned,
                    state
                        .cloud_sync_in_flight
                        .load(std::sync::atomic::Ordering::Relaxed),
                )?;
                drop(store);
                crate::agy_poll::start(app);
                return Ok(snap);
            }
            let msg = if store.state.accounts.is_empty() {
                "尚未添加 Google 账号，请先点击「+」"
            } else {
                "未连接 Chrome，请点 + 连接日常浏览器。"
            };
            return Err(msg.to_string());
        }
        list
    };

    let Some(chrome_path) = detect_local_chrome(None) else {
        if agy_available {
            let snap = build_snapshot(
                &mut store,
                &state.collector.snapshot_state(),
                pinned,
                state
                    .cloud_sync_in_flight
                    .load(std::sync::atomic::Ordering::Relaxed),
            )?;
            drop(store);
            crate::agy_poll::start(app);
            return Ok(snap);
        }
        return Err("未在本机检测到 Google Chrome 或 Edge 浏览器".to_string());
    };

    let progress_label = if targets.len() == 1 {
        format!("正在静默刷新 {}...", targets[0].account_name)
    } else {
        format!("并行刷新 {} 个账号...", targets.len())
    };
    let job_id = state
        .collector
        .try_begin_job(account_id.clone(), progress_label)?;

    let max_concurrency = store.config.max_concurrency;
    let include_cloud_billing = store.config.include_cloud_billing;
    let collector_status = state.collector.snapshot_state();
    let syncing = state
        .cloud_sync_in_flight
        .load(std::sync::atomic::Ordering::Relaxed);
    let snapshot = build_snapshot(&mut store, &collector_status, pinned, syncing)?;
    drop(store);
    crate::agy_poll::start(app);
    let _ = app.emit("qp://state-updated", &snapshot);

    let app_clone = app.clone();
    let runtime_clone = state.collector.clone();
    tauri::async_runtime::spawn(async move {
        run_parallel_headless_refresh(
            app_clone,
            chrome_path,
            targets,
            max_concurrency,
            include_cloud_billing,
            false,
            runtime_clone,
            job_id,
        )
        .await;
    });

    Ok(snapshot)
}

pub fn trigger_refresh_all_from_tray<R: Runtime>(app: &AppHandle<R>) {
    if let Err(err) = start_refresh_accounts(app, None) {
        emit_notify(app, "error", err);
    }
}

pub fn trigger_connect_from_tray<R: Runtime>(app: &AppHandle<R>) {
    emit_notify(app, "open-add", "");
}

pub fn cancel_active_jobs<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<AppState>() {
        state.collector.cancel_all();
    }
}

/// On startup, if `state.accounts` is empty AND `profiles/` has existing `<uuid>` folders
/// AND no cloud pull is configured/performed, silently recover sessions under their existing UUIDs.
pub fn bootstrap_unmapped_profiles(app: AppHandle) {
    spawn_bootstrap_unmapped_profiles(app, false);
}

/// Fallback profile bootstrap invoked when first-run cloud pull fails or returns 0 accounts.
pub fn bootstrap_unmapped_profiles_force(app: AppHandle) {
    spawn_bootstrap_unmapped_profiles(app, true);
}

fn spawn_bootstrap_unmapped_profiles(app: AppHandle, ignore_cloud_guard: bool) {
    tauri::async_runtime::spawn(async move {
        let Some(chrome_path) = detect_local_chrome(None) else {
            return;
        };
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };

        let (targets, max_concurrency, include_cloud_billing, job_id) = {
            let Ok(mut store) = state.store.lock() else {
                return;
            };
            let _ = store.read_state_with_resets(Utc::now());
            if !store.state.accounts.is_empty() {
                return;
            }
            if !ignore_cloud_guard
                && (crate::cloud_sync::is_configured(&store.config)
                    || store.state.last_cloud_sync_at.is_some())
            {
                return;
            }
            let orphan_ids = store.list_orphan_profile_ids();
            if orphan_ids.is_empty() {
                return;
            }
            let Ok(job_id) = state
                .collector
                .try_begin_job(None, format!("正在恢复 {} 个本地会话...", orphan_ids.len()))
            else {
                return;
            };

            let targets: Vec<RefreshTarget> = orphan_ids
                .into_iter()
                .map(|uuid| RefreshTarget {
                    account_id: uuid.clone(),
                    account_name: uuid.clone(),
                    fallback_key: format!("account:{}", uuid),
                    profile_dir: store.account_profile_dir(&uuid),
                })
                .collect();
            (
                targets,
                store.config.max_concurrency,
                store.config.include_cloud_billing,
                job_id,
            )
        };

        broadcast_state(&app, false);
        run_parallel_headless_refresh(
            app.clone(),
            chrome_path,
            targets,
            max_concurrency,
            include_cloud_billing,
            true,
            state.collector.clone(),
            job_id,
        )
        .await;
    });
}

/// Background scheduler checking every 60s whether `auto_refresh_enabled` and elapsed >= `interval_minutes`.
pub fn spawn_background_scheduler<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(60));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut startup=true;
        loop {
            ticker.tick().await;
            let Some(state) = app.try_state::<AppState>() else {
                break;
            };

            let (enabled, interval_minutes, has_profiles) = {
                let Ok(mut store) = state.store.lock() else {
                    continue;
                };
                let _ = store.read_state_with_resets(Utc::now());
                let any_profile = store
                    .state
                    .accounts
                    .iter()
                    .any(|a| store.has_account_profile(&a.id) && a.chrome_profile.as_deref()!=Some("Chrome 扩展"));
                (
                    store.config.auto_refresh_enabled,
                    store.config.interval_minutes,
                    any_profile,
                )
            };

            if enabled && (startup || state.collector.is_auto_refresh_due(interval_minutes)) {
                state.collector.mark_auto_refresh_now();
                if has_profiles || crate::chrome_bridge::connected(&crate::store::resolve_data_dir()) {
                    let _ = start_refresh_accounts(&app, None);
                } else {
                    crate::agy_poll::start(&app);
                }
            } else if enabled {
                use crate::agy_poll::Probe;
                let visible = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false));
                crate::agy_poll::check_switch(&app, if visible { Probe::Visible } else { Probe::Hidden }).await;
            }
            startup=false;
        }
    });
}

#[tauri::command]
pub fn connect_google_account(
    app: AppHandle,
    _state: State<'_, AppState>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    prepare_connect_or_relogin(&app, None)
}

#[tauri::command]
pub fn relogin_google_account(
    app: AppHandle,
    _state: State<'_, AppState>,
    account_id: String,
) -> std::result::Result<HudBridgeSnapshot, String> {
    prepare_connect_or_relogin(&app, Some(account_id))
}

#[tauri::command]
pub fn refresh_accounts(
    app: AppHandle,
    _state: State<'_, AppState>,
    account_id: Option<String>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    start_refresh_accounts(&app, account_id)
}

#[tauri::command]
pub fn cancel_collector(
    app: AppHandle,
    state: State<'_, AppState>,
) -> std::result::Result<HudBridgeSnapshot, String> {
    let was_busy = state.collector.cancel_all();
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
    crate::broadcast_snapshot(&app, &snap);
    if was_busy {
        emit_notify(&app, "info", "已取消当前采集任务");
    }
    Ok(snap)
}

#[tauri::command]
pub fn get_collector_runtime_state(
    state: State<'_, AppState>,
) -> std::result::Result<CollectorRuntimeState, String> {
    Ok(state.collector.snapshot_state())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{LocalAccount, LocalPool};
    use chrono::TimeZone;
    use tempfile::tempdir;

    fn sample_pool(account_id: &str, pool_key: &str, pct: f64) -> LocalPool {
        LocalPool {
            id: format!("pool-{}", pool_key),
            account_id: account_id.to_string(),
            category: "gemini".to_string(),
            layer: "core".to_string(),
            enabled: true,
            name: "Gemini 当前用量".to_string(),
            pool_key: pool_key.to_string(),
            mode: "status".to_string(),
            status: Some("full".to_string()),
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
            window_label: Some("当前".to_string()),
            next_reset_at: None,
            alert_days_before_reset: 0,
            alert_dismissed_cycle: None,
            sort_order: 0,
            last_updated_by: "api".to_string(),
            updated_at: "2026-06-01T00:00:00Z".to_string(),
        }
    }

    fn sample_account(id: &str, email: &str, name: &str, color_tag: &str) -> LocalAccount {
        LocalAccount {
            id: id.to_string(),
            account_key: Some(email.to_lowercase()),
            name: name.to_string(),
            email_hint: Some(email.to_lowercase()),
            chrome_profile: None,
            color_tag: color_tag.to_string(),
            plan_tier: "AI Pro".to_string(),
            ecosystem_tags: vec![],
            billing_day: Some(15),
            renewal_date: None,
            expiry_date: None,
            monthly_cost: Some(19.99),
            currency: Some("USD".to_string()),
            billing_provider: None,
            billing_alert_dismissed_cycle: None,
            last_synced_at: Some("2026-06-01T00:00:00Z".to_string()),
            sync_status: "synced".to_string(),
            last_sync_error: None,
            sort_order: 0,
            created_at: "2026-06-01T00:00:00Z".to_string(),
            updated_at: "2026-06-01T00:00:00Z".to_string(),
            pools: vec![sample_pool(id, "gemini_web", 80.0)],
        }
    }

    #[test]
    fn test_blocked_url_patterns_keep_html_js_and_block_images_fonts() {
        assert!(should_block_resource_url(
            "https://lh3.googleusercontent.com/avatar.png"
        ));
        assert!(should_block_resource_url(
            "https://cdn.example.com/banner.jpg?size=large"
        ));
        assert!(should_block_resource_url(
            "https://cdn.example.com/hero.webp"
        ));
        assert!(should_block_resource_url(
            "https://fonts.gstatic.com/s/inter/v18/font.woff2"
        ));
        assert!(should_block_resource_url(
            "https://cdn.example.com/intro.mp4"
        ));
        assert!(should_block_resource_url(
            "https://www.google-analytics.com/g/collect?v=2"
        ));
        assert!(should_block_resource_url(
            "https://www.googletagmanager.com/gtag/js?id=G-TEST"
        ));
        assert!(should_block_resource_url(
            "https://play.google.com/log?format=json"
        ));

        assert!(!should_block_resource_url(
            "https://gemini.google.com/usage"
        ));
        assert!(!should_block_resource_url(
            "https://one.google.com/ai/activity"
        ));
        assert!(!should_block_resource_url(
            "https://www.gstatic.com/_/mss/boq-bard-web/_/js/k=boq-bard-web.BardChatUi.js"
        ));
        assert!(!should_block_resource_url(
            "https://www.gstatic.com/_/mss/boq-bard-web/_/ss/k=boq-bard-web.BardChatUi.css"
        ));
        assert!(!should_block_resource_url(
            "https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=XqA3Ic"
        ));
    }

    #[test]
    fn test_auth_wall_sets_needs_login_and_preserves_existing_pools() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store.state.accounts.push(sample_account(
            "acc-1",
            "alpha@gmail.com",
            "Alpha Studio",
            "#10B981",
        ));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let results = vec![ParsedPageResult {
            source: Some("google_auth".to_string()),
            matched: false,
            blocked: true,
            block_reason: Some("needs_login".to_string()),
            detected_email: Some("alpha@gmail.com".to_string()),
            account: ParsedAccountMeta::default(),
            pools: vec![],
            summary: "当前 Google 账号未登录或会话已过期".to_string(),
            warnings: vec!["需要重新登录".to_string()],
        }];

        let outcome =
            merge_parsed_results_into_store(&mut store, Some("acc-1"), "acc-1", &results, now)
                .unwrap();

        assert_eq!(outcome.status, MergeStatus::NeedsLogin);
        let acc = &store.state.accounts[0];
        assert_eq!(acc.sync_status, "needs_login");
        assert_eq!(acc.pools.len(), 1);
        assert_eq!(acc.pools[0].pool_key, "gemini_web");
        assert_eq!(acc.pools[0].percentage, Some(80.0));
        assert!(acc.last_sync_error.is_some());
    }

    #[test]
    fn first_login_keeps_confirmed_fields_when_secondary_page_is_blocked() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let pages = vec![
            ParsedPageResult {
                source: Some("gemini_web".into()),
                detected_email: Some("a@example.org".into()),
                account: ParsedAccountMeta { plan_tier: Some("AI Plus".into()), ..Default::default() },
                pools: vec![serde_json::from_str(r#"{"poolKey":"gemini_web","mode":"status","percentage":24}"#).unwrap()],
                ..Default::default()
            },
            ParsedPageResult { blocked: true, ..Default::default() },
        ];
        merge_parsed_results_into_store(&mut store, None, "", &pages, Utc::now()).unwrap();
        let saved = &store.state.accounts[0];
        assert_eq!(saved.plan_tier, "AI Plus");
        assert_eq!(saved.pools[0].percentage, Some(24.0));
        assert_eq!(saved.sync_status, "needs_login");
        assert!(saved.last_synced_at.is_none());
    }

    #[test]
    fn login_keeps_identified_account_when_no_quota_is_visible() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let user = ParsedPageResult {
            source: Some("gemini_web".into()),
            detected_email: Some("A@Example.org".into()),
            ..Default::default()
        };
        let result = merge_parsed_results_into_store(
            &mut store, None, "account:pending", &[user.clone()], Utc::now()
        ).unwrap();
        assert!(result.account_id.is_some());
        let reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        let acc = &reloaded.state.accounts[0];
        assert_eq!(acc.email_hint.as_deref(), Some("a@example.org"));
        assert_eq!(acc.plan_tier, "Custom");
        assert!(acc.last_synced_at.is_none() && acc.pools.is_empty());
        assert_eq!(acc.sync_status, "stale");
        let blocked = ParsedPageResult {
            blocked: true,
            detected_email: Some("other@example.org".into()),
            ..Default::default()
        };
        let empty = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(empty.path()).unwrap();
        merge_parsed_results_into_store(&mut store, None, "", &[blocked.clone()], Utc::now()).unwrap();
        assert!(store.state.accounts.is_empty());
        merge_parsed_results_into_store(&mut store, None, "", &[user, blocked], Utc::now()).unwrap();
        assert_eq!(store.state.accounts[0].email_hint.as_deref(), Some("a@example.org"));
        assert_eq!(store.state.accounts[0].sync_status, "needs_login");
    }

    #[test]
    fn wrong_login_or_mixed_pages_cannot_replace_another_accounts_data() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let original = sample_account("a", "a@example.org", "Alpha", "#3B82F6");
        store.state.accounts.push(original.clone());
        let parsed = |email: &str| ParsedPageResult {
            source: Some("google_one".into()),
            detected_email: Some(email.into()),
            account: ParsedAccountMeta { plan_tier: Some("AI Ultra".into()), ..Default::default() },
            ..Default::default()
        };
        let other = parsed("b@example.org");
        let res = merge_parsed_results_into_store(&mut store, Some("a"), "", &[other.clone()], Utc::now()).unwrap();
        assert_ne!(res.status, MergeStatus::Synced);
        let res = merge_parsed_results_into_store(&mut store, None, "", &[other, parsed("a@example.org")], Utc::now()).unwrap();
        assert_ne!(res.status, MergeStatus::Synced);
        assert_eq!(store.state.accounts.len(), 1);
        assert_eq!(store.state.accounts[0].email_hint, original.email_hint);
        assert_eq!(store.state.accounts[0].plan_tier, original.plan_tier);
        assert_eq!(store.state.accounts[0].pools, original.pools);
    }

    #[test]
    fn test_zero_extracted_fields_fails_honestly() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store.state.accounts.push(sample_account(
            "acc-1",
            "dev@gmail.com",
            "Dev",
            "#3B82F6",
        ));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let results = vec![ParsedPageResult {
            source: Some("gemini_web".to_string()),
            matched: false,
            blocked: false,
            block_reason: None,
            detected_email: Some("dev@gmail.com".to_string()),
            account: ParsedAccountMeta::default(),
            pools: vec![],
            summary: "未读取到 Gemini 用量百分比".to_string(),
            warnings: vec!["解析失败".to_string()],
        }];

        let outcome =
            merge_parsed_results_into_store(&mut store, Some("acc-1"), "acc-1", &results, now)
                .unwrap();

        assert_eq!(outcome.status, MergeStatus::Error);
        let acc = &store.state.accounts[0];
        assert_eq!(acc.sync_status, "error");
        assert_ne!(acc.sync_status, "synced");
        // Existing pools must still be preserved when page parsing fails
        assert_eq!(acc.pools.len(), 1);
        assert_eq!(acc.pools[0].percentage, Some(80.0));
        assert!(acc.last_sync_error.is_some());
    }

    #[test]
    fn test_merge_preserves_custom_name_and_color_tag() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store.state.accounts.push(sample_account(
            "acc-1",
            "studio@gmail.com",
            "My Custom Studio",
            "#EC4899",
        ));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let results = vec![
            ParsedPageResult {
                source: Some("gemini_web".to_string()),
                matched: true,
                blocked: false,
                block_reason: None,
                detected_email: Some("Studio@Gmail.com".to_string()),
                account: ParsedAccountMeta::default(),
                pools: vec![BatchPoolInput {
                    pool_key: "gemini_web".to_string(),
                    category: Some("gemini".to_string()),
                    layer: Some("core".to_string()),
                    name: Some("Gemini 当前用量".to_string()),
                    mode: Some("status".to_string()),
                    status: None,
                    percentage: Some(45.0),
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
                    window_label: Some("当前".to_string()),
                    next_reset_at: Some(Some("2026-06-02T15:00:00Z".to_string())),
                }],
                summary: "Gemini 当前剩 45%".to_string(),
                warnings: vec![],
            },
            ParsedPageResult {
                source: Some("google_one".to_string()),
                matched: true,
                blocked: false,
                block_reason: None,
                detected_email: Some("studio@gmail.com".to_string()),
                account: ParsedAccountMeta {
                    plan_tier: Some("AI Ultra".to_string()),
                    monthly_cost: None,
                    currency: None,
                    billing_day: Some(20),
                    renewal_date: None,
                    expiry_date: None,
                    billing_provider: Some("Apple App Store".to_string()),
                },
                pools: vec![],
                summary: "AI Ultra · Apple App Store".to_string(),
                warnings: vec![],
            },
        ];

        // Pass account_id: None to verify deduplication by accountKey (email)
        let outcome =
            merge_parsed_results_into_store(&mut store, None, "fallback-key", &results, now)
                .unwrap();

        assert_eq!(outcome.status, MergeStatus::Synced);
        assert_eq!(store.state.accounts.len(), 1);
        let acc = &store.state.accounts[0];
        assert_eq!(acc.id, "acc-1");
        assert_eq!(acc.name, "My Custom Studio");
        assert_eq!(acc.color_tag, "#EC4899");
        assert_eq!(acc.plan_tier, "AI Ultra");
        assert_eq!(acc.billing_provider.as_deref(), Some("Apple App Store"));
        assert_eq!(acc.billing_day, Some(20));
        assert_eq!(acc.sync_status, "synced");
        assert_eq!(acc.pools[0].percentage, Some(45.0));
        assert_eq!(acc.pools[0].status.as_deref(), Some("half"));
    }

    #[test]
    fn test_detect_local_chrome_honors_custom_path_and_embeds_parsers_bundle() {
        let dir = tempdir().unwrap();
        let fake_chrome = dir.path().join("custom-chrome.exe");
        std::fs::write(&fake_chrome, b"stub").unwrap();

        let detected = detect_local_chrome(Some(fake_chrome.to_str().unwrap()));
        assert_eq!(detected.as_deref(), Some(fake_chrome.as_path()));
        assert!(PARSERS_BUNDLE_JS.contains("parsePageSnapshot"));
    }

    #[test]
    fn test_bootstrap_recovers_orphan_uuid_and_lists_only_uuid_dirs() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let orphan_uuid = "550e8400-e29b-41d4-a716-446655440000";
        std::fs::create_dir_all(store.profiles_dir().join(orphan_uuid)).unwrap();
        std::fs::create_dir_all(store.profiles_dir().join("pending-123")).unwrap();
        std::fs::create_dir_all(store.profiles_dir().join(".hidden")).unwrap();

        assert_eq!(
            store.list_orphan_profile_ids(),
            vec![orphan_uuid.to_string()]
        );

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let results = vec![ParsedPageResult {
            source: Some("gemini_web".to_string()),
            matched: true,
            blocked: false,
            block_reason: None,
            detected_email: Some("alpha@gmail.com".to_string()),
            account: ParsedAccountMeta {
                plan_tier: Some("AI Pro".to_string()),
                ..Default::default()
            },
            pools: vec![BatchPoolInput {
                pool_key: "gemini_web".to_string(),
                category: Some("gemini".to_string()),
                layer: Some("core".to_string()),
                name: Some("Gemini 当前用量".to_string()),
                mode: Some("status".to_string()),
                status: None,
                percentage: Some(90.0),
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
                window_label: Some("当前".to_string()),
                next_reset_at: None,
            }],
            summary: "Gemini 当前剩 90%".to_string(),
            warnings: vec![],
        }];

        let outcome = merge_parsed_results_into_store(
            &mut store,
            Some(orphan_uuid),
            &format!("account:{}", orphan_uuid),
            &results,
            now,
        )
        .unwrap();

        assert_eq!(outcome.status, MergeStatus::Synced);
        assert_eq!(store.state.accounts[0].id, orphan_uuid);
        assert_eq!(
            store.state.accounts[0].account_key.as_deref(),
            Some("alpha@gmail.com")
        );
    }

    #[tokio::test]
    async fn test_move_profile_directory_preserves_existing_when_source_missing() {
        let dir = tempdir().unwrap();
        let missing_from = dir.path().join("pending-missing");
        let existing_to = dir.path().join("acc-1");
        std::fs::create_dir_all(&existing_to).unwrap();
        std::fs::write(existing_to.join("Cookies"), b"keep-me").unwrap();

        assert!(move_profile_directory(&missing_from, &existing_to).await.is_err());

        assert!(
            existing_to.join("Cookies").exists(),
            "existing profile dir must not be deleted when rename/source fails"
        );
    }

    #[tokio::test]
    async fn test_move_profile_directory_replaces_existing_and_cleans_backup() {
        let dir = tempdir().unwrap();
        let from_dir = dir.path().join("pending-new");
        let to_dir = dir.path().join("acc-1");
        std::fs::create_dir_all(&from_dir).unwrap();
        std::fs::create_dir_all(&to_dir).unwrap();
        std::fs::write(from_dir.join("Cookies"), b"new-session").unwrap();
        std::fs::write(to_dir.join("OldCookie"), b"old-session").unwrap();

        move_profile_directory(&from_dir, &to_dir).await.unwrap();

        assert!(!from_dir.exists());
        assert_eq!(std::fs::read(to_dir.join("Cookies")).unwrap(), b"new-session");
        assert!(!to_dir.join("OldCookie").exists());

        let leftovers: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(leftovers, vec!["acc-1".to_string()]);
    }

    #[tokio::test]
    async fn test_move_profile_directory_restores_backup_on_rename_failure() {
        let dir = tempdir().unwrap();
        let from_dir = dir.path().join("pending-new");
        let to_dir = dir.path().join("acc-1");
        std::fs::create_dir_all(&from_dir).unwrap();
        std::fs::create_dir_all(&to_dir).unwrap();
        std::fs::write(from_dir.join("Cookies"), b"new-session").unwrap();
        std::fs::write(to_dir.join("OldCookie"), b"old-session").unwrap();

        let result = move_profile_directory_with_rename(
            &from_dir,
            &to_dir,
            2,
            Duration::from_millis(0),
            |src, dst| {
                if src == from_dir.as_path() && dst == to_dir.as_path() {
                    Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "simulated file lock",
                    ))
                } else {
                    std::fs::rename(src, dst)
                }
            },
        )
        .await;

        assert!(result.is_err());
        assert_eq!(
            std::fs::read(to_dir.join("OldCookie")).unwrap(),
            b"old-session"
        );
        assert_eq!(
            std::fs::read(from_dir.join("Cookies")).unwrap(),
            b"new-session"
        );

        let entries: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(
            !entries.iter().any(|name| name.contains(".bak.")),
            "backup dir should be restored, not left behind: {:?}",
            entries
        );
    }

    #[test]
    fn test_terminate_pid_unix_sequence_graceful_exit_skips_sigkill() {
        let mut calls: Vec<String> = Vec::new();
        let mut polls = 0usize;

        terminate_pid_unix_sequence(4242, 5, Duration::from_millis(0), |sig, pid| {
            assert_eq!(pid, 4242);
            calls.push(sig.to_string());
            match sig {
                "-TERM" => true,
                "-0" => {
                    polls += 1;
                    // Alive on first two probes, gone on third probe
                    polls <= 2
                }
                "-KILL" => true,
                _ => false,
            }
        });

        assert_eq!(calls, vec!["-TERM", "-0", "-0", "-0"]);
    }

    #[test]
    fn test_terminate_pid_unix_sequence_escalates_to_sigkill() {
        let mut calls: Vec<String> = Vec::new();
        let mut killed = false;

        terminate_pid_unix_sequence(9001, 3, Duration::from_millis(0), |sig, pid| {
            assert_eq!(pid, 9001);
            calls.push(sig.to_string());
            match sig {
                "-TERM" => true,
                "-0" => !killed,
                "-KILL" => {
                    killed = true;
                    true
                }
                _ => false,
            }
        });

        assert_eq!(
            calls,
            vec!["-TERM", "-0", "-0", "-0", "-0", "-KILL", "-0"]
        );
    }

    #[test]
    fn test_multipage_sweep_with_one_blocked_page_sets_needs_login_and_preserves_pools() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store.state.accounts.push(sample_account(
            "acc-1",
            "alpha@gmail.com",
            "Alpha",
            "#10B981",
        ));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let results = vec![
            ParsedPageResult {
                source: Some("gemini_web".to_string()),
                matched: true,
                blocked: false,
                block_reason: None,
                detected_email: Some("alpha@gmail.com".to_string()),
                account: ParsedAccountMeta::default(),
                pools: vec![BatchPoolInput {
                    pool_key: "gemini_web".to_string(),
                    category: Some("gemini".to_string()),
                    layer: Some("core".to_string()),
                    name: Some("Gemini 当前用量".to_string()),
                    mode: Some("status".to_string()),
                    status: None,
                    percentage: Some(20.0),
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
                    window_label: Some("当前".to_string()),
                    next_reset_at: None,
                }],
                summary: "Gemini 当前剩 20%".to_string(),
                warnings: vec![],
            },
            ParsedPageResult {
                source: Some("google_auth".to_string()),
                matched: false,
                blocked: true,
                block_reason: Some("captcha".to_string()),
                detected_email: Some("alpha@gmail.com".to_string()),
                account: ParsedAccountMeta::default(),
                pools: vec![],
                summary: "触发 Google 人机验证，请重新登录".to_string(),
                warnings: vec![],
            },
        ];

        let outcome =
            merge_parsed_results_into_store(&mut store, Some("acc-1"), "acc-1", &results, now)
                .unwrap();

        assert_eq!(outcome.status, MergeStatus::NeedsLogin);
        let acc = &store.state.accounts[0];
        assert_eq!(acc.sync_status, "needs_login");
        assert_eq!(acc.pools.len(), 1);
        assert_eq!(acc.pools[0].percentage, Some(80.0));
    }

    #[test]
    fn test_empty_results_slice_fails_honestly_and_preserves_pools() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store.state.accounts.push(sample_account(
            "acc-1",
            "alpha@gmail.com",
            "Alpha",
            "#10B981",
        ));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 2, 10, 0, 0).unwrap();
        let outcome =
            merge_parsed_results_into_store(&mut store, Some("acc-1"), "acc-1", &[], now).unwrap();

        assert_eq!(outcome.status, MergeStatus::Error);
        let acc = &store.state.accounts[0];
        assert_eq!(acc.sync_status, "error");
        assert_ne!(acc.sync_status, "synced");
        assert_eq!(acc.pools.len(), 1);
        assert_eq!(acc.pools[0].percentage, Some(80.0));
    }

    #[test]
    fn test_decide_single_account_refresh_mode() {
        assert_eq!(
            decide_single_account_refresh_mode(true, true, true, true, true),
            SingleAccountRefreshMode::ExtensionBridge
        );
        assert_eq!(
            decide_single_account_refresh_mode(true, false, true, false, true),
            SingleAccountRefreshMode::HeadlessProfile
        );
        assert_eq!(
            decide_single_account_refresh_mode(false, false, false, true, true),
            SingleAccountRefreshMode::AgyCliOnly
        );
        assert_eq!(
            decide_single_account_refresh_mode(false, false, false, false, true),
            SingleAccountRefreshMode::NotConnected
        );
        assert_eq!(
            decide_single_account_refresh_mode(false, false, true, false, false),
            SingleAccountRefreshMode::ExtensionBridge
        );
    }
}
