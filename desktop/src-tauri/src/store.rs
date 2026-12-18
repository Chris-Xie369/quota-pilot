use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use chrono::{DateTime, Datelike, Days, Duration, FixedOffset, NaiveDate, TimeZone, Utc};
use serde::Deserialize;
use uuid::Uuid;

use crate::models::{
    AccountRenamePatch, AlertDismissInput, BackupPayload, BatchPoolInput, BatchSyncInput,
    DesktopConfigPatch, LocalAccount, LocalConfig, LocalPool, LocalSettings, LocalState,
    PoolCalibrationPatch, WindowBounds,
};

const DEFAULT_COLOR_CYCLE: [&str; 6] = [
    "#3B82F6", "#10B981", "#8B5CF6", "#F59E0B", "#EC4899", "#06B6D4",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyCollectorConfig {
    auto_refresh_enabled: Option<bool>,
    interval_minutes: Option<u32>,
    include_cloud_billing: Option<bool>,
    agy_bound_account_id: Option<String>,
}

pub struct AppStore {
    pub app_version: String,
    pub agy_polling: bool,
    pub agy_login_busy: bool,
    pub agy_login_url: Option<String>,
    pub agy_last_probe: Option<std::time::Instant>,
    pub agy_observed_email: Option<String>,
    pub agy_poll_error: Option<String>,
    pub data_dir: PathBuf,
    pub state: LocalState,
    pub config: LocalConfig,
    pub state_existed_on_load: bool,
}

fn app_timezone_offset() -> FixedOffset {
    match std::env::var("APP_TIMEZONE") {
        Ok(tz) if tz.trim().eq_ignore_ascii_case("UTC") => FixedOffset::east_opt(0).unwrap(),
        _ => FixedOffset::east_opt(8 * 3600).unwrap(), // Asia/Shanghai (UTC+8)
    }
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let first_of_next = NaiveDate::from_ymd_opt(next_year, next_month, 1).unwrap();
    let last_of_curr = first_of_next.pred_opt().unwrap();
    last_of_curr.day()
}

fn parse_daily_time(raw: Option<&str>) -> (u32, u32) {
    let Some(text) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return (0, 0);
    };
    let Some((h_str, m_str)) = text.split_once(':') else {
        return (0, 0);
    };
    let Ok(hour) = h_str.parse::<u32>() else {
        return (0, 0);
    };
    let Ok(minute) = m_str.parse::<u32>() else {
        return (0, 0);
    };
    (hour.min(23), minute.min(59))
}

fn zoned_local_to_utc(
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    offset: FixedOffset,
) -> DateTime<Utc> {
    let naive = NaiveDate::from_ymd_opt(year, month, day)
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(year, month, 1).unwrap())
        .and_hms_opt(hour, minute, 0)
        .unwrap();
    offset
        .from_local_datetime(&naive)
        .single()
        .unwrap()
        .with_timezone(&Utc)
}

pub fn compute_cooldown_reset(cooldown_hours: Option<f64>, now: DateTime<Utc>) -> DateTime<Utc> {
    let hours = cooldown_hours.filter(|h| h.is_finite() && *h > 0.0).unwrap_or(5.0);
    let millis = (hours * 3_600_000.0).round() as i64;
    now + Duration::milliseconds(millis)
}

pub fn compute_next_daily_reset(
    daily_reset_time: Option<&str>,
    now: DateTime<Utc>,
) -> DateTime<Utc> {
    let offset = app_timezone_offset();
    let local_now = now.with_timezone(&offset);
    let (hour, minute) = parse_daily_time(daily_reset_time);

    let mut candidate = zoned_local_to_utc(
        local_now.year(),
        local_now.month(),
        local_now.day(),
        hour,
        minute,
        offset,
    );

    if candidate <= now {
        let next_day = local_now.date_naive().checked_add_days(Days::new(1)).unwrap();
        candidate = zoned_local_to_utc(
            next_day.year(),
            next_day.month(),
            next_day.day(),
            hour,
            minute,
            offset,
        );
    }

    candidate
}

pub fn compute_next_monthly_reset(
    reset_day_of_month: Option<i32>,
    now: DateTime<Utc>,
) -> DateTime<Utc> {
    let offset = app_timezone_offset();
    let local_now = now.with_timezone(&offset);
    let desired_day = reset_day_of_month
        .filter(|d| (1..=31).contains(d))
        .map(|d| d as u32)
        .unwrap_or(1);

    let clamped_curr = desired_day.min(days_in_month(local_now.year(), local_now.month()));
    let mut candidate = zoned_local_to_utc(
        local_now.year(),
        local_now.month(),
        clamped_curr,
        0,
        0,
        offset,
    );

    if candidate <= now {
        let (next_year, next_month) = if local_now.month() == 12 {
            (local_now.year() + 1, 1)
        } else {
            (local_now.year(), local_now.month() + 1)
        };
        let clamped_next = desired_day.min(days_in_month(next_year, next_month));
        candidate = zoned_local_to_utc(next_year, next_month, clamped_next, 0, 0, offset);
    }

    candidate
}

pub fn compute_initial_next_reset_at(
    reset_type: &str,
    daily_reset_time: Option<&str>,
    reset_day_of_month: Option<i32>,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    match reset_type {
        "daily" => Some(compute_next_daily_reset(daily_reset_time, now)),
        "monthly_day" => Some(compute_next_monthly_reset(reset_day_of_month, now)),
        _ => None,
    }
}

pub fn clamp_percentage(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    value.round().clamp(0.0, 100.0)
}

pub fn percentage_to_status(percentage: f64) -> String {
    let clamped = clamp_percentage(percentage);
    if clamped <= 0.0 {
        "limited".to_string()
    } else if clamped < 35.0 {
        "low".to_string()
    } else if clamped < 80.0 {
        "half".to_string()
    } else {
        "full".to_string()
    }
}

pub fn status_to_percentage(status: &str) -> f64 {
    match status {
        "full" => 100.0,
        "half" => 50.0,
        "low" => 20.0,
        "limited" => 0.0,
        _ => 100.0,
    }
}

fn round_4(value: f64) -> f64 {
    ((value * 10_000.0).round() / 10_000.0).max(0.0)
}

fn parse_rfc3339_utc(raw: Option<&str>) -> Option<DateTime<Utc>> {
    raw.and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&Utc))
}

fn get_reset_cycle_key(dt: DateTime<Utc>) -> String {
    let local = dt.with_timezone(&app_timezone_offset());
    format!("{:04}-{:02}", local.year(), local.month())
}

fn get_billing_cycle_key(billing_day: i32, now: DateTime<Utc>) -> String {
    let clamped_target = billing_day.clamp(1, 31) as u32;
    let local = now.with_timezone(&app_timezone_offset());
    let clamped_this = clamped_target.min(days_in_month(local.year(), local.month()));

    let (target_year, target_month) = if clamped_this < local.day() {
        if local.month() == 12 {
            (local.year() + 1, 1)
        } else {
            (local.year(), local.month() + 1)
        }
    } else {
        (local.year(), local.month())
    };

    format!("{:04}-{:02}", target_year, target_month)
}

pub fn resolve_data_dir() -> PathBuf {
    resolve_data_dir_with_override(std::env::var("QUOTAPILOT_DATA_DIR").ok().as_deref())
}

pub fn resolve_data_dir_with_override(override_env: Option<&str>) -> PathBuf {
    if let Some(trimmed) = override_env.map(str::trim).filter(|s| !s.is_empty()) {
        return PathBuf::from(trimmed);
    }

    #[cfg(target_os = "windows")]
    {
        let local_app_data = std::env::var("LOCALAPPDATA")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string());
                PathBuf::from(home).join("AppData").join("Local")
            });
        return local_app_data.join("QuotaPilot");
    }

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        return PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("QuotaPilot");
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let base = std::env::var("XDG_DATA_HOME")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
                PathBuf::from(home).join(".local").join("share")
            });
        base.join("QuotaPilot")
    }
}

#[cfg(target_os = "macos")]
fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<()> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() && !target.exists() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn migrate_legacy_macos_data(data_dir: &Path) {
    // Only auto-migrate when using the standard default data dir (not isolated test dirs)
    if std::env::var("QUOTAPILOT_DATA_DIR")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
    {
        return;
    }
    let Some(home) = std::env::var("HOME").ok().filter(|v| !v.trim().is_empty()) else {
        return;
    };
    let legacy_root = PathBuf::from(home).join(".quotapilot");
    if !legacy_root.exists() {
        return;
    }
    let legacy_profiles = legacy_root.join("profiles");
    let target_profiles = data_dir.join("profiles");
    if legacy_profiles.exists() && !target_profiles.exists() {
        let _ = copy_dir_recursive(&legacy_profiles, &target_profiles);
    }
    let legacy_cfg = legacy_root.join("collector-config.json");
    let target_cfg = data_dir.join("collector-config.json");
    if legacy_cfg.exists() && !target_cfg.exists() && !data_dir.join("config.json").exists() {
        let _ = fs::copy(&legacy_cfg, &target_cfg);
    }
}

