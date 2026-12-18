//! Opt-in AppContainer tests. Status comparison is separate from the offline marker test.
#[cfg(not(windows))]
fn main() {
    eprintln!("Windows only");
}

#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    match std::env::args().nth(1).as_deref() {
        Some("--temporary-pair") => experiment::run(),
        Some("--compare-login-status") if std::env::args_os().len() == 2 => {
            experiment::compare_login()
        }
        Some("--marker") => experiment::marker(),
        _ => {
            println!("No action. --temporary-pair creates and removes two Windows AppContainer profiles.");
            Ok(())
        }
    }
}

#[cfg(windows)]
mod experiment {
    use anyhow::{ensure, Context, Result};
    use std::{
        env, fs,
        io::{self, Read},
        mem::{size_of, size_of_val},
        os::windows::{
            ffi::OsStrExt,
            io::{AsRawHandle, FromRawHandle, OwnedHandle},
        },
        path::{Path, PathBuf},
        ptr::{null, null_mut},
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::*,
        Security::{Authorization::ConvertSidToStringSidW, Isolation::*, *},
        System::{Com::CoTaskMemFree, Threading::*},
    };

    fn wide(text: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
        text.as_ref().encode_wide().chain([0]).collect()
    }

    fn checked(ok: i32) -> io::Result<()> {
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    // Do not implement Debug or Serialize. Only fixed classifications leave the process.
    enum Status {
        SignedIn(String),
        SignedOut,
        KeyringDenied,
        MissingHome,
        Unknown,
    }

    impl Status {
        fn relative_to(&self, host: &str) -> &'static str {
            match self {
                Self::SignedIn(email) if email == host => "same",
                Self::SignedIn(_) => "different",
                Self::SignedOut => "signed-out",
                Self::KeyringDenied => "keyring-denied",
                Self::MissingHome => "missing-home",
                Self::Unknown => "unknown",
            }
        }
    }

    fn parse_status(exit: u32, raw: &str) -> Status {
        let text = raw.trim();
        if exit != 0 {
            let hint = text.to_ascii_lowercase();
            if (hint.contains("keyring") || hint.contains("credential manager"))
                && (hint.contains("denied") || hint.contains("拒绝访问"))
            {
                return Status::KeyringDenied;
            }
            if hint.contains("userprofile") || hint.contains("home directory") {
                return Status::MissingHome;
            }
        }
        if text.lines().count() != 1 {
            return Status::Unknown;
        }
        if exit == 0 {
            if let Some(rest) = text.strip_prefix("Signed in as ") {
                let email = rest.split_whitespace().next().unwrap_or("");
                if email.len() <= 120
                    && rest.matches('@').count() == 1
                    && email.split_once('@').is_some_and(|(name, domain)| {
                        !name.is_empty()
                            && domain.contains('.')
                            && domain.split('.').all(|part| !part.is_empty())
                    })
                {
                    return Status::SignedIn(email.to_ascii_lowercase());
                }
            }
        } else if exit == 1 {
            let message = text
                .trim_end_matches('.')
                .to_ascii_lowercase()
                .replace(['\'', '"', '`'], "");
            if matches!(
                message.as_str(),
                "signed out"
                    | "not signed in"
                    | "not logged in"
                    | "you are not signed in"
                    | "you are not logged in"
                    | "not signed in. run agy login"
                    | "not logged in. run agy login"
                    | "you are not signed in. run agy login to sign in"
                    | "not signed in. run agy login to sign in"
                    | "not logged in. run agy login to sign in"
                    | "not signed in. run agy login to authenticate"
            ) {
                return Status::SignedOut;
            }
        }
        Status::Unknown
    }

    #[test]
    fn login_status_requires_matching_exit_and_message() {
        let host = "a@example.org";
        for (exit, raw, expected) in [
            (0, "Signed in as A@example.org (Google OAuth).", "same"),
            (0, "Signed in as b@example.org", "different"),
            (1, "Signed out", "signed-out"),
            (1, "Not signed in. Run agy login to sign in.", "signed-out"),
            (
                1,
                "Not signed in. Run 'agy login' to sign in.",
                "signed-out",
            ),
            (
                1,
                "Not signed in. Run agy login failed: access denied",
                "unknown",
            ),
            (1, "Access denied", "unknown"),
            (
                1,
                "keyring: access denied\nNot signed in.",
                "keyring-denied",
            ),
            (
                1,
                "Signed out. Credential Manager: access denied",
                "keyring-denied",
            ),
            (1, "missing USERPROFILE", "missing-home"),
            (1, "", "unknown"),
            (1, "Signed in as a@example.org", "unknown"),
            (0, "Signed out", "unknown"),
            (
                0,
                "Signed in as a@example.org\nSigned in as b@example.org",
                "unknown",
            ),
            (0, "Signed in as not-an-email", "unknown"),
        ] {
            assert_eq!(parse_status(exit, raw).relative_to(host), expected);
        }
    }

