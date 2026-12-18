//! Standalone diagnostic for an already signed-in Windows user. Never starts Tauri.
use chrono::{DateTime, Utc};
use quotapilot_desktop_lib::{agy_bridge::preflight_usage, models::AgyInboxPayload};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env,
    fs::OpenOptions,
    io::{self, Write},
    path::PathBuf,
    process::ExitCode,
};

fn evidence(report: AgyInboxPayload) -> Result<Value, &'static str> {
    let email = report.email.ok_or("没有可核对的账号")?;
    let count = report
        .pools
        .iter()
        .filter(|p| p.percentage.is_some())
        .count();
    if count == 0 {
        return Err("没有可核对的模型额度");
    }
    let at = DateTime::parse_from_rfc3339(&report.captured_at).map_err(|_| "采集时间无效")?;
    let hash = Sha256::digest(format!("quotapilot-preflight:{email}").as_bytes());
    let fingerprint: String = hash[..8].iter().map(|b| format!("{b:02x}")).collect();
    Ok(json!({
        "environment":"local", "checkedAt":at.with_timezone(&Utc),
        "accountFingerprint":fingerprint, "validPoolCount":count
    }))
}

fn combine(first: Value, second: Value) -> Result<Value, &'static str> {
    if first["accountFingerprint"] != second["accountFingerprint"] {
        return Err("两轮账号不一致，未生成报告");
    }
    Ok(json!({
        "format":"qp-agy-local-1", "first":[first], "results":[second],
        "distinct":1, "complete":true, "changed":[]
    }))
}

async fn check() -> Result<(), &'static str> {
    let path = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("无法定位本机 CLI")?)
        .join("agy/bin/agy.exe");
    if !path.is_absolute() || !path.is_file() {
        return Err("未找到默认位置的官方 agy.exe");
    }
    let failed = "未能核对本机 CLI 登录和额度。请检查网络及官方 CLI 状态。";
    let first = evidence(preflight_usage(&path).await.map_err(|_| failed)?)?;
    let second = evidence(preflight_usage(&path).await.map_err(|_| failed)?)?;
    let report = combine(first, second)?;
    let name = format!("agy-check-{}.json", Utc::now().format("%Y%m%d-%H%M%S-%f"));
    let file = env::current_exe()
        .map_err(|_| "无法定位工具目录")?
        .with_file_name(&name);
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(file)
        .map_err(|_| "无法创建新报告，请将工具放到自己的可写目录")?;
    out.write_all(report.to_string().as_bytes())
        .map_err(|_| "写入失败，请忽略不完整的报告")?;
    println!("本机两轮账号一致。报告已保存在工具旁边的 {name}");
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    println!("QuotaPilot · 本机 Antigravity 双轮检查");
    println!("只查询当前官方 CLI 的登录状态和用量，不会登录或切换账号。");
    println!("将在工具所在目录新建含账号指纹、时间和额度项数的本地报告，请勿公开。");
    if env::args_os().len() != 1 {
        return ExitCode::SUCCESS;
    }
    println!("输入 YES 并回车开始，直接回车取消。");
    let mut line = String::new();
    if io::stdin().read_line(&mut line).is_err() || line.trim() != "YES" {
        return ExitCode::SUCCESS;
    }
    let code = match check().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    };
    println!("按回车退出。");
    let _ = io::stdin().read_line(&mut line);
    code
}

#[cfg(test)]
mod tests {
    use super::*;
    use quotapilot_desktop_lib::agy_bridge::parse_statusline_payload;

    #[test]
    fn output_matches_ts_identity_without_disclosing_account_or_balance() {
        let raw = r#"{"email":"A@example.org","quota":{"gemini-5h":{"remaining_fraction":0}}}"#;
        let item = evidence(parse_statusline_payload(raw).unwrap()).unwrap();
        assert_eq!(item["accountFingerprint"], "174f40070a664661");
        assert_eq!(item["validPoolCount"], 1);
        assert_eq!(item.as_object().unwrap().len(), 4);
        let output = combine(item.clone(), item.clone()).unwrap().to_string();
        assert!(
            !output.contains('@') && !output.contains("percentage") && !output.contains("gemini")
        );
        let mut changed = item.clone();
        changed["accountFingerprint"] = json!("0000000000000000");
        assert!(combine(item, changed).is_err());
    }
}
