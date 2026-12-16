//! Desktop notifications (Windows toasts via notify-rust), sent off the UI thread.

/// AppUserModelID tagged on the Start Menu shortcut by scripts/install-shortcuts.ps1.
/// Windows only shows a toast for an app ID that has a registered Start Menu shortcut;
/// without one it drops the toast silently (show() still returns Ok).
#[cfg(windows)]
const WINDOWS_APP_ID: &str = "Rustbuff.CLI";

/// True when the Start Menu shortcut with our app ID is installed.
#[cfg(windows)]
fn windows_app_id_registered() -> bool {
    let Some(appdata) = std::env::var_os("APPDATA") else {
        return false;
    };
    let lnk = std::path::PathBuf::from(appdata)
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join("Rustbuff")
        .join("Rustbuff CLI.lnk");
    lnk.is_file()
}

/// Desktop notification. Runs off the UI thread.
pub fn send(title: &str, body: &str) {
    let title = title.to_string();
    let body = body.to_string();
    std::thread::spawn(move || {
        let mut n = notify_rust::Notification::new();
        n.appname("Rustbuff").summary(&title).body(&body);
        // Use our own app ID (proper name and icon) when installed; otherwise keep
        // notify-rust's default so the toast still shows (labeled PowerShell).
        #[cfg(windows)]
        if windows_app_id_registered() {
            n.app_id(WINDOWS_APP_ID);
        }
        if let Err(e) = n.show() {
            eprintln!("notification failed: {e:?}");
        }
    });
}

#[cfg(test)]
mod tests {
    /// Live check: run with `cargo test toast_live_check -- --ignored`.
    #[test]
    #[ignore]
    fn toast_live_check() {
        super::send("Rustbuff finished", "This is a test notification");
        std::thread::sleep(std::time::Duration::from_secs(8));
    }
}
