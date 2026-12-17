use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crossbeam_channel::{Receiver, unbounded};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

/// Events coming out of a running PTY session.
pub enum SessionEvent {
    Output(Vec<u8>),
    Exited(String),
}

/// What to launch: the official freebuff CLI, plus arguments and a folder.
pub struct CommandSpec {
    pub program: OsString,
    pub args: Vec<OsString>,
    pub cwd: PathBuf,
    pub label: String,
}

impl CommandSpec {
    fn to_command(&self) -> CommandBuilder {
        let mut cb = CommandBuilder::new(&self.program);
        for a in &self.args {
            cb.arg(a);
        }
        cb.cwd(&self.cwd);
        cb.env("TERM", "xterm-256color");
        cb.env("COLORTERM", "truecolor");
        cb.env("TERM_PROGRAM", "rustbuff");
        let mut preferred: Vec<PathBuf> = Vec::new();
        if let Some(dir) = Path::new(&self.program).parent() {
            push_unique_path(&mut preferred, dir.to_path_buf());
        }
        for path in [find_node(), find_npm(), find_freebuff_shim()]
            .into_iter()
            .flatten()
        {
            if let Some(dir) = path.parent() {
                push_unique_path(&mut preferred, dir.to_path_buf());
            }
        }
        if let Some(path) = effective_path_env(&preferred) {
            cb.env("PATH", path);
        }
        cb
    }
}

/// One running freebuff process attached to a pseudo terminal.
pub struct Session {
    pub events: Receiver<SessionEvent>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
    cols: u16,
    rows: u16,
}

impl Session {
    pub fn spawn(
        spec: &CommandSpec,
        cols: u16,
        rows: u16,
        repaint: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<Self, String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("openpty failed: {e}"))?;

        let mut child = pair
            .slave
            .spawn_command(spec.to_command())
            .map_err(|e| format!("could not start `{}`: {e}", spec.label))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("pty reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("pty writer: {e}"))?;
        let killer = child.clone_killer();
        let pid = child.process_id();

        let (tx, rx) = unbounded();
        let writer = Arc::new(Mutex::new(writer));

        // Output pump. ConPTY sends a cursor-position query (ESC[6n) at startup and
        // waits for a reply before it forwards anything else; answer it like a terminal
        // emulator would.
        let tx_out = tx.clone();
        let repaint_out = repaint.clone();
        let writer_reader = writer.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut carry: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let mut hay = std::mem::take(&mut carry);
                        hay.extend_from_slice(&buf[..n]);
                        if hay.windows(4).any(|w| w == b"\x1b[6n") {
                            if let Ok(mut w) = writer_reader.lock() {
                                let _ = w.write_all(b"\x1b[1;1R");
                                let _ = w.flush();
                            }
                        }
                        if hay.len() >= 3 {
                            carry = hay[hay.len() - 3..].to_vec();
                        } else {
                            carry = hay;
                        }
                        if tx_out.send(SessionEvent::Output(buf[..n].to_vec())).is_err() {
                            break;
                        }
                        repaint_out();
                    }
                    Err(_) => break,
                }
            }
        });

        // Exit watcher.
        std::thread::spawn(move || {
            let msg = match child.wait() {
                Ok(status) => format!("exit code {}", status.exit_code()),
                Err(e) => format!("wait failed: {e}"),
            };
            let _ = tx.send(SessionEvent::Exited(msg));
            repaint();
        });

        Ok(Self {
            events: rx,
            writer,
            master: pair.master,
            killer,
            pid,
            cols,
            rows,
        })
    }

    pub fn write(&mut self, bytes: &[u8]) {
        if let Ok(mut w) = self.writer.lock() {
            if w.write_all(bytes).is_ok() {
                let _ = w.flush();
            }
        }
    }

    pub fn resize(&mut self, cols: u16, rows: u16) {
        if cols == self.cols && rows == self.rows {
            return;
        }
        self.cols = cols;
        self.rows = rows;
        let _ = self.master.resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        });
    }

    /// Kill the whole process tree (the CLI shim, node, and the native binary).
    pub fn terminate(&mut self) {
        #[cfg(windows)]
        if let Some(pid) = self.pid {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
        let _ = self.killer.kill();
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.terminate();
    }
}

