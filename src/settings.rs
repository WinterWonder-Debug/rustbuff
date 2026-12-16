use std::path::PathBuf;

use serde::{Deserialize, Serialize};

fn default_true() -> bool {
    true
}

fn default_font() -> f32 {
    14.0
}

/// Saved between runs: folder, font size, prompt history, recent files, window size.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default = "default_font")]
    pub font_size: f32,
    #[serde(default)]
    pub history: Vec<String>,
    #[serde(default)]
    pub recent_files: Vec<String>,
    #[serde(default)]
    pub window: Option<[f32; 2]>,
    #[serde(default = "default_true")]
    pub auto_start: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            cwd: None,
            font_size: default_font(),
            history: Vec::new(),
            recent_files: Vec::new(),
            window: None,
            auto_start: true,
        }
    }
}

pub fn config_dir() -> PathBuf {
    if let Ok(d) = std::env::var("RUSTBUFF_DIR") {
        if !d.trim().is_empty() {
            return PathBuf::from(d);
        }
    }
    #[cfg(windows)]
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata).join("rustbuff");
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".config").join("rustbuff")
}

pub fn settings_path() -> PathBuf {
    config_dir().join("settings.json")
}

pub fn load() -> Settings {
    let mut s: Settings = std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    s.font_size = s.font_size.clamp(9.0, 28.0);
    if s.history.len() > 200 {
        s.history.drain(..s.history.len() - 200);
    }
    if s.recent_files.len() > 20 {
        s.recent_files.truncate(20);
    }
    s
}

pub fn save(settings: &Settings) {
    let dir = config_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(json) = serde_json::to_string_pretty(settings) {
        let _ = std::fs::write(dir.join("settings.json"), json);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_roundtrip() {
        let dir = std::env::temp_dir().join(format!("fbc-settings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let old = std::env::var_os("RUSTBUFF_DIR");
        // SAFETY: only this test touches this variable.
        unsafe { std::env::set_var("RUSTBUFF_DIR", &dir) };
        let s = Settings {
            cwd: Some("C:/work".into()),
            font_size: 18.0,
            history: vec!["first".into(), "second".into()],
            recent_files: vec!["src/main.rs".into()],
            window: Some([1100.0, 700.0]),
            auto_start: false,
        };
        save(&s);
        let loaded = load();
        // SAFETY: see above.
        unsafe {
            match old {
                Some(v) => std::env::set_var("RUSTBUFF_DIR", v),
                None => std::env::remove_var("RUSTBUFF_DIR"),
            }
        }
        assert_eq!(loaded.cwd.as_deref(), Some("C:/work"));
        assert_eq!(loaded.font_size, 18.0);
        assert_eq!(loaded.history, vec!["first", "second"]);
        assert_eq!(loaded.recent_files, vec!["src/main.rs"]);
        assert_eq!(loaded.window, Some([1100.0, 700.0]));
        assert!(!loaded.auto_start);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