    #[test]
    fn home_is_private_to_the_container() {
        let text =
            String::from_utf16(&child_environment(Path::new(r"C:\A\AC"), r"C:\Windows")).unwrap();
        for expected in [
            r"USERPROFILE=C:\A\AC\Home",
            r"HOME=C:\A\AC\Home",
            r"APPDATA=C:\A\AC\Home\AppData\Roaming",
        ] {
            assert!(text.split('\0').any(|v| v == expected));
        }
    }

    #[test]
    fn explicit_environment_has_local_paths_and_no_inherited_settings() {
        let block = child_environment(Path::new(r"C:\Profile A\AC"), r"C:\Windows");
        let text = String::from_utf16(&block).unwrap();
        assert!(text.ends_with("\0\0"));
        let entries: Vec<_> = text.trim_end_matches('\0').split('\0').collect();
        assert!(entries.contains(&r"LOCALAPPDATA=C:\Profile A\AC"));
        assert!(entries.contains(&r"TEMP=C:\Profile A\AC\Temp"));
        assert!(entries.contains(&r"TMP=C:\Profile A\AC\Temp"));
        assert_eq!(entries.len(), 9);
        assert!(entries
            .windows(2)
            .all(|pair| pair[0].to_lowercase() < pair[1].to_lowercase()));
    }

    fn child_environment(folder: &Path, system: &str) -> Vec<u16> {
        let temp = folder.join("Temp");
        let home = folder.join("Home");
        wide(format!(
            "APPDATA={2}\\AppData\\Roaming\0HOME={2}\0LOCALAPPDATA={0}\0PATH={system}\\System32\0SystemRoot={system}\0TEMP={1}\0TMP={1}\0USERPROFILE={2}\0windir={system}\0",
            folder.display(), temp.display(), home.display()
        ))
    }

    struct Profile {
        name: Vec<u16>,
        sid: PSID,
        dir: PathBuf,
    }

    impl Profile {
        fn create(label: &str) -> Result<Self> {
            let name = format!("qp.isolation.{}.{}", uuid::Uuid::new_v4().simple(), label);
            let dir = PathBuf::from(env::var_os("LOCALAPPDATA").context("LOCALAPPDATA")?)
                .join("Packages")
                .join(&name);
            ensure!(
                dir.is_absolute() && !dir.try_exists()?,
                "Unexpected profile directory"
            );
            let name = wide(name);
            let mut sid = null_mut();
            // Only own a profile after successful creation. Never open or reuse an existing one.
            let hr = unsafe {
                CreateAppContainerProfile(
                    name.as_ptr(),
                    name.as_ptr(),
                    name.as_ptr(),
                    null(),
                    0,
                    &mut sid,
                )
            };
            ensure!(hr == 0, "CreateAppContainerProfile: {hr:#x}");
            let profile = Self { name, sid, dir };
            ensure!(profile.dir.is_dir(), "Missing profile folder");
            ensure!(
                profile
                    .folder()?
                    .canonicalize()?
                    .starts_with(profile.dir.canonicalize()?),
                "Unexpected app data folder"
            );
            println!("profile {label} created");
            Ok(profile)
        }

        fn folder(&self) -> Result<PathBuf> {
            let (mut sid, mut path) = (null_mut(), null_mut());
            // Both strings are allocated by Windows and have different deallocators.
            unsafe {
                checked(ConvertSidToStringSidW(self.sid, &mut sid))?;
                let hr = GetAppContainerFolderPath(sid, &mut path);
                LocalFree(sid.cast());
                ensure!(hr == 0, "GetAppContainerFolderPath: {hr:#x}");
                let mut len = 0;
                while *path.add(len) != 0 {
                    len += 1;
                }
                let result = String::from_utf16(std::slice::from_raw_parts(path, len));
                CoTaskMemFree(path.cast());
                Ok(PathBuf::from(result?))
            }
        }