pub fn apply_due_resets(state: &mut LocalState, now: DateTime<Utc>) -> usize {
    let mut reset_count = 0usize;
    let now_iso = now.to_rfc3339();

    for account in &mut state.accounts {
        for pool in &mut account.pools {
            let Some(reset_dt) = parse_rfc3339_utc(pool.next_reset_at.as_deref()) else {
                continue;
            };
            if reset_dt > now {
                continue;
            }

            let next_reset = match pool.reset_type.as_str() {
                "daily" => Some(compute_next_daily_reset(
                    pool.daily_reset_time.as_deref(),
                    now,
                )),
                "monthly_day" => Some(compute_next_monthly_reset(pool.reset_day_of_month, now)),
                _ => None,
            };

            pool.next_reset_at = next_reset.map(|dt| dt.to_rfc3339());
            pool.percentage = Some(100.0);
            pool.last_updated_by = "auto_reset".to_string();
            pool.updated_at = now_iso.clone();

            if pool.mode == "status" {
                pool.status = Some("full".to_string());
            } else {
                if pool.pool_key.starts_with("cloud_grant_") || pool.pool_key.starts_with("colab_expiry_") {
                    pool.remaining_value = None;
                    pool.percentage = None;
                } else {
                    pool.remaining_value = pool.total_value;
                    pool.percentage = pool.total_value.filter(|v| *v > 0.0).map(|_| 100.0);
                }
                pool.alert_dismissed_cycle = None;
            }

            reset_count += 1;
        }
    }

    reset_count
}

fn write_atomic_json_with_sync<T: serde::Serialize>(
    path: &Path,
    value: &T,
    sync_disk: bool,
) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let tmp_name = format!("{}.tmp.{}", file_name, Uuid::new_v4().simple());
    let tmp_path = path.with_file_name(tmp_name);

    let json = serde_json::to_string_pretty(value)?;
    {
        use std::io::Write;
        let mut file = fs::File::create(&tmp_path)
            .with_context(|| format!("failed creating temp file {:?}", tmp_path))?;
        file.write_all(json.as_bytes())?;
        if sync_disk {
            file.sync_all()?;
        }
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err).with_context(|| format!("failed renaming {:?} to {:?}", tmp_path, path));
    }

    Ok(())
}

pub(crate) fn write_atomic_json<T: serde::Serialize>(path: &Path, value: &T) -> Result<()> {
    write_atomic_json_with_sync(path, value, true)
}

pub(crate) fn write_atomic_json_fast<T: serde::Serialize>(path: &Path, value: &T) -> Result<()> {
    write_atomic_json_with_sync(path, value, false)
}

fn backup_corrupt_file(path: &Path) {
    if !path.exists() {
        return;
    }
    let stamp = Utc::now().format("%Y%m%d%H%M%S%3f");
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file.json");
    let backup_path = path.with_file_name(format!("{}.corrupt.{}", file_name, stamp));
    if fs::rename(path, &backup_path).is_err() {
        let _ = fs::copy(path, &backup_path);
        let _ = fs::remove_file(path);
    }
}

fn load_config_from_dir(dir: &Path) -> LocalConfig {
    let config_path = dir.join("config.json");
    if config_path.exists() {
        match fs::read_to_string(&config_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<LocalConfig>(&raw).ok())
        {
            Some(cfg) => return cfg.clamp(),
            None => {
                backup_corrupt_file(&config_path);
                return LocalConfig::default().clamp();
            }
        }
    }

    let legacy_path = dir.join("collector-config.json");
    if legacy_path.exists() {
        if let Ok(raw) = fs::read_to_string(&legacy_path) {
            if let Ok(legacy) = serde_json::from_str::<LegacyCollectorConfig>(&raw) {
                let mut cfg = LocalConfig::default();
                if let Some(v) = legacy.auto_refresh_enabled {
                    cfg.auto_refresh_enabled = v;
                }
                if let Some(v) = legacy.interval_minutes {
                    cfg.interval_minutes = v;
                }
                if let Some(v) = legacy.include_cloud_billing {
                    cfg.include_cloud_billing = v;
                }
                if let Some(v) = legacy.agy_bound_account_id {
                    cfg.agy_bound_account_id = Some(v);
                }
                let clamped = cfg.clamp();
                let _ = write_atomic_json(&config_path, &clamped);
                return clamped;
            }
        }
    }

    LocalConfig::default().clamp()
}

fn compute_sync_next_reset_at(
    explicit_next_reset_at: Option<&Option<String>>,
    status: Option<&str>,
    reset_type: &str,
    cooldown_hours: Option<f64>,
    daily_reset_time: Option<&str>,
    reset_day_of_month: Option<i32>,
    existing_next_reset_at: Option<&str>,
    now: DateTime<Utc>,
) -> Option<Option<String>> {
    if let Some(explicit) = explicit_next_reset_at {
        return Some(
            explicit
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.with_timezone(&Utc).to_rfc3339()),
        );
    }

    if status == Some("limited") {
        if reset_type == "rolling_cooldown" {
            return Some(Some(compute_cooldown_reset(cooldown_hours, now).to_rfc3339()));
        }
        if reset_type == "daily" || reset_type == "monthly_day" {
            let existing_future = parse_rfc3339_utc(existing_next_reset_at)
                .map(|dt| dt > now)
                .unwrap_or(false);
            if !existing_future {
                return Some(
                    compute_initial_next_reset_at(
                        reset_type,
                        daily_reset_time,
                        reset_day_of_month,
                        now,
                    )
                    .map(|dt| dt.to_rfc3339()),
                );
            }
        }
    } else if status == Some("full") && reset_type == "rolling_cooldown" {
        return Some(None);
    }

    None
}

impl AppStore {
    pub fn load_from_dir(dir: impl AsRef<Path>) -> Result<Self> {
        let data_dir = dir.as_ref().to_path_buf();
        fs::create_dir_all(&data_dir)?;

        #[cfg(target_os = "macos")]
        migrate_legacy_macos_data(&data_dir);

        let state_path = data_dir.join("state.json");
        let (mut state, state_existed_on_load) = if state_path.exists() {
            match fs::read_to_string(&state_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<LocalState>(&raw).ok())
            {
                Some(parsed) => (parsed, true),
                None => {
                    backup_corrupt_file(&state_path);
                    (LocalState::default(), false)
                }
            }
        } else {
            (LocalState::default(), false)
        };

        let config = load_config_from_dir(&data_dir);

        // A saved identity is evidence of a past reading, not of the current login.
        if let (Some(id), Some(email)) = (state.agy_verified_id.take(), state.active_agy_email.take()) {
            if let Some(account) = state.accounts.iter().find(|a| a.id == id) {
                let last_read = account.pools.iter()
                    .filter(|p| p.category == "antigravity" && p.last_updated_by == "api")
                    .filter_map(|p| parse_rfc3339_utc(Some(&p.updated_at))).max();
                if let Some(at) = last_read {
                    state.agy_verified_history.entry(id).or_insert((email, at));
                }
            }
        }

        let reset_count = apply_due_resets(&mut state, Utc::now());
        let store = Self {
            app_version: "0.0.0-test".to_string(),
            agy_polling: false,
            agy_login_busy: false,
            agy_login_url: None,
            agy_last_probe: None,
            agy_observed_email: None,
            agy_poll_error: None,
            data_dir,
            state,
            config,
            state_existed_on_load,
        };
        if reset_count > 0 {
            store.save_atomic()?;
        }

        Ok(store)
    }

    pub fn save_atomic(&self) -> Result<()> {
        write_atomic_json(&self.data_dir.join("state.json"), &self.state)
    }

    pub fn save_config_atomic(&self) -> Result<()> {
        write_atomic_json(&self.data_dir.join("config.json"), &self.config)
    }

    pub fn profiles_dir(&self) -> PathBuf {
        self.data_dir.join("profiles")
    }

    pub fn account_profile_dir(&self, account_id: &str) -> PathBuf {
        let safe_id: String = account_id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        self.profiles_dir().join(safe_id)
    }

    pub fn has_account_profile(&self, account_id: &str) -> bool {
        self.account_profile_dir(account_id).is_dir()
    }