fn find_in_dirs(names: &[&str], dirs: &[PathBuf]) -> Option<PathBuf> {
    for dir in dirs {
        for name in names {
            let cand = dir.join(name);
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn find_on_path(names: &[&str]) -> Option<PathBuf> {
    find_in_dirs(names, &effective_path_dirs())
}

/// Locate the Node.js executable used by the npm freebuff launcher.
pub fn find_node() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("FREEBUFF_NODE") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(windows)]
    {
        find_on_path(&["node.exe", "node"])
    }
    #[cfg(not(windows))]
    {
        find_on_path(&["node"])
    }
}

/// Locate the official freebuff CLI launcher.
pub fn find_freebuff_shim() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("FREEBUFF_BIN") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(windows)]
    {
        find_on_path(&["freebuff.cmd", "freebuff.exe", "freebuff.bat"])
    }
    #[cfg(not(windows))]
    {
        find_on_path(&["freebuff"])
    }
}

/// Locate npm, used by the setup helper to install the freebuff CLI.
pub fn find_npm() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        find_on_path(&["npm.cmd", "npm.exe", "npm.bat"])
    }
    #[cfg(not(windows))]
    {
        find_on_path(&["npm"])
    }
}

/// Paths the CLI found, plus the PATH passed to child processes.
#[derive(Clone, Debug, Default)]
pub struct SetupStatus {
    pub freebuff: Option<PathBuf>,
    pub node: Option<PathBuf>,
    pub npm: Option<PathBuf>,
    pub path: String,
}

impl SetupStatus {
    pub fn ready(&self) -> bool {
        self.freebuff.is_some() && self.node.is_some() && self.npm.is_some()
    }
}

#[derive(Clone, Debug, Default)]
pub struct ToolCheck {
    pub version: Option<String>,
    pub error: Option<String>,
}

impl ToolCheck {
    pub fn ok(&self) -> bool {
        self.error.is_none() && self.version.is_some()
    }

    fn ok_version(version: String) -> Self {
        Self {
            version: Some(version),
            error: None,
        }
    }

    fn failed(message: String) -> Self {
        Self {
            version: None,
            error: Some(message),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct SetupVerification {
    pub node: Option<ToolCheck>,
    pub npm: Option<ToolCheck>,
    pub freebuff: Option<ToolCheck>,
}

impl SetupVerification {
    pub fn ready(&self) -> bool {
        self.node.as_ref().is_some_and(ToolCheck::ok)
            && self.npm.as_ref().is_some_and(ToolCheck::ok)
            && self.freebuff.as_ref().is_some_and(ToolCheck::ok)
    }
}

fn path_env_display() -> String {
    std::env::join_paths(effective_path_dirs())
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn setup_status() -> SetupStatus {
    SetupStatus {
        freebuff: find_freebuff_shim(),
        node: find_node(),
        npm: find_npm(),
        path: path_env_display(),
    }
}

fn first_output_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.chars().take(160).collect())
}

fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    let token = text
        .split_whitespace()
        .find(|part| part.chars().any(|c| c.is_ascii_digit()))?;
    let token = token.trim_start_matches('v');
    let mut parts = token
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty());
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

fn program_command(program: &Path, args: &[&str]) -> Command {
    #[cfg(windows)]
    {
        let batch = program
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "cmd" | "bat"))
            .unwrap_or(false);
        if batch {
            let comspec = std::env::var_os("COMSPEC").unwrap_or_else(|| OsString::from("cmd.exe"));
            let mut cmd = Command::new(comspec);
            cmd.arg("/d").arg("/c").arg(program);
            cmd.args(args);
            return cmd;
        }
    }
    let mut cmd = Command::new(program);
    cmd.args(args);
    cmd
}

fn run_tool_check(mut cmd: Command, label: &str) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{label} could not start: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{label} timed out"));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{label} failed to run: {e}"));
            }
        }
    }
    let mut stdout = String::new();
    if let Some(mut out) = child.stdout.take() {
        let _ = out.read_to_string(&mut stdout);
    }
    let mut stderr = String::new();
    if let Some(mut err) = child.stderr.take() {
        let _ = err.read_to_string(&mut stderr);
    }
    let status = child
        .wait()
        .map_err(|e| format!("{label} failed to finish: {e}"))?;
    if !status.success() {
        let detail = first_output_line(&stderr).or_else(|| first_output_line(&stdout));
        let how = status
            .code()
            .map(|code| format!("exit code {code}"))
            .unwrap_or_else(|| "an error".into());
        return Err(match detail {
            Some(detail) => format!("{label} failed ({how}): {detail}"),
            None => format!("{label} failed ({how})."),
        });
    }
    Ok(first_output_line(&stdout)
        .or_else(|| first_output_line(&stderr))
        .unwrap_or_default())
}