        fn cleanup(&mut self) -> bool {
            if self.sid.is_null() {
                return true;
            }
            for _ in 0..10 {
                let hr = unsafe { DeleteAppContainerProfile(self.name.as_ptr()) };
                if hr == 0 && matches!(self.dir.try_exists(), Ok(false)) {
                    unsafe {
                        FreeSid(self.sid);
                    }
                    self.sid = null_mut();
                    return true;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            eprintln!(
                "Cleanup requires review: {}",
                self.dir.file_name().unwrap().to_string_lossy()
            );
            false
        }

        fn launch(&self, exe: &Path, arguments: &str) -> Result<(u32, String)> {
            let folder = self.folder()?;
            let home = folder.join("Home");
            fs::create_dir_all(home.join("AppData/Roaming"))?;
            let cwd = if arguments == "login --status" {
                home
            } else {
                self.dir.join("LocalState")
            };
            let image = wide(exe);
            let mut cmd = wide(format!("\"{}\" {}", exe.display(), arguments));
            // No inherited shell settings, account data, network capabilities or console.
            let system = env::var("SystemRoot")?;
            fs::create_dir_all(folder.join("Temp"))?;
            let vars = child_environment(&folder, &system);
            let input = fs::File::open("NUL")?;
            // The CLI may include a private account identifier. Never spool it to disk.
            let (reader, writer) = io::pipe()?;
            let handles = [input.as_raw_handle(), writer.as_raw_handle()];
            let caps = SECURITY_CAPABILITIES {
                AppContainerSid: self.sid,
                ..Default::default()
            };
            let mut si = STARTUPINFOEXW::default();
            si.StartupInfo.cb = size_of_val(&si) as u32;
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            si.StartupInfo.hStdInput = handles[0];
            si.StartupInfo.hStdOutput = handles[1];
            si.StartupInfo.hStdError = handles[1];
            let mut info = PROCESS_INFORMATION::default();
            // Keep the attribute storage and all referenced values alive until process creation.
            unsafe {
                for h in handles {
                    checked(SetHandleInformation(
                        h,
                        HANDLE_FLAG_INHERIT,
                        HANDLE_FLAG_INHERIT,
                    ))?;
                }
                let mut size = 0;
                InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
                ensure!(size > 0, "Invalid attribute size");
                let mut storage = vec![0usize; size.div_ceil(size_of::<usize>())];
                let list = storage.as_mut_ptr().cast();
                checked(InitializeProcThreadAttributeList(list, 2, 0, &mut size))?;
                si.lpAttributeList = list;
                let created = (|| -> io::Result<()> {
                    checked(UpdateProcThreadAttribute(
                        list,
                        0,
                        PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                        std::ptr::from_ref(&caps).cast(),
                        size_of_val(&caps),
                        null_mut(),
                        null(),
                    ))?;
                    checked(UpdateProcThreadAttribute(
                        list,
                        0,
                        PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                        handles.as_ptr().cast(),
                        size_of_val(&handles),
                        null_mut(),
                        null(),
                    ))?;
                    checked(CreateProcessW(
                        image.as_ptr(),
                        cmd.as_mut_ptr(),
                        null(),
                        null(),
                        1,
                        EXTENDED_STARTUPINFO_PRESENT
                            | CREATE_NO_WINDOW
                            | CREATE_UNICODE_ENVIRONMENT,
                        vars.as_ptr().cast(),
                        wide(&cwd).as_ptr(),
                        &si.StartupInfo,
                        &mut info,
                    ))
                })();
                DeleteProcThreadAttributeList(list);
                created.context("CreateProcessW")?;
                let _thread = OwnedHandle::from_raw_handle(info.hThread);
                let _process = OwnedHandle::from_raw_handle(info.hProcess);
                drop(writer);
                let (tx, rx) = std::sync::mpsc::sync_channel(1);
                std::thread::spawn(move || {
                    let mut text = String::new();
                    let read = reader.take(65537).read_to_string(&mut text);
                    let _ = tx.send(read.map(|_| text));
                });
                if WaitForSingleObject(info.hProcess, 15000) != WAIT_OBJECT_0 {
                    TerminateProcess(info.hProcess, 1);
                    WaitForSingleObject(info.hProcess, 5000);
                    anyhow::bail!("Test child timed out");
                }
                let mut code = 0;
                checked(GetExitCodeProcess(info.hProcess, &mut code))?;
                let text = rx.recv_timeout(Duration::from_secs(2))??;
                ensure!(text.len() <= 65536, "Oversized child output");
                Ok((code, text))
            }
        }
    }

    impl Drop for Profile {
        fn drop(&mut self) {
            self.cleanup();
        }
    }

    // The test child checks its own confinement before touching the artificial marker.
    pub fn marker() -> Result<()> {
        let mut token = null_mut();
        let (mut isolated, mut len) = (0u32, 0);
        unsafe {
            checked(OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_QUERY,
                &mut token,
            ))
            .context("OpenProcessToken(self)")?;
            let _owned = OwnedHandle::from_raw_handle(token);
            checked(GetTokenInformation(
                token,
                TokenIsAppContainer,
                std::ptr::from_mut(&mut isolated).cast(),
                4,
                &mut len,
            ))
            .context("TokenIsAppContainer")?;
        }
        ensure!(isolated == 1, "Expected AppContainer");
        let mut args = env::args().skip(2);
        if args.len() == 0 {
            println!("isolated");
            return Ok(());
        }
        let label = args.next().context("label")?;
        ensure!(matches!(label.as_str(), "a" | "b"), "Bad label");
        let file = PathBuf::from(args.next().context("marker folder")?).join("qp-marker.txt");
        if let Some(peer) = args.next() {
            ensure!(
                fs::read_to_string(file).context("read own marker")? == label,
                "Local marker changed"
            );
            let other = PathBuf::from(peer).join("qp-marker.txt");
            ensure!(
                matches!(fs::File::open(other), Err(e) if e.kind() == io::ErrorKind::PermissionDenied),
                "Sibling marker access not denied"
            );
        } else {
            fs::File::create_new(file)
                .and_then(|mut f| io::Write::write_all(&mut f, label.as_bytes()))
                .context("write own marker")?;
        }
        println!("isolated");
        Ok(())
    }