    pub fn list_orphan_profile_ids(&self) -> Vec<String> {
        let dir = self.profiles_dir();
        let Ok(entries) = fs::read_dir(dir) else {
            return Vec::new();
        };
        let mut ids: Vec<String> = entries
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| !name.starts_with('.') && !name.starts_with("pending-"))
            .filter(|name| Uuid::parse_str(name).is_ok())
            .collect();
        ids.sort();
        ids
    }

    pub fn mark_account_sync_failure(
        &mut self,
        account_id: &str,
        sync_status: &str,
        error_msg: &str,
        now: DateTime<Utc>,
    ) -> Result<LocalAccount> {
        apply_due_resets(&mut self.state, now);
        let now_iso = now.to_rfc3339();
        let Some(acc) = self.state.accounts.iter_mut().find(|a| a.id == account_id) else {
            bail!("账号不存在: {}", account_id);
        };
        acc.sync_status = sync_status.to_string();
        acc.last_sync_error = Some(error_msg.to_string());
        acc.updated_at = now_iso;
        let updated = acc.clone();
        self.save_atomic()?;
        Ok(updated)
    }

    /// Every read MUST evaluate due resets before returning state.
    pub fn read_state_with_resets(&mut self, now: DateTime<Utc>) -> Result<&LocalState> {
        let count = apply_due_resets(&mut self.state, now);
        if count > 0 {
            self.save_atomic()?;
        }
        Ok(&self.state)
    }

    pub fn cleanup_manual_pools(&mut self) -> Result<usize> {
        let now = Utc::now();
        apply_due_resets(&mut self.state, now);

        let mut removed = 0usize;
        for account in &mut self.state.accounts {
            let before = account.pools.len();
            account.pools.retain(|p| p.last_updated_by != "manual");
            removed += before.saturating_sub(account.pools.len());
        }

        if removed > 0 {
            self.save_atomic()?;
        }
        Ok(removed)
    }

    pub fn update_pool_calibration(
        &mut self,
        pool_id: &str,
        patch: PoolCalibrationPatch,
        now: DateTime<Utc>,
    ) -> Result<LocalPool> {
        apply_due_resets(&mut self.state, now);
        let now_iso = now.to_rfc3339();

        let mut updated_pool: Option<LocalPool> = None;

        for account in &mut self.state.accounts {
            let Some(pool) = account.pools.iter_mut().find(|p| p.id == pool_id) else {
                continue;
            };

            let mut next_status = patch.status.clone();
            let mut next_percentage = patch.percentage.map(clamp_percentage);

            if pool.mode == "status" {
                if let (Some(pct), None) = (next_percentage, next_status.as_ref()) {
                    next_status = Some(percentage_to_status(pct));
                } else if let (Some(st), None) = (next_status.as_deref(), next_percentage) {
                    next_percentage = Some(status_to_percentage(st));
                }
            }

            let next_reset_patch: Option<Option<String>> = if let Some(explicit) = patch.next_reset_at {
                Some(
                    explicit
                        .as_deref()
                        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                        .map(|dt| dt.with_timezone(&Utc).to_rfc3339()),
                )
            } else if let Some(mins) = patch.adjust_minutes {
                let base = parse_rfc3339_utc(pool.next_reset_at.as_deref())
                    .filter(|dt| *dt > now)
                    .unwrap_or(now);
                Some(Some((base + Duration::minutes(mins)).to_rfc3339()))
            } else if next_status.as_deref() == Some("limited") {
                if pool.reset_type == "rolling_cooldown" {
                    Some(Some(
                        compute_cooldown_reset(pool.cooldown_hours, now).to_rfc3339(),
                    ))
                } else if pool.reset_type == "daily" || pool.reset_type == "monthly_day" {
                    let existing_future = parse_rfc3339_utc(pool.next_reset_at.as_deref())
                        .map(|dt| dt > now)
                        .unwrap_or(false);
                    if !existing_future {
                        Some(
                            compute_initial_next_reset_at(
                                &pool.reset_type,
                                pool.daily_reset_time.as_deref(),
                                pool.reset_day_of_month,
                                now,
                            )
                            .map(|dt| dt.to_rfc3339()),
                        )
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else if next_status.as_deref() == Some("full")
                && next_percentage.unwrap_or(100.0) >= 100.0
                && pool.reset_type == "rolling_cooldown"
            {
                Some(None)
            } else {
                None
            };

            let next_remaining = if let Some(val) = patch.remaining_value {
                Some(round_4(val))
            } else if let Some(delta) = patch.delta {
                let base = pool.remaining_value.unwrap_or(0.0);
                Some(round_4(base + delta))
            } else {
                None
            };

            if pool.mode == "numeric" {
                let eff_total = pool.total_value.unwrap_or(0.0);
                let eff_rem = next_remaining.or(pool.remaining_value).unwrap_or(0.0);
                if eff_total > 0.0 && next_percentage.is_none() {
                    next_percentage = Some(clamp_percentage((eff_rem / eff_total) * 100.0));
                }
            }

            if let Some(st) = next_status {
                pool.status = Some(st);
            }
            if let Some(pct) = next_percentage {
                pool.percentage = Some(pct);
            }
            if let Some(rem) = next_remaining {
                pool.remaining_value = Some(rem);
            }
            if let Some(reset_opt) = next_reset_patch {
                pool.next_reset_at = reset_opt;
            }
            pool.last_updated_by = "manual".to_string();
            pool.updated_at = now_iso.clone();

            account.updated_at = now_iso.clone();
            updated_pool = Some(pool.clone());
            break;
        }

        let Some(pool) = updated_pool else {
            bail!("额度池不存在: {}", pool_id);
        };

        self.save_atomic()?;
        Ok(pool)
    }

    pub fn upsert_account_from_batch(
        &mut self,
        input: BatchSyncInput,
        account_id_hint: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<LocalAccount> {
        let mut next = self.state.clone();
        let result = apply_batch_sync_to_state(&mut next, input, account_id_hint, now)?;
        write_atomic_json(&self.data_dir.join("state.json"), &next)?;
        self.state = next;
        Ok(result)
    }

    pub fn add_local_accounts(&mut self, emails: Vec<String>, now: DateTime<Utc>) -> Result<()> {
        self.read_state_with_resets(now)?;
        let mut next = self.state.clone();
        for raw in emails {
            let email = raw.trim().to_ascii_lowercase();
            if !crate::accounts::valid_email(&email) { bail!("邮箱格式不正确"); }
            if next.accounts.iter().any(|a| [a.email_hint.as_ref(), a.account_key.as_ref()]
                .into_iter().flatten().any(|s| s.trim().eq_ignore_ascii_case(&email))) {
                continue;
            }
            if next.accounts.len() >= 100 { bail!("最多可保存 100 个账号"); }
            apply_batch_sync_to_state(&mut next, BatchSyncInput {
                account_key: email.clone(),
                source: Some("manual".into()),
                account: Some(crate::models::BatchAccountMetaInput {
                    email_hint: Some(email), ..Default::default()
                }),
                sync_status: Some("manual".into()), sync_error: None, pools: vec![],
            }, None, now)?;
        }
        if next.accounts.len() == self.state.accounts.len() { bail!("账号已在面板中"); }
        write_atomic_json(&self.data_dir.join("state.json"), &next)?;
        self.state = next;
        Ok(())
    }

    pub fn add_manual_pool(&mut self, account_id: &str, pool: BatchPoolInput, now: DateTime<Utc>) -> Result<()> {
        self.read_state_with_resets(now)?;
        let mut next = self.state.clone();
        let Some(acc) = next.accounts.iter_mut().find(|a| a.id == account_id) else { bail!("账号不存在"); };
        if acc.pools.iter().any(|p| p.pool_key == pool.pool_key) { bail!("已有此项额度，请直接点卡片修改"); }
        let valid = match pool.mode.as_deref() {
            Some("numeric") => pool.remaining_value.is_some_and(|n| (0.0..=10_000_000.0).contains(&n)),
            Some("status") => pool.percentage.is_some_and(|n| (0.0..=100.0).contains(&n)),
            _ => false,
        };
        if !valid || pool.pool_key.is_empty() { bail!("请输入有效的剩余额度"); }
        let mut sort = acc.pools.iter().map(|p| p.sort_order).max().unwrap_or(-1);
        let now_iso = now.to_rfc3339();
        upsert_pool_in_account(acc, account_id, pool, &mut sort, now, &now_iso);
        if let Some(saved) = acc.pools.last_mut() { saved.last_updated_by = "manual".into(); }
        acc.updated_at = now_iso;
        write_atomic_json(&self.data_dir.join("state.json"), &next)?;
        self.state = next;
        Ok(())
    }

    pub fn rename_account(
        &mut self,
        account_id: &str,
        patch: AccountRenamePatch,
        now: DateTime<Utc>,
    ) -> Result<LocalAccount> {
        apply_due_resets(&mut self.state, now);
        let now_iso = now.to_rfc3339();

        let mut next = self.state.clone();
        let Some(acc) = next.accounts.iter_mut().find(|a| a.id == account_id) else {
            bail!("账号不存在: {}", account_id);
        };

        if let Some(name) = patch.name {
            let trimmed = name.trim();
            if trimmed.is_empty() {
                bail!("账号别名不能为空");
            }
            acc.name = trimmed.chars().take(60).collect();
        }
        if let Some(color) = patch.color_tag {
            let trimmed = color.trim();
            if trimmed.len() == 7
                && trimmed.starts_with('#')
                && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit())
            {
                acc.color_tag = trimmed.to_string();
            }
        }
        if let Some(email_opt) = patch.email_hint {
            acc.email_hint = email_opt
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
        }
        if let Some(tier) = patch.plan_tier {
            if matches!(
                tier.as_str(),
                "AI Pro" | "AI Ultra" | "AI Plus" | "Custom"
            ) {
                acc.plan_tier = tier;
            }
        }
        if let Some(day) = patch.billing_day {
            if day.is_some_and(|d| !(1..=31).contains(&d)) { bail!("扣费日应为 1 至 31"); }
            acc.billing_day = day;
        }
        if let Some(value) = patch.renewal_date { acc.renewal_date = value; }
        if let Some(value) = patch.expiry_date { acc.expiry_date = value; }
        if acc.renewal_date.is_some() && acc.expiry_date.is_some() {
            bail!("请选择续费或到期中的一种");
        }
        if let Some(date) = acc.renewal_date.as_ref().or(acc.expiry_date.as_ref()) {
            if date.len() != 10 || NaiveDate::parse_from_str(date, "%Y-%m-%d").is_err() {
                bail!("订阅日期无效");
            }
        }
        if let Some(cost) = patch.monthly_cost {
            if cost.is_some_and(|v| !(0.0..=100_000.0).contains(&v)) { bail!("月费超出范围"); }
            acc.monthly_cost = cost;
        }
        if let Some(currency) = patch.currency {
            if !matches!(currency.as_str(), "USD" | "CNY") { bail!("不支持的币种"); }
            acc.currency = Some(currency);
        }
        acc.updated_at = now_iso;
        let updated = acc.clone();
        write_atomic_json(&self.data_dir.join("state.json"), &next)?;
        self.state = next;
        Ok(updated)
    }

    pub fn delete_account(&mut self, account_id: &str) -> Result<()> {
        apply_due_resets(&mut self.state, Utc::now());
        let removed_acc = self
            .state
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .cloned();
        let Some(removed) = removed_acc else {
            bail!("账号不存在: {}", account_id);
        };
        self.state.accounts.retain(|a| a.id != account_id);
        for (idx, acc) in self.state.accounts.iter_mut().enumerate() {
            acc.sort_order = idx as i32;
        }

        self.state.agy_verified_history.remove(account_id);
        if self.state.agy_verified_id.as_deref()==Some(account_id) { self.state.agy_verified_id=None; }
        let mut config_changed = false;
        if self.config.agy_bound_account_id.as_deref() == Some(account_id) {
            self.config.agy_bound_account_id = None;
            self.config.agy_binding_confirmed = false;
            config_changed = true;
        }
        if self.config.chrome_profile_bindings.remove(account_id).is_some() {
            config_changed = true;
        }
        if config_changed {
            self.save_config_atomic()?;
        }

        if let Some(active_email) = self.state.active_agy_email.as_deref() {
            let matches_removed = removed
                .account_key
                .as_deref()
                .map(|k| k.trim().eq_ignore_ascii_case(active_email))
                .unwrap_or(false)
                || removed
                    .email_hint
                    .as_deref()
                    .map(|e| e.trim().eq_ignore_ascii_case(active_email))
                    .unwrap_or(false);
            let still_exists = self.state.accounts.iter().any(|a| {
                a.account_key
                    .as_deref()
                    .map(|k| k.trim().eq_ignore_ascii_case(active_email))
                    .unwrap_or(false)
                    || a.email_hint
                        .as_deref()
                        .map(|e| e.trim().eq_ignore_ascii_case(active_email))
                        .unwrap_or(false)
            });
            if matches_removed && !still_exists {
                self.state.active_agy_email = None;
            }
        }

        self.save_atomic()?;
        let profile_dir = self.account_profile_dir(account_id);
        if profile_dir.exists() {
            let _ = fs::remove_dir_all(&profile_dir);
        }
        Ok(())
    }

    pub fn reorder_accounts(&mut self, ordered_ids: &[String], now: DateTime<Utc>) -> Result<()> {
        apply_due_resets(&mut self.state, now);
        if ordered_ids.is_empty() {
            bail!("排序列表不能为空");
        }

        let mut reordered: Vec<LocalAccount> = Vec::with_capacity(self.state.accounts.len());
        let mut used = std::collections::HashSet::new();

        for id in ordered_ids {
            if let Some(acc) = self.state.accounts.iter().find(|a| &a.id == id) {
                if used.insert(acc.id.clone()) {
                    reordered.push(acc.clone());
                }
            }
        }
        for acc in &self.state.accounts {
            if !used.contains(&acc.id) {
                reordered.push(acc.clone());
            }
        }
        for (idx, acc) in reordered.iter_mut().enumerate() {
            acc.sort_order = idx as i32;
        }
        self.state.accounts = reordered;
        self.save_atomic()?;
        Ok(())
    }

    pub fn dismiss_alert(&mut self, input: AlertDismissInput, now: DateTime<Utc>) -> Result<()> {
        apply_due_resets(&mut self.state, now);

        match input.kind.as_str() {
            "reset_expiring" => {
                let pool_id = input
                    .pool_id
                    .as_deref()
                    .context("忽略清零预警必须提供 poolId")?;
                let mut found = false;
                for acc in &mut self.state.accounts {
                    if acc.id != input.account_id {
                        continue;
                    }
                    if let Some(pool) = acc.pools.iter_mut().find(|p| p.id == pool_id) {
                        let ref_dt =
                            parse_rfc3339_utc(pool.next_reset_at.as_deref()).unwrap_or(now);
                        pool.alert_dismissed_cycle = Some(get_reset_cycle_key(ref_dt));
                        found = true;
                        break;
                    }
                }
                if !found {
                    bail!("额度池不存在: {}", pool_id);
                }
            }
            "billing_due" => {
                let Some(acc) = self
                    .state
                    .accounts
                    .iter_mut()
                    .find(|a| a.id == input.account_id)
                else {
                    bail!("账号不存在: {}", input.account_id);
                };
                let cycle_key = acc.expiry_date.clone().or_else(|| acc.renewal_date.clone())
                    .unwrap_or_else(|| get_billing_cycle_key(acc.billing_day.unwrap_or(1), now));
                acc.billing_alert_dismissed_cycle = Some(cycle_key);
            }
            other => bail!("不支持的提醒类型: {}", other),
        }

        self.save_atomic()?;
        Ok(())
    }

    pub fn update_config(&mut self, patch: DesktopConfigPatch) -> Result<LocalConfig> {
        let mut next = self.config.clone();
        if let Some(v) = patch.theme {
            next.theme = v;
        }
        if let Some(v) = patch.hotkey {
            next.hotkey = v;
        }
        if let Some(v) = patch.autostart_enabled {
            next.autostart_enabled = v;
        }
        if let Some(v) = patch.auto_refresh_enabled {
            next.auto_refresh_enabled = v;
        }
        if let Some(v) = patch.interval_minutes {
            next.interval_minutes = v;
        }
        if let Some(v) = patch.max_concurrency {
            next.max_concurrency = v;
        }
        if let Some(v) = patch.include_cloud_billing {
            next.include_cloud_billing = v;
        }
        if let Some(v) = patch.tray_show_remaining {
            next.tray_show_remaining = v;
        }
        if let Some(v) = patch.agy_bound_account_id {
            if v.as_ref().is_some_and(|id| !self.state.accounts.iter().any(|a| &a.id == id)) {
                bail!("Antigravity 目标账号已移除");
            }
            next.agy_binding_confirmed = v.is_some();
            next.agy_bound_account_id = v;
        }
        if let Some(v) = patch.selected_account_id {
            next.selected_account_id = v;
        }
        if let Some(v) = patch.agy_login_no_browser {
            next.agy_login_no_browser = v;
        }
        if let Some(v) = patch.cloud_sync_url {
            next.cloud_sync_url = v;
        }
        if let Some(v) = patch.cloud_sync_api_key {
            next.cloud_sync_api_key = v;
        }

        self.config = next.clamp();
        self.save_config_atomic()?;
        Ok(self.config.clone())
    }

    pub fn save_window_bounds(&mut self, bounds: WindowBounds) -> Result<()> {
        let mut next = self.config.clone();
        next.window_bounds = Some(bounds);
        let clamped = next.clamp();
        if self.config.window_bounds == clamped.window_bounds {
            return Ok(());
        }
        self.config = clamped;
        self.save_config_atomic()?;
        Ok(())
    }

    pub fn set_account_chrome_profile(
        &mut self,
        account_id: &str,
        profile_dir: Option<String>,
    ) -> Result<LocalConfig> {
        if !self.state.accounts.iter().any(|a| a.id == account_id) {
            bail!("账号不存在: {}", account_id);
        }
        match profile_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(dir) => {
                if !crate::accounts::is_valid_chrome_profile_dir(dir) {
                    bail!("无效的 Chrome 个人资料目录: {}", dir);
                }
                self.config
                    .chrome_profile_bindings
                    .insert(account_id.to_string(), dir.to_string());
            }
            None => {
                self.config.chrome_profile_bindings.remove(account_id);
            }
        }
        self.config = self.config.clone().clamp();
        self.save_config_atomic()?;
        Ok(self.config.clone())
    }

    pub fn export_backup_json(&mut self, now: DateTime<Utc>) -> Result<String> {
        let state = self.read_state_with_resets(now)?;

        let payload = serde_json::json!({
            "schemaVersion": 2,
            "exportedAt": now.to_rfc3339(),
            "settings": {
                "defaultResetAlertDays": state.settings.default_reset_alert_days,
                "billingAlertDays": state.settings.billing_alert_days,
                "expiringSoonHours": state.settings.expiring_soon_hours,
            },
            "accounts": state.accounts,
        });
        Ok(serde_json::to_string_pretty(&payload)?)
    }

    pub fn import_backup_json(&mut self, raw_json: &str, now: DateTime<Utc>) -> Result<()> {
        let payload: BackupPayload =
            serde_json::from_str(raw_json).context("无效的 JSON 备份文件内容")?;

        if payload.schema_version != 1 && payload.schema_version != 2 {
            bail!("不支持的备份 schemaVersion: {}", payload.schema_version);
        }

        let now_iso = now.to_rfc3339();
        let mut next_accounts = Vec::with_capacity(payload.accounts.len());

        for (acc_idx, acc_in) in payload.accounts.into_iter().enumerate() {
            let acc_name = acc_in.name.trim().to_string();
            if acc_name.is_empty() {
                bail!("备份中存在空的账号名称");
            }
            let acc_id = acc_in
                .id
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| Uuid::new_v4().to_string());

            let mut pools = Vec::with_capacity(acc_in.pools.len());
            for (pool_idx, p_in) in acc_in.pools.into_iter().enumerate() {
                pools.push(LocalPool {
                    id: p_in
                        .id
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| Uuid::new_v4().to_string()),
                    account_id: acc_id.clone(),
                    category: p_in.category,
                    layer: p_in.layer,
                    enabled: p_in.enabled,
                    name: p_in.name,
                    pool_key: p_in.pool_key,
                    mode: p_in.mode,
                    status: p_in.status,
                    percentage: p_in.percentage,
                    remaining_value: p_in.remaining_value,
                    total_value: p_in.total_value,
                    unit: p_in.unit,
                    quick_step: p_in.quick_step,
                    quick_step_secondary: p_in.quick_step_secondary,
                    reset_type: p_in.reset_type,
                    cooldown_hours: p_in.cooldown_hours,
                    daily_reset_time: p_in.daily_reset_time,
                    reset_day_of_month: p_in.reset_day_of_month,
                    window_hours: p_in.window_hours,
                    window_label: p_in.window_label,
                    next_reset_at: p_in.next_reset_at,
                    alert_days_before_reset: p_in.alert_days_before_reset,
                    alert_dismissed_cycle: p_in.alert_dismissed_cycle,
                    sort_order: if p_in.sort_order == 0 && pool_idx > 0 {
                        pool_idx as i32
                    } else {
                        p_in.sort_order
                    },
                    last_updated_by: p_in.last_updated_by,
                    updated_at: now_iso.clone(),
                });
            }

            next_accounts.push(LocalAccount {
                id: acc_id,
                account_key: acc_in
                    .account_key
                    .as_deref()
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| !s.is_empty()),
                name: acc_name,
                email_hint: acc_in.email_hint,
                chrome_profile: acc_in.chrome_profile,
                color_tag: acc_in.color_tag,
                plan_tier: acc_in.plan_tier,
                ecosystem_tags: acc_in.ecosystem_tags,
                billing_day: acc_in.billing_day,
                renewal_date: acc_in.renewal_date,
                expiry_date: acc_in.expiry_date,
                monthly_cost: acc_in.monthly_cost,
                currency: acc_in.currency.or_else(|| Some("USD".to_string())),
                billing_provider: acc_in.billing_provider,
                billing_alert_dismissed_cycle: acc_in.billing_alert_dismissed_cycle,
                last_synced_at: acc_in.last_synced_at,
                sync_status: acc_in.sync_status,
                last_sync_error: acc_in.last_sync_error,
                sort_order: if acc_in.sort_order == 0 && acc_idx > 0 {
                    acc_idx as i32
                } else {
                    acc_in.sort_order
                },
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
                pools,
            });
        }

        self.state.accounts = next_accounts;
        if let Some(s) = payload.settings {
            self.state.settings = LocalSettings {
                id: "default".to_string(),
                default_reset_alert_days: s.default_reset_alert_days.clamp(0, 30),
                billing_alert_days: s.billing_alert_days.clamp(0, 30),
                expiring_soon_hours: s.expiring_soon_hours.clamp(1, 24),
                updated_at: now_iso,
            };
        }

        apply_due_resets(&mut self.state, now);
        self.save_atomic()?;
        Ok(())
    }
}