fn check_node(path: &Path) -> ToolCheck {
    let mut cmd = Command::new(path);
    cmd.arg("--version");
    match run_tool_check(cmd, "Node.js") {
        Ok(raw) => {
            let version = if raw.is_empty() { None } else { Some(raw.clone()) };
            match parse_version(&raw) {
                Some(v) if v >= (18, 0, 0) => ToolCheck {
                    version,
                    error: None,
                },
                Some(_) => ToolCheck {
                    version,
                    error: Some(format!("Node.js 18 or newer is required; found {raw}.")),
                },
                None => ToolCheck {
                    version,
                    error: Some(
                        "Could not read the Node.js version. Install Node.js 18 or newer.".into(),
                    ),
                },
            }
        }
        Err(e) => ToolCheck::failed(e),
    }
}

fn check_npm(path: &Path, path_env: Option<&OsString>) -> ToolCheck {
    let mut cmd = program_command(path, &["--version"]);
    if let Some(path_env) = path_env {
        cmd.env("PATH", path_env);
    }
    match run_tool_check(cmd, "npm") {
        Ok(version) if !version.is_empty() => ToolCheck::ok_version(version),
        Ok(_) => ToolCheck::failed("npm did not report a version.".into()),
        Err(e) => ToolCheck::failed(e),
    }
}

fn check_freebuff(cwd: &Path, path_env: Option<&OsString>) -> ToolCheck {
    let spec = match spec_with(
        cwd,
        vec![OsString::from("--version")],
        "freebuff --version".into(),
    ) {
        Ok(spec) => spec,
        Err(e) => return ToolCheck::failed(e),
    };
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args).current_dir(&spec.cwd);
    if let Some(path_env) = path_env {
        cmd.env("PATH", path_env);
    }
    match run_tool_check(cmd, "freebuff") {
        Ok(version) => ToolCheck::ok_version(version),
        Err(e) => ToolCheck::failed(e),
    }
}

fn setup_path_env(status: &SetupStatus) -> Option<OsString> {
    let mut preferred = Vec::new();
    for path in [
        status.node.as_deref(),
        status.npm.as_deref(),
        status.freebuff.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(dir) = path.parent() {
            push_unique_path(&mut preferred, dir.to_path_buf());
        }
    }
    effective_path_env(&preferred)
}

/// Run the setup tools (node, npm, freebuff) and check their versions.
pub fn verify_setup(status: &SetupStatus) -> SetupVerification {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let path_env = setup_path_env(status);
    SetupVerification {
        node: status.node.as_deref().map(check_node),
        npm: status
            .npm
            .as_deref()
            .map(|path| check_npm(path, path_env.as_ref())),
        freebuff: status
            .freebuff
            .as_ref()
            .map(|_| check_freebuff(&cwd, path_env.as_ref())),
    }
}

fn push_unique_path(dirs: &mut Vec<PathBuf>, path: PathBuf) {
    if path.as_os_str().is_empty() {
        return;
    }
    if !dirs.contains(&path) {
        dirs.push(path);
    }
}

#[cfg(any(unix, test))]
fn node_version_key(name: &str) -> Vec<u64> {
    name.trim_start_matches('v')
        .split('.')
        .map_while(|part| part.parse::<u64>().ok())
        .collect()
}

#[cfg(any(unix, test))]
fn nvm_node_bin_dirs(nvm_dir: &Path) -> Vec<PathBuf> {
    let versions = nvm_dir.join("versions").join("node");
    let Ok(entries) = std::fs::read_dir(&versions) else {
        return Vec::new();
    };
    let mut found: Vec<(Vec<u64>, String, PathBuf)> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let key = node_version_key(&name);
            (key, name, entry.path().join("bin"))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    found.into_iter().map(|(_, _, dir)| dir).collect()
}