    fn markers(pair: [&Profile; 2], dirs: [PathBuf; 2]) -> Result<()> {
        ensure!(
            dirs[0] != dirs[1],
            "Expected two separate marker directories"
        );
        for (step, i) in [0, 1, 1, 0].into_iter().enumerate() {
            let p = pair[i];
            let label = ["a", "b"][i];
            let mut args = format!("--marker {label} \"{}\"", dirs[i].display());
            if step >= 2 {
                let peer = &dirs[1 - i];
                ensure!(peer.join("qp-marker.txt").is_file(), "Missing peer marker");
                args.push_str(&format!(" \"{}\"", peer.display()));
            }
            let (exit, output) = p
                .launch(&p.dir.join("LocalState/qp-check.exe"), &args)
                .with_context(|| format!("Marker {step} launch"))?;
            ensure!(
                exit == 0 && output.trim() == "isolated",
                "Marker {step} failed, exit {exit:#x}, message: {output}"
            );
            ensure!(
                fs::read_to_string(dirs[i].join("qp-marker.txt"))? == label,
                "Parent could not confirm the expected marker"
            );
            println!("marker {step} {label}: pass");
        }
        Ok(())
    }

    fn exercise(pair: [&Profile; 2]) -> Result<()> {
        let cli = PathBuf::from(env::var_os("LOCALAPPDATA").context("LOCALAPPDATA")?)
            .join("agy/bin/agy.exe");
        ensure!(cli.is_file(), "Official CLI missing");
        for (i, profile) in pair.iter().enumerate() {
            let dir = profile.dir.join("LocalState");
            fs::create_dir_all(&dir)?;
            let probe = dir.join("qp-check.exe");
            stage(&env::current_exe()?, &probe)?;
            let (code, text) = profile.launch(&probe, "--marker")?;
            ensure!(
                code == 0 && text.trim() == "isolated",
                "AppContainer state {i}: {text}"
            );
            println!("profile {i}: TokenIsAppContainer verified");
        }
        let folders = [pair[0].folder()?, pair[1].folder()?];
        // LocalState and Temp are diagnostics. Neither proves that the app data root works.
        let check = |label: &str, dirs| {
            println!("checking {label}");
            let result = markers(pair, dirs);
            println!("{label}: {result:?}");
            result
        };
        let _ = check("LocalState", pair.map(|p| p.dir.join("LocalState")));
        let data = check("AppContainer data", folders.clone());
        let _ = check("AppContainer Temp", folders.map(|p| p.join("Temp")));
        let mut passed = 0;
        for (i, p) in pair.iter().enumerate() {
            match check_cli(p, &cli, i) {
                Ok(()) => passed += 1,
                Err(e) => eprintln!("profile {i}: {e:#}"),
            }
        }
        ensure!(passed == 2, "Not all CLI probes passed");
        data.context("No isolated app data marker pair")?;
        println!("Offline isolation only. Account independence has not been tested.");
        Ok(())
    }

