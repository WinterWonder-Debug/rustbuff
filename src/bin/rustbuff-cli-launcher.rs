//! Windows GUI-subsystem launcher for Rustbuff CLI.
//!
//! Shortcuts start this program, so Windows does not create a console window.
//! It starts the real `rustbuff-cli.exe` next to it with no console window.

#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    let target = dir.join("rustbuff-cli.exe");
    if target == exe {
        return;
    }
    let _ = Command::new(target)
        .args(std::env::args_os().skip(1))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

#[cfg(not(windows))]
fn main() {}