#[cfg(any(unix, test))]
fn npm_prefix_from_npmrc(home: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(home.join(".npmrc")).ok()?;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim() != "prefix" {
            continue;
        }
        let value = value.trim().trim_matches('"').trim_matches('\'');
        if value.is_empty() {
            continue;
        }
        if value == "~" {
            return Some(home.to_path_buf());
        }
        if let Some(rest) = value.strip_prefix("~/") {
            return Some(home.join(rest));
        }
        if let Some(rest) = value.strip_prefix("$HOME/") {
            return Some(home.join(rest));
        }
        return Some(PathBuf::from(value));
    }
    None
}

#[cfg(any(unix, test))]
fn extra_unix_dirs(
    home: Option<&Path>,
    nvm_dir: Option<&Path>,
    volta_home: Option<&Path>,
    homebrew_prefix: Option<&Path>,
    npm_prefix: Option<&Path>,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    if let Some(prefix) = npm_prefix {
        push_unique_path(&mut dirs, prefix.join("bin"));
    }

    let volta = volta_home
        .map(Path::to_path_buf)
        .or_else(|| home.map(|h| h.join(".volta")));
    if let Some(volta) = volta {
        push_unique_path(&mut dirs, volta.join("bin"));
    }

    if let Some(home) = home {
        push_unique_path(&mut dirs, home.join(".npm-global").join("bin"));
        push_unique_path(&mut dirs, home.join(".npm").join("bin"));
        push_unique_path(&mut dirs, home.join("npm").join("bin"));
        push_unique_path(&mut dirs, home.join(".local").join("bin"));
    }

    let nvm = nvm_dir
        .map(Path::to_path_buf)
        .or_else(|| home.map(|h| h.join(".nvm")));
    if let Some(nvm) = nvm {
        push_unique_path(&mut dirs, nvm.join("current").join("bin"));
        for dir in nvm_node_bin_dirs(&nvm) {
            push_unique_path(&mut dirs, dir);
        }
    }

    let mut brew_roots: Vec<PathBuf> = Vec::new();
    if let Some(prefix) = homebrew_prefix {
        brew_roots.push(prefix.to_path_buf());
    }
    if let Some(home) = home {
        brew_roots.push(home.join(".linuxbrew"));
    }
    brew_roots.push(PathBuf::from("/opt/homebrew"));
    brew_roots.push(PathBuf::from("/home/linuxbrew/.linuxbrew"));
    for root in brew_roots {
        push_unique_path(&mut dirs, root.join("bin"));
        push_unique_path(&mut dirs, root.join("sbin"));
    }

    for dir in [
        "/usr/local/bin",
        "/usr/local/sbin",
        "/usr/bin",
        "/bin",
        "/usr/sbin",
        "/sbin",
    ] {
        push_unique_path(&mut dirs, PathBuf::from(dir));
    }

    dirs
}

#[cfg(unix)]
fn effective_path_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            push_unique_path(&mut dirs, dir);
        }
    }

    for var in ["FREEBUFF_BIN", "FREEBUFF_NODE"] {
        if let Some(value) = std::env::var_os(var) {
            let path = PathBuf::from(value);
            if let Some(parent) = path.parent() {
                push_unique_path(&mut dirs, parent.to_path_buf());
            }
        }
    }
    if let Some(value) = std::env::var_os("NVM_BIN") {
        push_unique_path(&mut dirs, PathBuf::from(value));
    }

    let home = std::env::var_os("HOME").map(PathBuf::from);
    let nvm_dir = std::env::var_os("NVM_DIR").map(PathBuf::from);
    let volta_home = std::env::var_os("VOLTA_HOME").map(PathBuf::from);
    let homebrew_prefix = std::env::var_os("HOMEBREW_PREFIX").map(PathBuf::from);
    let npm_prefix = std::env::var_os("NPM_CONFIG_PREFIX")
        .or_else(|| std::env::var_os("npm_config_prefix"))
        .map(PathBuf::from)
        .or_else(|| home.as_deref().and_then(npm_prefix_from_npmrc));

    for dir in extra_unix_dirs(
        home.as_deref(),
        nvm_dir.as_deref(),
        volta_home.as_deref(),
        homebrew_prefix.as_deref(),
        npm_prefix.as_deref(),
    ) {
        push_unique_path(&mut dirs, dir);
    }

    dirs
}

