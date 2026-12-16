use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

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

fn find_on_path(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for name in names {
            let cand = dir.join(name);
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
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

/// What to run: the normal TUI, a resumed chat, or the login flow.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Launch {
    Tui,
    Resume(String),
    Login,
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
            let node =
                std::env::var_os("FREEBUFF_NODE").unwrap_or_else(|| OsString::from("node"));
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