pub(crate) fn apply_batch_sync_to_state(
    state: &mut LocalState,
    input: BatchSyncInput,
    account_id_hint: Option<&str>,
    now: DateTime<Utc>,
) -> Result<LocalAccount> {
    apply_due_resets(state, now);

    let normalized_key = input.account_key.trim().to_lowercase();
    if normalized_key.is_empty() {
        bail!("accountKey 不能为空");
    }

    let now_iso = now.to_rfc3339();
    let sync_status = input
        .sync_status
        .clone()
        .unwrap_or_else(|| "synced".to_string());

    let found_idx = account_id_hint
        .and_then(|hint| state.accounts.iter().position(|a| a.id == hint))
        .or_else(|| {
            state
                .accounts
                .iter()
                .position(|a| a.account_key.as_deref() == Some(normalized_key.as_str()))
        })
        .or_else(|| {
            state.accounts.iter().position(|a| {
                a.account_key.is_none()
                    && a.email_hint
                        .as_deref()
                        .map(|e| e.trim().to_lowercase() == normalized_key)
                        .unwrap_or(false)
            })
        });

    let can_upgrade_key = if let Some(idx) = found_idx {
        let acc = &state.accounts[idx];
        let has_synthetic = acc
            .account_key
            .as_deref()
            .map(|k| k.starts_with("account:"))
            .unwrap_or(true);
        has_synthetic
            && !normalized_key.starts_with("account:")
            && !state.accounts.iter().enumerate().any(|(i, other)| {
                i != idx && other.account_key.as_deref() == Some(normalized_key.as_str())
            })
    } else {
        false
    };

    let agy_only = matches!(input.source.as_deref(), Some("statusline" | "stop_hook" | "agy_cli"));
    let account_idx = if let Some(idx) = found_idx {
        let acc = &mut state.accounts[idx];
        // Quota-only updates from other environments must preserve local account keys.
        if can_upgrade_key && !(agy_only && input.account.is_none()) {
            acc.account_key = Some(normalized_key.clone());
        }
        if let Some(meta) = &input.account {
            if let Some(v) = &meta.email_hint {
                acc.email_hint = Some(v.clone());
            }
            if let Some(v) = &meta.chrome_profile {
                acc.chrome_profile = Some(v.clone());
            }
            if let Some(v) = &meta.plan_tier {
                acc.plan_tier = v.clone();
            }
            if let Some(v) = &meta.billing_provider {
                acc.billing_provider = Some(v.clone());
            }
            if let Some(v) = meta.monthly_cost {
                acc.monthly_cost = Some(v);
            }
            if let Some(v) = &meta.currency {
                acc.currency = Some(v.clone());
            }
            if meta.renewal_date.is_some() || meta.expiry_date.is_some() {
                acc.renewal_date = meta.renewal_date.clone();
                acc.expiry_date = meta.expiry_date.clone();
            }
            if let Some(v) = meta.billing_day {
                acc.billing_day = Some(v);
            }
        }
        // Google browser login and its last successful refresh belong to the web collector.
        if !agy_only {
            if sync_status == "synced" {
                acc.last_synced_at = Some(now_iso.clone());
            }
            acc.sync_status = sync_status.clone();
            acc.last_sync_error = input.sync_error.clone();
        }
        acc.updated_at = now_iso.clone();
        idx
    } else {
        let next_sort = state
            .accounts
            .iter()
            .map(|a| a.sort_order)
            .max()
            .unwrap_or(-1)
            + 1;
        let color_tag =
            DEFAULT_COLOR_CYCLE[(next_sort.max(0) as usize) % DEFAULT_COLOR_CYCLE.len()];
        let meta = input.account.as_ref();
        let default_name = meta
            .and_then(|m| m.default_name.clone())
            .unwrap_or_else(|| {
                normalized_key
                    .split('@')
                    .next()
                    .unwrap_or(&normalized_key)
                    .to_string()
            });
        let new_id = account_id_hint
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let new_acc = LocalAccount {
            id: new_id,
            account_key: Some(normalized_key.clone()),
            name: default_name,
            email_hint: meta.and_then(|m| m.email_hint.clone()),
            chrome_profile: meta.and_then(|m| m.chrome_profile.clone()),
            color_tag: color_tag.to_string(),
            plan_tier: meta
                .and_then(|m| m.plan_tier.clone())
                .unwrap_or_else(|| "Custom".to_string()),
            ecosystem_tags: Vec::new(),
            billing_day: meta.and_then(|m| m.billing_day),
            renewal_date: meta.and_then(|m| m.renewal_date.clone()),
            expiry_date: meta.and_then(|m| m.expiry_date.clone()),
            monthly_cost: meta.and_then(|m| m.monthly_cost),
            currency: Some(
                meta.and_then(|m| m.currency.clone())
                    .unwrap_or_else(|| "USD".to_string()),
            ),
            billing_provider: meta.and_then(|m| m.billing_provider.clone()),
            billing_alert_dismissed_cycle: None,
            last_synced_at: if !agy_only && sync_status == "synced" {
                Some(now_iso.clone())
            } else {
                None
            },
            sync_status: if agy_only { "manual".into() } else { sync_status },
            last_sync_error: input.sync_error.clone(),
            sort_order: next_sort,
            created_at: now_iso.clone(),
            updated_at: now_iso.clone(),
            pools: Vec::new(),
        };
        state.accounts.push(new_acc);
        state.accounts.len() - 1
    };

    let acc = &mut state.accounts[account_idx];
    let account_id = acc.id.clone();
    let mut max_sort = acc.pools.iter().map(|p| p.sort_order).max().unwrap_or(-1);

    for pool_in in input.pools {
        upsert_pool_in_account(acc, &account_id, pool_in, &mut max_sort, now, &now_iso);
    }

    acc.pools.sort_by_key(|p| p.sort_order);
    Ok(acc.clone())
}