#[cfg(windows)]
fn effective_path_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            push_unique_path(&mut dirs, dir);
        }
    }
    for var in ["FREEBUFF_BIN", "FREEBUFF_NODE"] {
        if let Some(value) = std::env::var_os(var) {
            if let Some(parent) = PathBuf::from(value).parent().map(Path::to_path_buf) {
                push_unique_path(&mut dirs, parent);
            }
        }
    }
    if let Some(value) = std::env::var_os("NVM_SYMLINK") {
        push_unique_path(&mut dirs, PathBuf::from(value));
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        push_unique_path(&mut dirs, PathBuf::from(appdata).join("npm"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        push_unique_path(&mut dirs, local.join("Programs").join("nodejs"));
        push_unique_path(&mut dirs, local.join("Volta").join("bin"));
    }
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        push_unique_path(&mut dirs, PathBuf::from(program_files).join("nodejs"));
    }
    if let Some(program_files_x86) = std::env::var_os("ProgramFiles(x86)") {
        push_unique_path(&mut dirs, PathBuf::from(program_files_x86).join("nodejs"));
    }
    dirs
}

fn effective_path_env(preferred: &[PathBuf]) -> Option<OsString> {
    let mut dirs = effective_path_dirs();
    for dir in preferred.iter().rev() {
        if dir.as_os_str().is_empty() {
            continue;
        }
        dirs.retain(|d| d != dir);
        dirs.insert(0, dir.clone());
    }
    std::env::join_paths(dirs).ok()
}

/// What to run: the normal TUI, a resumed chat, or the login flow.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Launch {
    Tui,
    Resume(String),
    Login,
    InstallFreebuff,
}

/// Build the launch spec for a TUI, a resumed chat, or the login flow.
pub fn build_spec_for(cwd: &Path, launch: &Launch) -> Result<CommandSpec, String> {
    match launch {
        Launch::Tui => spec_with(
            cwd,
            vec![
                OsString::from("--cwd"),
                cwd.as_os_str().to_os_string(),
            ],
            format!("freebuff --cwd {}", cwd.display()),
        ),
        Launch::Resume(id) => spec_with(
            cwd,
            vec![
                OsString::from("--cwd"),
                cwd.as_os_str().to_os_string(),
                OsString::from("--continue"),
                OsString::from(id),
            ],
            format!("freebuff --continue {id}"),
        ),
        Launch::Login => spec_with(cwd, vec![OsString::from("login")], "freebuff login".to_string()),
        Launch::InstallFreebuff => install_freebuff_spec(cwd),
    }
}

fn install_freebuff_spec(cwd: &Path) -> Result<CommandSpec, String> {
    let npm = find_npm().ok_or_else(|| {
        "npm not found. Install Node.js 18 or newer from https://nodejs.org, then try again."
            .to_string()
    })?;
    Ok(install_spec_with(cwd, npm))
}

fn install_spec_with(cwd: &Path, npm: PathBuf) -> CommandSpec {
    let npm_args = ["install", "-g", "freebuff"];
    #[cfg(windows)]
    {
        let comspec = std::env::var_os("COMSPEC").unwrap_or_else(|| OsString::from("cmd.exe"));
        let mut args = vec![
            OsString::from("/d"),
            OsString::from("/c"),
            npm.into_os_string(),
        ];
        args.extend(npm_args.iter().map(OsString::from));
        CommandSpec {
            program: comspec,
            args,
            cwd: cwd.to_path_buf(),
            label: "npm install -g freebuff".into(),
        }
    }
    #[cfg(not(windows))]
    {
        CommandSpec {
            program: npm.into_os_string(),
            args: npm_args.iter().map(OsString::from).collect(),
            cwd: cwd.to_path_buf(),
            label: "npm install -g freebuff".into(),
        }
    }
}