    fn stage(source: &Path, target: &Path) -> Result<()> {
        let mut input = fs::File::open(source)?;
        let mut output = fs::File::create_new(target)?;
        let bytes = io::copy(&mut input, &mut output)?;
        ensure!(
            bytes == input.metadata()?.len(),
            "Incomplete temporary file"
        );
        Ok(())
    }

    fn valid_version(output: &str) -> bool {
        let mut parts = output.trim().split('.');
        (0..3).all(|_| {
            parts
                .next()
                .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        }) && parts.next().is_none()
    }

    #[test]
    fn accepts_only_an_actual_version() {
        assert!(valid_version("1.5.31\r\n"));
        for bad in ["..", "1..2", "1.2", "1.2.3.4", "unexpected output"] {
            assert!(!valid_version(bad));
        }
    }

    fn check_cli(p: &Profile, cli: &Path, i: usize) -> Result<()> {
        // Both profiles must run the existing executable. Never duplicate the CLI or adjust ACLs.
        let start = Instant::now();
        let (code, version) = p
            .launch(cli, "--version")
            .context("Installed CLI --version")?;
        ensure!(
            code == 0 && valid_version(&version),
            "CLI version failed, exit {code:#x}"
        );
        println!(
            "profile {i}: version {} in {} ms",
            version.trim(),
            start.elapsed().as_millis()
        );
        let (code, help) = p.launch(cli, "usage --help")?;
        ensure!(
            code == 0 && help.contains("--json"),
            "CLI help failed, exit {code:#x}"
        );
        let (code, login_help) = p.launch(cli, "help login")?;
        ensure!(
            code == 0 && login_help.contains("--status"),
            "CLI login help failed, exit {code:#x}"
        );
        println!("profile {i}: usage and login help pass");
        Ok(())
    }

    fn host_status(cli: &Path) -> Result<Status> {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let out = rt
            .block_on(async {
                let mut command = tokio::process::Command::new(cli);
                command
                    .args(["login", "--status"])
                    .stdin(std::process::Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW)
                    .kill_on_drop(true);
                tokio::time::timeout(Duration::from_secs(15), command.output()).await
            })
            .context("Local status timeout")??;
        let mut text = out.stdout;
        text.push(b'\n');
        text.extend_from_slice(&out.stderr);
        Ok(parse_status(
            out.status.code().unwrap_or(-1) as u32,
            std::str::from_utf8(&text).unwrap_or(""),
        ))
    }

    pub fn compare_login() -> Result<()> {
        let cli = PathBuf::from(env::var_os("LOCALAPPDATA").context("LOCALAPPDATA")?)
            .join("agy/bin/agy.exe");
        ensure!(cli.is_absolute() && cli.is_file(), "Official CLI missing");
        let Status::SignedIn(host) = host_status(&cli)? else {
            anyhow::bail!("Local login not confirmed; no profiles created");
        };
        println!("host before: signed-in");
        let result = with_pair(|pair| {
            let mut all_signed_out = true;
            for i in [0, 1, 1, 0] {
                let (exit, raw) = pair[i].launch(&cli, "login --status")?;
                let status = parse_status(exit, &raw);
                println!(
                    "profile {i}: exit={exit}, identity={}",
                    status.relative_to(&host)
                );
                all_signed_out &= matches!(status, Status::SignedOut);
            }
            ensure!(all_signed_out, "Cannot confirm clean signed-out profiles");
            Ok(())
        });
        let after = host_status(&cli)?;
        println!("host after: {}", after.relative_to(&host));
        ensure!(
            after.relative_to(&host) == "same",
            "Host login no longer confirmed"
        );
        result
    }

    pub fn run() -> Result<()> {
        with_pair(exercise)
    }

    fn with_pair(check: impl FnOnce([&Profile; 2]) -> Result<()>) -> Result<()> {
        let mut a = Profile::create("a")?;
        let mut b = Profile::create("b")?;
        let result = check([&a, &b]);
        let clean = [a.cleanup(), b.cleanup()];
        println!("profiles removed: {clean:?}");
        ensure!(clean == [true, true], "Incomplete cleanup");
        result
    }
}