fn upsert_pool_in_account(
    acc: &mut LocalAccount,
    account_id: &str,
    pool_in: BatchPoolInput,
    max_sort: &mut i32,
    now: DateTime<Utc>,
    now_iso: &str,
) {
    if let Some(existing) = acc
        .pools
        .iter_mut()
        .find(|p| p.pool_key == pool_in.pool_key)
    {
        let mode = pool_in.mode.clone().unwrap_or_else(|| existing.mode.clone());
        let mut next_status = pool_in.status.clone();
        let mut next_pct = pool_in.percentage.map(clamp_percentage);

        if mode == "status" {
            if let (Some(pct), None) = (next_pct, next_status.as_ref()) {
                next_status = Some(percentage_to_status(pct));
            } else if let (Some(st), None) = (next_status.as_deref(), next_pct) {
                next_pct = Some(status_to_percentage(st));
            }
        } else {
            let eff_rem = pool_in
                .remaining_value
                .or(existing.remaining_value)
                .unwrap_or(0.0);
            let eff_tot = pool_in.total_value.or(existing.total_value).unwrap_or(0.0);
            if eff_tot > 0.0 && next_pct.is_none() {
                next_pct = Some(clamp_percentage((eff_rem / eff_tot) * 100.0));
            }
        }

        let reset_type = pool_in
            .reset_type
            .clone()
            .unwrap_or_else(|| existing.reset_type.clone());
        let next_reset = compute_sync_next_reset_at(
            pool_in.next_reset_at.as_ref(),
            next_status.as_deref(),
            &reset_type,
            pool_in.cooldown_hours.or(existing.cooldown_hours),
            pool_in
                .daily_reset_time
                .as_deref()
                .or(existing.daily_reset_time.as_deref()),
            pool_in.reset_day_of_month.or(existing.reset_day_of_month),
            existing.next_reset_at.as_deref(),
            now,
        );

        if let Some(v) = pool_in.name {
            existing.name = v;
        }
        if let Some(v) = pool_in.category {
            existing.category = v;
        }
        if let Some(v) = pool_in.layer {
            existing.layer = v;
        }
        if let Some(v) = pool_in.mode {
            existing.mode = v;
        }
        if let Some(v) = next_status {
            existing.status = Some(v);
        }
        if let Some(v) = next_pct {
            existing.percentage = Some(v);
        }
        if let Some(v) = pool_in.remaining_value {
            existing.remaining_value = Some(round_4(v));
        }
        if let Some(v) = pool_in.total_value {
            existing.total_value = Some(v);
        }
        if let Some(v) = pool_in.unit {
            existing.unit = Some(v);
        }
        if let Some(v) = pool_in.quick_step {
            existing.quick_step = Some(v);
        }
        if let Some(v) = pool_in.quick_step_secondary {
            existing.quick_step_secondary = Some(v);
        }
        if let Some(v) = pool_in.reset_type {
            existing.reset_type = v;
        }
        if let Some(v) = pool_in.cooldown_hours {
            existing.cooldown_hours = Some(v);
        }
        if let Some(v) = pool_in.daily_reset_time {
            existing.daily_reset_time = Some(v);
        }
        if let Some(v) = pool_in.reset_day_of_month {
            existing.reset_day_of_month = Some(v);
        }
        if let Some(v) = pool_in.window_hours {
            existing.window_hours = Some(v);
        }
        if let Some(v) = pool_in.window_label {
            existing.window_label = Some(v);
        }
        if let Some(nr) = next_reset {
            existing.next_reset_at = nr;
        }
        existing.enabled = true;
        existing.last_updated_by = "api".to_string();
        existing.updated_at = now_iso.to_string();
        return;
    }

    *max_sort += 1;
    let inferred_mode = pool_in.mode.unwrap_or_else(|| {
        if pool_in.remaining_value.is_some() || pool_in.total_value.is_some() {
            "numeric".to_string()
        } else {
            "status".to_string()
        }
    });
    let reset_type = pool_in.reset_type.unwrap_or_else(|| {
        if inferred_mode == "numeric" {
            "monthly_day".to_string()
        } else {
            "rolling_cooldown".to_string()
        }
    });

    let mut status = pool_in.status;
    let mut pct = pool_in.percentage.map(clamp_percentage);

    if inferred_mode == "status" {
        match (pct, status.as_deref()) {
            (Some(p), None) => status = Some(percentage_to_status(p)),
            (None, Some(s)) => pct = Some(status_to_percentage(s)),
            (None, None) => {
                status = Some("full".to_string());
                pct = Some(100.0);
            }
            _ => {}
        }
    } else {
        let rem = pool_in.remaining_value.or(pool_in.total_value).unwrap_or(0.0);
        let tot = pool_in.total_value.unwrap_or(0.0);
        if tot > 0.0 && pct.is_none() {
            pct = Some(clamp_percentage((rem / tot) * 100.0));
        }
    }

    let next_reset = compute_sync_next_reset_at(
        pool_in.next_reset_at.as_ref(),
        status.as_deref(),
        &reset_type,
        pool_in.cooldown_hours.or(Some(5.0)),
        pool_in.daily_reset_time.as_deref().or(Some("00:00")),
        pool_in.reset_day_of_month.or(Some(1)),
        None,
        now,
    )
    .unwrap_or_else(|| {
        compute_initial_next_reset_at(
            &reset_type,
            pool_in.daily_reset_time.as_deref(),
            pool_in.reset_day_of_month,
            now,
        )
        .map(|dt| dt.to_rfc3339())
    });

    let rem_val = if inferred_mode == "numeric" {
        pool_in.remaining_value.map(round_4)
    } else {
        None
    };
    let tot_val = if inferred_mode == "numeric" {
        pool_in.total_value
    } else {
        None
    };

    let dated_grant = pool_in.pool_key.starts_with("cloud_grant_") || pool_in.pool_key.starts_with("colab_expiry_");
    acc.pools.push(LocalPool {
        id: Uuid::new_v4().to_string(),
        account_id: account_id.to_string(),
        category: pool_in.category.unwrap_or_else(|| "custom".to_string()),
        layer: pool_in.layer.unwrap_or_else(|| "core".to_string()),
        enabled: true,
        name: pool_in.name.unwrap_or_else(|| pool_in.pool_key.clone()),
        pool_key: pool_in.pool_key,
        mode: inferred_mode,
        status: if status.is_some() { status } else { None },
        percentage: pct,
        remaining_value: rem_val,
        total_value: tot_val,
        unit: pool_in.unit,
        quick_step: pool_in.quick_step,
        quick_step_secondary: pool_in.quick_step_secondary,
        reset_type: reset_type.clone(),
        cooldown_hours: pool_in.cooldown_hours,
        daily_reset_time: pool_in.daily_reset_time,
        reset_day_of_month: pool_in.reset_day_of_month,
        window_hours: pool_in.window_hours,
        window_label: pool_in.window_label,
        next_reset_at: next_reset,
        alert_days_before_reset: if reset_type == "monthly_day" || dated_grant { 5 } else { 0 },
        alert_dismissed_cycle: None,
        sort_order: *max_sort,
        last_updated_by: "api".to_string(),
        updated_at: now_iso.to_string(),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use tempfile::tempdir;

    fn sample_pool(
        id: &str,
        account_id: &str,
        pool_key: &str,
        mode: &str,
        reset_type: &str,
        last_updated_by: &str,
    ) -> LocalPool {
        LocalPool {
            id: id.to_string(),
            account_id: account_id.to_string(),
            category: "antigravity".to_string(),
            layer: "core".to_string(),
            enabled: true,
            name: pool_key.to_string(),
            pool_key: pool_key.to_string(),
            mode: mode.to_string(),
            status: if mode == "status" {
                Some("limited".to_string())
            } else {
                None
            },
            percentage: Some(0.0),
            remaining_value: if mode == "numeric" { Some(120.0) } else { None },
            total_value: if mode == "numeric" { Some(1000.0) } else { None },
            unit: if mode == "numeric" {
                Some("Credits".to_string())
            } else {
                None
            },
            quick_step: None,
            quick_step_secondary: None,
            reset_type: reset_type.to_string(),
            cooldown_hours: Some(5.0),
            daily_reset_time: None,
            reset_day_of_month: if reset_type == "monthly_day" {
                Some(15)
            } else {
                None
            },
            window_hours: Some(5.0),
            window_label: Some("5h".to_string()),
            next_reset_at: None,
            alert_days_before_reset: 0,
            alert_dismissed_cycle: None,
            sort_order: 0,
            last_updated_by: last_updated_by.to_string(),
            updated_at: "2026-04-01T00:00:00Z".to_string(),
        }
    }

    fn sample_account(id: &str, pools: Vec<LocalPool>) -> LocalAccount {
        LocalAccount {
            id: id.to_string(),
            account_key: Some("alpha@gmail.com".to_string()),
            name: "Alpha".to_string(),
            email_hint: Some("alpha@gmail.com".to_string()),
            chrome_profile: None,
            color_tag: "#06B6D4".to_string(),
            plan_tier: "AI Pro".to_string(),
            ecosystem_tags: vec![],
            billing_day: Some(15),
            renewal_date: None,
            expiry_date: None,
            monthly_cost: Some(19.99),
            currency: Some("USD".to_string()),
            billing_provider: None,
            billing_alert_dismissed_cycle: None,
            last_synced_at: None,
            sync_status: "synced".to_string(),
            last_sync_error: None,
            sort_order: 0,
            created_at: "2026-04-01T00:00:00Z".to_string(),
            updated_at: "2026-04-01T00:00:00Z".to_string(),
            pools,
        }
    }

    #[test]
    fn test_load_corrupt_state_backs_up_and_recovers() {
        let dir = tempdir().unwrap();
        let state_path = dir.path().join("state.json");
        std::fs::write(&state_path, "{ truncated json !!!").unwrap();

        let store = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(store.state.accounts.is_empty());
        assert!(!store.state_existed_on_load);

        let entries: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(
            entries.iter().any(|name| name.starts_with("state.json.corrupt.")),
            "expected state.json.corrupt.* backup in {:?}",
            entries
        );
    }

    #[test]
    fn test_apply_due_resets_rolls_over_expired_rolling_and_monthly_pools() {
        let now = Utc.with_ymd_and_hms(2026, 5, 16, 12, 0, 0).unwrap();

        let mut rolling = sample_pool("p1", "a1", "ag_gemini", "status", "rolling_cooldown", "api");
        rolling.status = Some("limited".to_string());
        rolling.percentage = Some(0.0);
        rolling.next_reset_at = Some("2026-05-16T10:00:00Z".to_string());

        let mut monthly = sample_pool("p2", "a1", "flow_credits", "numeric", "monthly_day", "manual");
        monthly.category = "credits".to_string();
        monthly.remaining_value = Some(120.0);
        monthly.total_value = Some(1000.0);
        monthly.percentage = Some(12.0);
        monthly.reset_day_of_month = Some(15);
        monthly.next_reset_at = Some("2026-05-14T16:00:00Z".to_string());

        let mut state = LocalState::default();
        state.accounts.push(sample_account("a1", vec![rolling, monthly]));

        let count = apply_due_resets(&mut state, now);
        assert_eq!(count, 2);

        let p1 = &state.accounts[0].pools[0];
        assert_eq!(p1.percentage, Some(100.0));
        assert_eq!(p1.status.as_deref(), Some("full"));
        assert_eq!(p1.next_reset_at, None);
        assert_eq!(p1.last_updated_by, "auto_reset");

        let p2 = &state.accounts[0].pools[1];
        assert_eq!(p2.remaining_value, Some(1000.0));
        assert_eq!(p2.percentage, Some(100.0));
        assert_eq!(p2.last_updated_by, "auto_reset");
        let next_dt = DateTime::parse_from_rfc3339(p2.next_reset_at.as_deref().unwrap())
            .unwrap()
            .with_timezone(&Utc);
        assert!(next_dt > now);
    }

    #[test]
    fn test_cleanup_manual_pools_preserves_api_and_auto_reset() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();

        let p_manual = sample_pool("p1", "a1", "gemini_web", "status", "rolling_cooldown", "manual");
        let p_api = sample_pool("p2", "a1", "ag_gemini", "status", "rolling_cooldown", "api");
        let p_auto = sample_pool("p3", "a1", "ag_claude", "status", "rolling_cooldown", "auto_reset");

        store
            .state
            .accounts
            .push(sample_account("a1", vec![p_manual, p_api, p_auto]));
        store.save_atomic().unwrap();

        let removed = store.cleanup_manual_pools().unwrap();
        assert_eq!(removed, 1);

        let remaining_keys: Vec<&str> = store.state.accounts[0]
            .pools
            .iter()
            .map(|p| p.last_updated_by.as_str())
            .collect();
        assert_eq!(remaining_keys, vec!["api", "auto_reset"]);
    }

    #[test]
    fn manual_accounts_are_unique_and_only_explicit_quota_values_are_saved() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let now = Utc::now();
        store.add_local_accounts(vec!["A@example.org".into(), "a@example.org".into(), "b@example.org".into()], now).unwrap();
        assert_eq!(store.state.accounts.len(), 2);
        let a = store.state.accounts[0].clone();
        assert!(a.pools.is_empty() && a.last_synced_at.is_none());
        assert_eq!(a.sync_status, "manual");
        assert!(store.add_local_accounts(vec!["c@example.org".into(), "bad".into()], now).is_err());
        assert_eq!(store.state.accounts.len(), 2);
        let pool = serde_json::from_str::<BatchPoolInput>(r#"{"poolKey":"colab_cu","name":"Colab","category":"colab","unit":"CU","mode":"numeric","remainingValue":0,"resetType":"manual"}"#).unwrap();
        store.add_manual_pool(&a.id, pool.clone(), now).unwrap();
        assert!(store.add_manual_pool(&a.id, pool, now).is_err());
        let saved = AppStore::load_from_dir(dir.path()).unwrap();
        let p = &saved.state.accounts[0].pools[0];
        assert_eq!(p.remaining_value, Some(0.0));
        assert_eq!(p.total_value, None);
        assert_eq!(p.last_updated_by, "manual");
        assert!(saved.state.accounts[1].pools.is_empty());
    }

    #[test]
    fn exact_subscription_dates_survive_edit_and_backup_restore() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let now = Utc::now();
        store.state.accounts.push(sample_account("a", vec![]));
        let patch = serde_json::from_str(r#"{"expiryDate":"2028-02-29","billingDay":null}"#).unwrap();
        store.rename_account("a", patch, now).unwrap();
        let backup = store.export_backup_json(now).unwrap();
        store.import_backup_json(&backup, now).unwrap();
        assert_eq!(store.state.accounts[0].expiry_date.as_deref(), Some("2028-02-29"));
        assert_eq!(store.state.accounts[0].billing_day, None);
    }

    #[test]
    fn unknown_total_is_not_refilled_from_an_old_balance() {
        let mut state = LocalState::default();
        let mut p = sample_pool("p", "a", "colab_cu", "numeric", "manual", "manual");
        p.total_value = None;
        p.remaining_value = Some(37.0);
        p.next_reset_at = Some("2026-01-01T00:00:00Z".into());
        state.accounts.push(sample_account("a", vec![p]));
        apply_due_resets(&mut state, Utc.with_ymd_and_hms(2026, 1, 2, 0, 0, 0).unwrap());
        assert!(state.accounts[0].pools[0].remaining_value.is_none());
        assert!(state.accounts[0].pools[0].percentage.is_none());
    }

    #[test]
    fn test_atomic_save_roundtrip() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let pool = sample_pool("p1", "a1", "ag_gemini", "status", "rolling_cooldown", "api");
        store.state.accounts.push(sample_account("a1", vec![pool]));
        store.save_atomic().unwrap();

        let entries: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(
            !entries.iter().any(|name| name.contains(".tmp")),
            "leftover tmp files found: {:?}",
            entries
        );

        let reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(reloaded.state.accounts, store.state.accounts);
        assert!(reloaded.state_existed_on_load);
    }

    #[test]
    fn test_state_existed_on_load_tracks_missing_vs_valid_empty_state() {
        let dir = tempdir().unwrap();
        let fresh = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(!fresh.state_existed_on_load);

        fresh.save_atomic().unwrap();
        let reopened = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(reopened.state_existed_on_load);
        assert!(reopened.state.accounts.is_empty());
    }

    #[test]
    fn test_load_imports_legacy_collector_config() {
        let dir = tempdir().unwrap();
        std::fs::write(
            dir.path().join("collector-config.json"),
            r#"{"autoRefreshEnabled":false,"intervalMinutes":90,"includeCloudBilling":true,"agyBoundAccountId":"acc-1"}"#,
        )
        .unwrap();

        let store = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(!store.config.auto_refresh_enabled);
        assert_eq!(store.config.interval_minutes, 90);
        assert!(store.config.include_cloud_billing);
        assert_eq!(store.config.agy_bound_account_id.as_deref(), Some("acc-1"));
        assert!(dir.path().join("config.json").exists());
    }

    #[test]
    fn test_resolve_data_dir_honors_env_override() {
        let custom = resolve_data_dir_with_override(Some("  /tmp/custom-qp-dir  "));
        assert_eq!(custom, PathBuf::from("/tmp/custom-qp-dir"));
    }

    #[test]
    fn test_upsert_account_from_batch_preserves_custom_name_and_updates_pools() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let now = Utc.with_ymd_and_hms(2026, 6, 1, 8, 0, 0).unwrap();

        let created = store
            .upsert_account_from_batch(
                BatchSyncInput {
                    account_key: "Alpha@Gmail.com ".to_string(),
                    source: Some("local_collector".to_string()),
                    account: Some(crate::models::BatchAccountMetaInput {
                        default_name: Some("Alpha".to_string()),
                        email_hint: Some("alpha@gmail.com".to_string()),
                        plan_tier: Some("AI Pro".to_string()),
                        ..Default::default()
                    }),
                    sync_status: Some("synced".to_string()),
                    sync_error: None,
                    pools: vec![BatchPoolInput {
                        pool_key: "ag_gemini".to_string(),
                        category: Some("antigravity".to_string()),
                        layer: Some("core".to_string()),
                        name: Some("Antigravity · Gemini 5h".to_string()),
                        mode: Some("status".to_string()),
                        status: None,
                        percentage: Some(80.0),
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
                        next_reset_at: None,
                    }],
                },
                None,
                now,
            )
            .unwrap();

        assert_eq!(created.account_key.as_deref(), Some("alpha@gmail.com"));
        assert_eq!(created.pools.len(), 1);
        assert_eq!(created.pools[0].status.as_deref(), Some("full"));

        store
            .rename_account(
                &created.id,
                AccountRenamePatch {
                    name: Some("My Custom Studio".to_string()),
                    color_tag: Some("#10B981".to_string()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let updated = store
            .upsert_account_from_batch(
                BatchSyncInput {
                    account_key: "alpha@gmail.com".to_string(),
                    source: Some("local_collector".to_string()),
                    account: None,
                    sync_status: Some("synced".to_string()),
                    sync_error: None,
                    pools: vec![BatchPoolInput {
                        pool_key: "ag_gemini".to_string(),
                        category: None,
                        layer: None,
                        name: None,
                        mode: None,
                        status: None,
                        percentage: Some(25.0),
                        remaining_value: None,
                        total_value: None,
                        unit: None,
                        quick_step: None,
                        quick_step_secondary: None,
                        reset_type: None,
                        cooldown_hours: None,
                        daily_reset_time: None,
                        reset_day_of_month: None,
                        window_hours: None,
                        window_label: None,
                        next_reset_at: Some(Some("2026-06-01T13:00:00Z".to_string())),
                    }],
                },
                None,
                now,
            )
            .unwrap();

        assert_eq!(updated.name, "My Custom Studio");
        assert_eq!(updated.color_tag, "#10B981");
        assert_eq!(updated.pools[0].percentage, Some(25.0));
        assert_eq!(updated.pools[0].status.as_deref(), Some("low"));
        assert_eq!(updated.pools[0].last_updated_by, "api");
    }

    #[test]
    fn test_update_pool_calibration_dismiss_alert_and_backup_roundtrip() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let now = Utc.with_ymd_and_hms(2026, 6, 1, 8, 0, 0).unwrap();

        let mut p_status = sample_pool("p1", "a1", "gemini_web", "status", "rolling_cooldown", "api");
        p_status.status = Some("full".to_string());
        p_status.percentage = Some(100.0);

        let mut p_num = sample_pool("p2", "a1", "flow_credits", "numeric", "monthly_day", "manual");
        p_num.category = "credits".to_string();
        p_num.remaining_value = Some(500.0);
        p_num.total_value = Some(1000.0);
        p_num.percentage = Some(50.0);
        p_num.next_reset_at = Some("2026-06-03T16:00:00Z".to_string());

        store
            .state
            .accounts
            .push(sample_account("a1", vec![p_status, p_num]));

        let limited = store
            .update_pool_calibration(
                "p1",
                PoolCalibrationPatch {
                    status: Some("limited".to_string()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(limited.percentage, Some(0.0));
        assert!(limited.next_reset_at.is_some());
        assert_eq!(limited.last_updated_by, "manual");

        let deducted = store
            .update_pool_calibration(
                "p2",
                PoolCalibrationPatch {
                    delta: Some(-50.0),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(deducted.remaining_value, Some(450.0));
        assert_eq!(deducted.percentage, Some(45.0));

        store
            .dismiss_alert(
                AlertDismissInput {
                    kind: "reset_expiring".to_string(),
                    account_id: "a1".to_string(),
                    pool_id: Some("p2".to_string()),
                },
                now,
            )
            .unwrap();
        assert_eq!(
            store.state.accounts[0].pools[1]
                .alert_dismissed_cycle
                .as_deref(),
            Some("2026-06")
        );

        let backup_json = store.export_backup_json(now).unwrap();
        let dir2 = tempdir().unwrap();
        let mut store2 = AppStore::load_from_dir(dir2.path()).unwrap();
        store2.import_backup_json(&backup_json, now).unwrap();
        assert_eq!(store2.state.accounts.len(), 1);
        assert_eq!(store2.state.accounts[0].pools[1].remaining_value, Some(450.0));
    }

    #[test]
    fn test_delete_account_removes_profile_dir() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let acc_id = "550e8400-e29b-41d4-a716-446655440001";
        let other_id = "550e8400-e29b-41d4-a716-446655440002";

        store.state.accounts.push(sample_account(acc_id, vec![]));
        let mut other = sample_account(other_id, vec![]);
        other.account_key = Some("dev@gmail.com".to_string());
        other.email_hint = Some("dev@gmail.com".to_string());
        other.name = "Dev".to_string();
        store.state.accounts.push(other);
        store.save_atomic().unwrap();

        let target_profile = store.account_profile_dir(acc_id);
        let other_profile = store.account_profile_dir(other_id);
        std::fs::create_dir_all(&target_profile).unwrap();
        std::fs::write(target_profile.join("Cookies"), b"session").unwrap();
        std::fs::create_dir_all(&other_profile).unwrap();
        std::fs::write(other_profile.join("Cookies"), b"other-session").unwrap();

        assert!(store.has_account_profile(acc_id));
        store.delete_account(acc_id).unwrap();

        assert!(
            !target_profile.exists(),
            "deleted account profile dir should be removed so bootstrap cannot resurrect it"
        );
        assert!(!store.has_account_profile(acc_id));
        assert!(store.list_orphan_profile_ids().contains(&other_id.to_string()));
        assert!(!store.list_orphan_profile_ids().contains(&acc_id.to_string()));
        assert!(other_profile.exists());
    }

    #[test]
    fn test_export_backup_json_persists_due_resets_atomically() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let mut due_pool = sample_pool("p1", "a1", "ag_gemini", "status", "rolling_cooldown", "api");
        due_pool.next_reset_at = Some("2026-06-01T10:00:00Z".to_string());
        store
            .state
            .accounts
            .push(sample_account("a1", vec![due_pool]));
        store.save_atomic().unwrap();

        let now = Utc.with_ymd_and_hms(2026, 6, 1, 12, 0, 0).unwrap();
        let backup_json = store.export_backup_json(now).unwrap();
        assert!(backup_json.contains("\"auto_reset\""));

        // Re-reading raw state.json directly from disk must show the due reset was persisted
        let raw_on_disk = std::fs::read_to_string(dir.path().join("state.json")).unwrap();
        let persisted: LocalState = serde_json::from_str(&raw_on_disk).unwrap();
        assert_eq!(persisted.accounts[0].pools[0].percentage, Some(100.0));
        assert_eq!(persisted.accounts[0].pools[0].last_updated_by, "auto_reset");
    }

    #[test]
    fn test_save_window_bounds_and_selected_account_id_roundtrip() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store
            .save_window_bounds(WindowBounds {
                x: 240,
                y: 160,
                width: 220, // should clamp up to 380
                height: 200, // should clamp up to 360
            })
            .unwrap();
        store
            .update_config(DesktopConfigPatch {
                selected_account_id: Some(Some("  acc-focus-1  ".to_string())),
                ..Default::default()
            })
            .unwrap();

        let reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(
            reloaded.config.window_bounds,
            Some(WindowBounds {
                x: 240,
                y: 160,
                width: 380,
                height: 360,
            })
        );
        assert_eq!(
            reloaded.config.selected_account_id.as_deref(),
            Some("acc-focus-1")
        );
    }

    #[test]
    fn test_set_account_chrome_profile_and_cleanup_on_delete() {
        let dir = tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let acc = sample_account("acc-chrome-1", vec![]);
        store.state.accounts.push(acc);
        store.save_atomic().unwrap();

        assert!(store
            .set_account_chrome_profile("acc-chrome-1", Some("Guest".to_string()))
            .is_err());

        let cfg = store
            .set_account_chrome_profile("acc-chrome-1", Some("  Profile 2 ".to_string()))
            .unwrap();
        assert_eq!(
            cfg.chrome_profile_bindings.get("acc-chrome-1").map(String::as_str),
            Some("Profile 2")
        );

        let reloaded = AppStore::load_from_dir(dir.path()).unwrap();
        assert_eq!(
            reloaded
                .config
                .chrome_profile_bindings
                .get("acc-chrome-1")
                .map(String::as_str),
            Some("Profile 2")
        );

        store.delete_account("acc-chrome-1").unwrap();
        let after_delete = AppStore::load_from_dir(dir.path()).unwrap();
        assert!(!after_delete
            .config
            .chrome_profile_bindings
            .contains_key("acc-chrome-1"));
    }
}