fn spec_with(cwd: &Path, cli_args: Vec<OsString>, label: String) -> Result<CommandSpec, String> {
    let shim = find_freebuff_shim().ok_or_else(|| {
        "freebuff CLI not found on PATH. Run `npm install -g freebuff`, or set FREEBUFF_BIN."
            .to_string()
    })?;

    #[cfg(windows)]
    {
        // npm's `.cmd` shim needs cmd.exe. Running node on the package entry point is
        // cleaner and avoids cmd.exe quoting rules for paths with spaces.
        let script = shim
            .parent()
            .map(|dir| dir.join("node_modules").join("freebuff").join("index.js"))
            .filter(|p| p.is_file());
        if let Some(script) = script {
            let node = find_node()
                .map(PathBuf::into_os_string)
                .unwrap_or_else(|| OsString::from("node"));
            let mut args = vec![script.into_os_string()];
            args.extend(cli_args);
            return Ok(CommandSpec {
                program: node,
                args,
                cwd: cwd.to_path_buf(),
                label,
            });
        }
        let comspec = std::env::var_os("COMSPEC").unwrap_or_else(|| OsString::from("cmd.exe"));
        let mut args = vec![
            OsString::from("/d"),
            OsString::from("/c"),
            shim.into_os_string(),
        ];
        args.extend(cli_args);
        Ok(CommandSpec {
            program: comspec,
            args,
            cwd: cwd.to_path_buf(),
            label,
        })
    }

    #[cfg(not(windows))]
    {
        Ok(CommandSpec {
            program: shim.into_os_string(),
            args: cli_args,
            cwd: cwd.to_path_buf(),
            label,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn drain_for(session: &Session, budget: Duration) -> (String, bool) {
        let mut seen = String::new();
        let mut exited = false;
        let deadline = Instant::now() + budget;
        while Instant::now() < deadline {
            let left = deadline.saturating_duration_since(Instant::now());
            match session.events.recv_timeout(left) {
                Ok(SessionEvent::Output(bytes)) => {
                    seen.push_str(&String::from_utf8_lossy(&bytes));
                }
                Ok(SessionEvent::Exited(_)) => {
                    exited = true;
                    break;
                }
                Err(_) => break,
            }
        }
        std::thread::sleep(Duration::from_millis(120));
        for ev in session.events.try_iter() {
            if let SessionEvent::Output(bytes) = ev {
                seen.push_str(&String::from_utf8_lossy(&bytes));
            }
        }
        (seen, exited)
    }

    #[test]
    fn pty_smoke_echo() {
        #[cfg(windows)]
        let spec = CommandSpec {
            program: OsString::from("cmd.exe"),
            args: vec![OsString::from("/c"), OsString::from("echo pty-ok")],
            cwd: std::env::temp_dir(),
            label: "cmd echo".into(),
        };
        #[cfg(not(windows))]
        let spec = CommandSpec {
            program: OsString::from("echo"),
            args: vec![OsString::from("pty-ok")],
            cwd: std::env::temp_dir(),
            label: "echo".into(),
        };

        let session = Session::spawn(&spec, 80, 24, Arc::new(|| {})).expect("spawn pty");
        let (seen, _) = drain_for(&session, Duration::from_secs(15));
        assert!(seen.contains("pty-ok"), "PTY output was: {seen:?}");
    }

    fn test_home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rustbuff-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn fallback_dirs_include_common_locations_and_find_programs() {
        let home = test_home("fallback-dirs");
        let freebuff_dir = home.join(".npm-global").join("bin");
        let volta_dir = home.join(".volta").join("bin");
        let nvm = home.join(".nvm");
        let nvm_old = nvm.join("versions").join("node").join("v18.20.0").join("bin");
        let nvm_new = nvm.join("versions").join("node").join("v22.5.1").join("bin");
        std::fs::create_dir_all(&freebuff_dir).unwrap();
        std::fs::create_dir_all(&volta_dir).unwrap();
        std::fs::create_dir_all(&nvm_old).unwrap();
        std::fs::create_dir_all(&nvm_new).unwrap();
        std::fs::write(freebuff_dir.join("freebuff"), b"fake freebuff").unwrap();
        std::fs::write(volta_dir.join("node"), b"fake node").unwrap();

        let dirs = extra_unix_dirs(Some(&home), None, None, None, None);
        for expected in [
            home.join(".npm-global").join("bin"),
            home.join(".npm").join("bin"),
            home.join(".volta").join("bin"),
            home.join(".local").join("bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/home/linuxbrew/.linuxbrew/bin"),
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
        ] {
            assert!(dirs.contains(&expected), "missing {expected:?} in {dirs:?}");
        }

        let old_pos = dirs.iter().position(|d| d == &nvm_old).expect("old nvm dir");
        let new_pos = dirs.iter().position(|d| d == &nvm_new).expect("new nvm dir");
        assert!(new_pos < old_pos, "newest nvm version should come first: {dirs:?}");

        assert_eq!(
            find_in_dirs(&["freebuff"], &dirs),
            Some(freebuff_dir.join("freebuff"))
        );
        assert_eq!(find_in_dirs(&["node"], &dirs), Some(volta_dir.join("node")));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn npmrc_prefix_and_toolchain_overrides_are_used() {
        let home = test_home("npmrc-prefix");
        std::fs::write(
            home.join(".npmrc"),
            "registry=https://registry.npmjs.org/\nprefix = ~/.npm-custom\n",
        )
        .unwrap();
        assert_eq!(
            npm_prefix_from_npmrc(&home),
            Some(home.join(".npm-custom"))
        );

        let nvm = home.join("custom-nvm");
        let volta = home.join("custom-volta");
        let brew = home.join("custom-brew");
        let npm = home.join(".npm-custom");
        let nvm_bin = nvm.join("versions").join("node").join("v22.1.0").join("bin");
        std::fs::create_dir_all(&nvm_bin).unwrap();
        let dirs = extra_unix_dirs(
            Some(&home),
            Some(&nvm),
            Some(&volta),
            Some(&brew),
            Some(&npm),
        );
        for expected in [
            npm.join("bin"),
            volta.join("bin"),
            brew.join("bin"),
            nvm_bin,
        ] {
            assert!(dirs.contains(&expected), "missing {expected:?} in {dirs:?}");
        }
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn parses_tool_versions() {
        assert_eq!(parse_version("v18.0.0"), Some((18, 0, 0)));
        assert_eq!(parse_version("Node.js v20.11.1\n"), Some((20, 11, 1)));
        assert_eq!(parse_version("freebuff 0.2.3"), Some((0, 2, 3)));
        assert_eq!(parse_version("no version here"), None);
    }

    #[test]
    fn install_spec_runs_npm_global_install() {
        let spec = install_spec_with(
            &std::env::current_dir().unwrap(),
            PathBuf::from("npm-custom"),
        );
        let args: Vec<String> = spec.args.iter().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(spec.label, "npm install -g freebuff");
        assert!(
            args.windows(3)
                .any(|w| w[0] == "install" && w[1] == "-g" && w[2] == "freebuff"),
            "args: {args:?}"
        );
    }

    #[test]
    fn resolves_freebuff_cli() {
        let spec = build_spec_for(&std::env::current_dir().unwrap(), &Launch::Tui)
            .expect("resolve freebuff");
        assert!(spec.args.iter().any(|a| a == "--cwd"), "missing --cwd in {:?}", spec.args);
    }

    #[test]
    fn resume_spec_passes_conversation_id() {
        let spec = build_spec_for(
            &std::env::current_dir().unwrap(),
            &Launch::Resume("2026-01-01T00-00-00.000Z".into()),
        )
        .expect("resolve freebuff");
        let args: Vec<String> = spec.args.iter().map(|a| a.to_string_lossy().to_string()).collect();
        assert!(
            args.windows(2)
                .any(|w| w[0] == "--continue" && w[1] == "2026-01-01T00-00-00.000Z"),
            "args: {args:?}"
        );
    }

    /// Opt-in: runs the real official CLI with `--version` (no session, no Freebucks).
    #[test]
    #[ignore]
    fn real_freebuff_version_through_pty() {
        let spec = spec_with(
            &std::env::current_dir().unwrap(),
            vec![OsString::from("--version")],
            "freebuff --version".into(),
        )
        .expect("resolve freebuff CLI");
        let session = Session::spawn(&spec, 100, 30, Arc::new(|| {})).expect("spawn freebuff");
        let (seen, exited) = drain_for(&session, Duration::from_secs(25));
        assert!(
            seen.contains("0.2") || seen.contains("Usage") || seen.contains("freebuff"),
            "unexpected PTY output: {seen:?}"
        );
        assert!(exited, "freebuff --version did not exit; output: {seen:?}");
    }
}
