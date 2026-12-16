#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
    Wry,
};
use tauri_plugin_updater::UpdaterExt;

const APP_URL: &str = "https://freebuff.com/app";
const WINDOW_LABEL: &str = "main";
const DEFAULT_WINDOW_W: f64 = 1280.0;
const DEFAULT_WINDOW_H: f64 = 860.0;
const MIN_WINDOW_W: f64 = 900.0;
const MIN_WINDOW_H: f64 = 600.0;
const STATE_FILE: &str = "window-state.json";
const ZOOM_MIN: f64 = 0.5;
const ZOOM_MAX: f64 = 2.0;
const ZOOM_STEP: f64 = 0.1;

/// Runs on every page: offline overlay on the app, and a hint banner if Google blocks
/// sign-in inside an embedded WebView.
const INIT_SCRIPT: &str = r#"
(function () {
  function openInBrowser(url) {
    try { window.open("rustbuff://open?url=" + encodeURIComponent(url), "_blank"); } catch (e) {}
  }
  // Track the tab's history stack in window.name (it survives cross-origin navigations)
  // so the Back/Forward menu items can be enabled only when history exists.
  try {
    var state = null;
    try { state = JSON.parse(window.name || "null"); } catch (e) { state = null; }
    if (!state || typeof state !== "object" || !Array.isArray(state.stack) || typeof state.idx !== "number") {
      state = { stack: [], idx: -1 };
    }
    var url = location.href;
    var navType = "navigate";
    try {
      var entry = performance.getEntriesByType("navigation")[0];
      if (entry && entry.type) navType = entry.type;
    } catch (e) {}
    if (navType === "reload" && state.idx >= 0) {
      state.stack[state.idx] = url;
    } else if (navType === "back_forward" && state.stack.length) {
      if (state.stack[state.idx - 1] === url) state.idx -= 1;
      else if (state.stack[state.idx + 1] === url) state.idx += 1;
      else {
        var found = state.stack.lastIndexOf(url);
        if (found >= 0) state.idx = found;
        else { state.stack = state.stack.slice(0, state.idx + 1); state.stack.push(url); state.idx = state.stack.length - 1; }
      }
    } else if (!(state.idx >= 0 && state.stack[state.idx] === url)) {
      state.stack = state.stack.slice(0, state.idx + 1);
      state.stack.push(url);
      state.idx = state.stack.length - 1;
    }
    var save = function () { try { window.name = JSON.stringify(state); } catch (e) {} };
    save();
    var push = history.pushState;
    history.pushState = function () {
      var r = push.apply(this, arguments);
      if (state.stack[state.idx] !== location.href) {
        state.stack = state.stack.slice(0, state.idx + 1);
        state.stack.push(location.href);
        state.idx = state.stack.length - 1;
        save();
      }
      return r;
    };
    var replace = history.replaceState;
    history.replaceState = function () {
      var r = replace.apply(this, arguments);
      if (state.idx >= 0) { state.stack[state.idx] = location.href; save(); }
      return r;
    };
    window.addEventListener("popstate", function () {
      var u = location.href;
      if (state.stack[state.idx - 1] === u) state.idx -= 1;
      else if (state.stack[state.idx + 1] === u) state.idx += 1;
      else { var f = state.stack.lastIndexOf(u); if (f >= 0) state.idx = f; }
      save();
    });
  } catch (e) {}
  var host = location.hostname;
  if (host === "freebuff.com" || host.endsWith(".freebuff.com")) {
    // Hide the sidebar "Download Desktop" button and the desktop app link under streaks and chats.
    var hideCss = ".workspace-sidebar-get-app, .workspace-sidebar-apps a[href='/desktop'] { display: none !important; }";
    function addHideStyle() {
      if (document.getElementById("__fb_hide_desktop_download")) return;
      var style = document.createElement("style");
      style.id = "__fb_hide_desktop_download";
      style.textContent = hideCss;
      (document.head || document.documentElement).appendChild(style);
    }
    addHideStyle();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addHideStyle);
    function showOffline() {
      var el = document.getElementById("__fb_offline");
      if (!el) {
        el = document.createElement("div");
        el.id = "__fb_offline";
        el.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#0c0c0c;color:#e5e5e5;font:15px system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:24px";
        var title = document.createElement("div");
        title.textContent = "You are offline";
        title.style.cssText = "font-size:20px;font-weight:600";
        var sub = document.createElement("div");
        sub.textContent = "Freebuff needs a network connection. It reloads when the connection returns.";
        var btn = document.createElement("button");
        btn.textContent = "Retry";
        btn.style.cssText = "padding:8px 20px;border-radius:8px;border:0;background:#e5e5e5;color:#111;font:inherit;cursor:pointer";
        btn.onclick = function () { location.reload(); };
        el.appendChild(title); el.appendChild(sub); el.appendChild(btn);
        (document.body || document.documentElement).appendChild(el);
      }
      el.style.display = "flex";
    }
    if (!navigator.onLine) showOffline();
    window.addEventListener("offline", showOffline);
    window.addEventListener("online", function () { location.reload(); });
    function addLoginHint() {
      var path = location.pathname || "";
      if (!/^\/(login|sign-?in|sign-?up)/i.test(path)) return;
      if (document.getElementById("__fb_login_hint")) return;
      var bar = document.createElement("div");
      bar.id = "__fb_login_hint";
      bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#1e3a5f;color:#fff;font:13px system-ui,sans-serif;padding:10px 14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:center;text-align:center";
      var span = document.createElement("span");
      span.textContent = "Tip: GitHub and email sign-in work inside this app. Google may block embedded windows.";
      var browser = document.createElement("button");
      browser.textContent = "Open in browser";
      browser.style.cssText = "padding:4px 10px;border-radius:6px;border:0;background:#fff;color:#111;font:inherit;cursor:pointer";
      browser.onclick = function () { openInBrowser("https://freebuff.com/login"); };
      var close = document.createElement("button");
      close.textContent = "Dismiss";
      close.style.cssText = "padding:4px 10px;border-radius:6px;border:0;background:transparent;color:#cbd5e1;font:inherit;cursor:pointer;text-decoration:underline";
      close.onclick = function () { bar.remove(); };
      bar.appendChild(span); bar.appendChild(browser); bar.appendChild(close);
      (document.body || document.documentElement).appendChild(bar);
    }
    addLoginHint();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addLoginHint);
    setInterval(addLoginHint, 1500);
  }
  if (host === "accounts.google.com") {
    var shown = false;
    function checkBlocked() {
      if (shown) return;
      var text = document.body ? document.body.innerText : "";
      if (/This browser or app may not be secure|Couldn.t sign you in|disallowed_useragent|Error 400|That.s an error|invalid_request/i.test(text)) {
        shown = true;
        var el = document.createElement("div");
        el.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#7c2d12;color:#fff;font:14px system-ui,sans-serif;padding:12px 16px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;text-align:center";
        var msg = document.createElement("span");
        msg.textContent = "Google blocks sign-in inside app windows. Use GitHub or email sign-in in this app, or open Freebuff in your browser.";
        var back = document.createElement("button");
        back.textContent = "Use GitHub or email";
        back.style.cssText = "padding:4px 12px;border-radius:6px;border:0;background:#fff;color:#111;font:inherit;cursor:pointer";
        back.onclick = function () { location.href = "https://freebuff.com/login"; };
        var browser = document.createElement("button");
        browser.textContent = "Open in browser";
        browser.style.cssText = "padding:4px 12px;border-radius:6px;border:0;background:#fde68a;color:#111;font:inherit;cursor:pointer";
        browser.onclick = function () { openInBrowser("https://freebuff.com/login"); };
        el.appendChild(msg); el.appendChild(back); el.appendChild(browser);
        (document.body || document.documentElement).appendChild(el);
      }
    }
    setInterval(checkBlocked, 1000);
    window.addEventListener("load", checkBlocked);
  }
})();
"#;

/// Saved window geometry in logical pixels: outer top-left, inner size.
#[derive(Serialize, Deserialize)]
struct WindowState {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    #[serde(default)]
    maximized: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: DEFAULT_WINDOW_W,
            height: DEFAULT_WINDOW_H,
            maximized: false,
        }
    }
}

/// App-wide shell state: menu items whose enabled state follows the page history, and zoom.
struct ShellState {
    back: MenuItem<Wry>,
    forward: MenuItem<Wry>,
    zoom: Mutex<f64>,
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(STATE_FILE))
}

fn read_state(path: &Path) -> Option<WindowState> {
    let text = fs::read_to_string(path).ok()?;
    let st: WindowState = serde_json::from_str(&text).ok()?;
    let finite = st.x.is_finite() && st.y.is_finite() && st.width.is_finite() && st.height.is_finite();
    finite.then_some(st)
}

fn save_state(app: &AppHandle, state: &WindowState) {
    let Some(path) = state_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

/// Current geometry, unless the window is minimized or fullscreen.
fn current_bounds(window: &Window) -> Option<WindowState> {
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return None;
    }
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;
    if scale <= 0.0 || size.width == 0 || size.height == 0 {
        return None;
    }
    Some(WindowState {
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        width: size.width as f64 / scale,
        height: size.height as f64 / scale,
        maximized: false,
    })
}

/// Fit a saved rectangle into the work area of the monitor it lands on.
/// Returns `(x, y, width, height)` in logical pixels, or `None` if no monitor shows it.
fn fit_to_monitor(b: &WindowState, monitors: &[tauri::Monitor]) -> Option<(f64, f64, f64, f64)> {
    monitors.iter().find_map(|m| {
        let scale = m.scale_factor();
        if scale <= 0.0 {
            return None;
        }
        let area = m.work_area();
        let mx = area.position.x as f64 / scale;
        let my = area.position.y as f64 / scale;
        let mw = area.size.width as f64 / scale;
        let mh = area.size.height as f64 / scale;
        let overlap_x = (b.x + b.width).min(mx + mw) - b.x.max(mx);
        let overlap_y = (b.y + b.height).min(my + mh) - b.y.max(my);
        if overlap_x < 120.0 || overlap_y < 80.0 {
            return None;
        }
        let w = b.width.min(mw).max(MIN_WINDOW_W.min(mw));
        let h = b.height.min(mh).max(MIN_WINDOW_H.min(mh));
        let x = b.x.clamp(mx, (mx + mw - w).max(mx));
        let y = b.y.clamp(my, (my + mh - h).max(my));
        Some((x, y, w, h))
    })
}

const APP_DOMAINS: &[&str] = &["freebuff.com", "codebuff.com"];
/// Sign-in providers the login page redirects through. The OAuth callback only works
/// when the whole flow stays in this WebView session.
const AUTH_DOMAINS: &[&str] = &["github.com", "accounts.google.com", "appleid.apple.com"];

fn host_matches(host: &str, domains: &[&str]) -> bool {
    domains
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// True when the address belongs inside the WebView: the app itself, plus the sign-in
/// pages of its OAuth providers. Ordinary pages on provider domains, like github.com
/// links in a chat reply, are external and open in the browser.
fn is_internal_url(url: &Url) -> bool {
    let Some(raw_host) = url.host_str() else {
        return false;
    };
    let host = raw_host.trim_end_matches('.').to_ascii_lowercase();
    if host_matches(&host, APP_DOMAINS) {
        return true;
    }
    if host_matches(&host, AUTH_DOMAINS) {
        if host == "github.com" {
            let path = url.path();
            return ["/login", "/sessions", "/orgs/"]
                .iter()
                .any(|p| path.starts_with(p));
        }
        return true;
    }
    false
}

/// Open a web or mail link in the default browser.
fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        let _ = open::that_detached(url.as_str());
    }
}

/// Native menu bar: navigation controls and view controls.
fn build_menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, MenuItem<Wry>, MenuItem<Wry>)> {
    let back = MenuItem::with_id(app, "nav-back", "Back", true, Some("Alt+Left"))?;
    let forward = MenuItem::with_id(app, "nav-forward", "Forward", true, Some("Alt+Right"))?;
    let reload = MenuItem::with_id(app, "nav-reload", "Reload", true, Some("F5"))?;
    let home = MenuItem::with_id(app, "nav-home", "Home", true, Some("Alt+Home"))?;
    let browser = MenuItem::with_id(
        app,
        "nav-browser",
        "Open in Browser",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    let navigate = Submenu::with_items(
        app,
        "Navigate",
        true,
        &[&back, &forward, &reload, &home, &browser],
    )?;

    let zoom_in = MenuItem::with_id(app, "view-zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?;
    let zoom_out = MenuItem::with_id(app, "view-zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?;
    let zoom_reset =
        MenuItem::with_id(app, "view-zoom-reset", "Reset Zoom", true, Some("CmdOrCtrl+0"))?;
    let fullscreen = MenuItem::with_id(app, "view-fullscreen", "Fullscreen", true, Some("F11"))?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[&zoom_in, &zoom_out, &zoom_reset, &fullscreen],
    )?;

    let updates = MenuItem::with_id(
        app,
        "help-updates",
        "Check for Updates…",
        true,
        None::<&str>,
    )?;
    let help = Submenu::with_items(app, "Help", true, &[&updates])?;

    let menu = Menu::with_items(app, &[&navigate, &view, &help])?;
    Ok((menu, back, forward))
}

#[derive(Debug, PartialEq, Eq)]
enum RustbuffAction {
    OpenBrowser(Url),
    InstallUpdate,
}

/// Action URLs let the remote page ask Rustbuff to open a link or install an update.
fn parse_rustbuff_url(url: &Url) -> Option<RustbuffAction> {
    if url.scheme() != "rustbuff" {
        return None;
    }
    match url.host_str()? {
        "open" => {
            let target = url
                .query_pairs()
                .find(|(key, _)| key == "url")
                .map(|(_, value)| value.into_owned())?;
            let parsed = Url::parse(&target).ok()?;
            matches!(parsed.scheme(), "http" | "https").then_some(RustbuffAction::OpenBrowser(parsed))
        }
        "install-update" => Some(RustbuffAction::InstallUpdate),
        _ => None,
    }
}

fn handle_rustbuff_url(app: &AppHandle, url: &Url) -> bool {
    let Some(action) = parse_rustbuff_url(url) else {
        return url.scheme() == "rustbuff";
    };
    match action {
        RustbuffAction::OpenBrowser(target) => open_external(&target),
        RustbuffAction::InstallUpdate => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = install_update(app).await;
            });
        }
    }
    true
}

fn show_update_prompt(window: &WebviewWindow, version: &str) {
    let version_json = serde_json::to_string(version).unwrap_or_else(|_| "\"\"".into());
    let js = r#"(function(){var id="__rb_update";var old=document.getElementById(id);if(old)old.remove();var el=document.createElement("div");el.id=id;el.style.cssText="position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#1e3a5f;color:#fff;font:13px system-ui,sans-serif;padding:12px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;max-width:420px";var msg=document.createElement("span");msg.textContent="Rustbuff "+__VERSION__+" is available.";var btn=document.createElement("button");btn.textContent="Install update";btn.style.cssText="padding:4px 10px;border-radius:6px;border:0;background:#fff;color:#111;font:inherit;cursor:pointer";btn.onclick=function(){btn.disabled=true;btn.textContent="Installing…";try{window.open("rustbuff://install-update","_blank");}catch(e){btn.disabled=false;btn.textContent="Install update";msg.textContent="Update failed: "+e;}};var later=document.createElement("button");later.textContent="Later";later.style.cssText="padding:4px 10px;border-radius:6px;border:0;background:transparent;color:#cbd5e1;font:inherit;cursor:pointer;text-decoration:underline";later.onclick=function(){el.remove();};el.appendChild(msg);el.appendChild(btn);el.appendChild(later);(document.body||document.documentElement).appendChild(el);})()"#.replace("__VERSION__", &version_json);
    let _ = window.eval(js);
}

fn check_for_updates(app: &AppHandle, manual: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = match app.updater() {
            Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
            return;
        };
        match result {
            Ok(Some(update)) => show_update_prompt(&window, &update.version),
            Ok(None) => {
                if manual {
                    show_toast(&window, "Rustbuff is up to date.");
                }
            }
            Err(e) => {
                if manual {
                    show_toast(&window, &format!("Update check failed: {e}"));
                }
            }
        }
    });
}

async fn install_update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

/// Copy the old Freebuff desktop WebView profile once so an existing login carries over.
#[cfg(windows)]
fn migrate_legacy_profile() {
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let base = PathBuf::from(local);
    let old = base.join("com.freebuff.rust").join("EBWebView");
    let new = base.join("com.rustbuff.app").join("EBWebView");
    if !old.is_dir() || new.exists() {
        return;
    }
    if let Some(parent) = new.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = copy_dir_all(&old, &new);
}

#[cfg(any(windows, test))]
fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), &to)?;
        }
    }
    Ok(())
}

/// Ask the page whether history has entries to go back/forward to, and update the menu.
fn refresh_nav_state(app: &AppHandle) {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return;
    };
    let Some(state) = app.try_state::<ShellState>() else {
        return;
    };
    let back = state.back.clone();
    let forward = state.forward.clone();
    let _ = window.eval_with_callback(
        "(function(){try{var s=JSON.parse(window.name||'null');if(s&&Array.isArray(s.stack)&&typeof s.idx==='number')return [s.idx>0,s.idx<s.stack.length-1];}catch(e){}return [true,true];})()",
        move |result| {
            if let Ok((can_back, can_forward)) = serde_json::from_str::<(bool, bool)>(&result) {
                let _ = back.set_enabled(can_back);
                let _ = forward.set_enabled(can_forward);
            }
        },
    );
}

fn refresh_nav_state_later(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(600));
        refresh_nav_state(&app);
    });
}

fn set_zoom(app: &AppHandle, zoom: f64) {
    let zoom = zoom.clamp(ZOOM_MIN, ZOOM_MAX);
    if let Some(state) = app.try_state::<ShellState>() {
        if let Ok(mut current) = state.zoom.lock() {
            *current = zoom;
        }
    }
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.set_zoom(zoom);
    }
}

fn zoom_by(app: &AppHandle, delta: f64) {
    let current = app
        .try_state::<ShellState>()
        .and_then(|s| s.zoom.lock().ok().map(|z| *z))
        .unwrap_or(1.0);
    set_zoom(app, ((current + delta) * 100.0).round() / 100.0);
}

/// Small in-page toast, used for download results.
fn show_toast(window: &WebviewWindow, message: &str) {
    let msg = serde_json::to_string(message).unwrap_or_else(|_| "\"\"".into());
    let js = format!(
        r#"(function(){{var id="__fb_toast";var old=document.getElementById(id);if(old)old.remove();var el=document.createElement("div");el.id=id;el.textContent={msg};el.style.cssText="position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#1f2937;color:#fff;font:13px system-ui,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.4)";(document.body||document.documentElement).appendChild(el);setTimeout(function(){{el.remove()}},4000);}})()"#
    );
    let _ = window.eval(js);
}

/// Pick a path in `dir` that does not overwrite an existing file.
fn unique_path(dir: &Path, name: &OsStr) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("download");
    let ext = path.extension().and_then(|s| s.to_str());
    for n in 1..1000 {
        let file = match ext {
            Some(ext) => format!("{stem} ({n}).{ext}"),
            None => format!("{stem} ({n})"),
        };
        let candidate = dir.join(file);
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(name)
}

fn handle_menu(app: &AppHandle, id: &str) {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return;
    };
    match id {
        "nav-back" => {
            let _ = window.eval("history.back()");
            refresh_nav_state_later(app);
        }
        "nav-forward" => {
            let _ = window.eval("history.forward()");
            refresh_nav_state_later(app);
        }
        "nav-reload" => {
            let _ = window.reload();
        }
        "nav-home" => {
            if let Ok(url) = APP_URL.parse::<Url>() {
                let _ = window.navigate(url);
            }
        }
        "nav-browser" => {
            if let Ok(url) = window.url() {
                open_external(&url);
            }
        }
        "view-zoom-in" => zoom_by(app, ZOOM_STEP),
        "view-zoom-out" => zoom_by(app, -ZOOM_STEP),
        "view-zoom-reset" => set_zoom(app, 1.0),
        "view-fullscreen" => {
            let fullscreen = window.is_fullscreen().unwrap_or(false);
            let _ = window.set_fullscreen(!fullscreen);
        }
        "help-updates" => check_for_updates(app, true),
        _ => {}
    }
}

/// Reload the webview if it stops answering a periodic JS ping (renderer crash).
fn start_watchdog(handle: AppHandle) {
    std::thread::spawn(move || {
        let mut misses = 0u32;
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let Some(window) = handle.get_webview_window(WINDOW_LABEL) else {
                break;
            };
            if window.is_minimized().unwrap_or(false) {
                misses = 0;
                continue;
            }
            refresh_nav_state(&handle);
            let pong = Arc::new(AtomicBool::new(false));
            let pong_cb = pong.clone();
            let sent = window
                .eval_with_callback("1", move |_| pong_cb.store(true, Ordering::Relaxed))
                .is_ok();
            let mut answered = false;
            if sent {
                for _ in 0..20 {
                    std::thread::sleep(Duration::from_millis(200));
                    if pong.load(Ordering::Relaxed) {
                        answered = true;
                        break;
                    }
                }
            }
            if answered {
                misses = 0;
            } else {
                misses += 1;
                if misses >= 3 {
                    misses = 0;
                    let _ = window.reload();
                }
            }
        }
    });
}

/// Decide whether the WebView may navigate to `url`. External links go to the browser.
fn allow_navigation(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" if is_internal_url(url) => true,
        "http" | "https" | "mailto" | "tel" => {
            open_external(url);
            false
        }
        "about" | "data" | "blob" => true,
        _ => false,
    }
}

fn main() {
    #[cfg(windows)]
    migrate_legacy_profile();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if window.label() != WINDOW_LABEL {
                return;
            }
            if let WindowEvent::CloseRequested { .. } = event {
                // When maximized, keep the last saved normal bounds and remember to maximize.
                let state = if window.is_maximized().unwrap_or(false) {
                    let mut st = state_path(window.app_handle())
                        .and_then(|p| read_state(&p))
                        .unwrap_or_default();
                    st.maximized = true;
                    Some(st)
                } else {
                    current_bounds(window)
                };
                if let Some(st) = state {
                    save_state(window.app_handle(), &st);
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let saved = state_path(&handle).and_then(|p| read_state(&p));
            let fitted = saved.as_ref().and_then(|b| {
                fit_to_monitor(b, &handle.available_monitors().unwrap_or_default())
            });
            let (width, height, position) = match fitted {
                Some((x, y, w, h)) => (w, h, Some((x, y))),
                None => (DEFAULT_WINDOW_W, DEFAULT_WINDOW_H, None),
            };

            let (menu, back, forward) = build_menu(&handle)?;
            app.manage(ShellState {
                back,
                forward,
                zoom: Mutex::new(1.0),
            });

            let url: Url = APP_URL.parse()?;
            let handle_new_window = handle.clone();
            let handle_navigation = handle.clone();
            let handle_download = handle.clone();
            let mut builder =
                WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(url))
                    .title("Rustbuff — a free Rust Freebuff alternative")
                    .inner_size(width, height)
                    .min_inner_size(MIN_WINDOW_W, MIN_WINDOW_H)
                    .initialization_script(INIT_SCRIPT)
                    .on_navigation(move |url| {
                        if handle_rustbuff_url(&handle_navigation, url) {
                            return false;
                        }
                        allow_navigation(url)
                    })
                    .on_new_window(move |url, _features| -> NewWindowResponse<Wry> {
                        if url.scheme() == "rustbuff" {
                            handle_rustbuff_url(&handle_new_window, &url);
                        } else if matches!(url.scheme(), "http" | "https") && is_internal_url(&url) {
                            if let Some(window) =
                                handle_new_window.get_webview_window(WINDOW_LABEL)
                            {
                                let _ = window.navigate(url);
                            }
                        } else {
                            open_external(&url);
                        }
                        NewWindowResponse::Deny
                    })
                    .on_download(move |_webview, event| {
                        match event {
                            DownloadEvent::Requested { destination, .. } => {
                                let dir = handle_download
                                    .path()
                                    .download_dir()
                                    .unwrap_or_else(|_| std::env::temp_dir());
                                let name = destination
                                    .file_name()
                                    .map(|n| n.to_os_string())
                                    .unwrap_or_else(|| "download".into());
                                *destination = unique_path(&dir, &name);
                            }
                            DownloadEvent::Finished { path, success, .. } => {
                                if let Some(window) =
                                    handle_download.get_webview_window(WINDOW_LABEL)
                                {
                                    let message = match (success, path) {
                                        (true, Some(path)) => format!(
                                            "Downloaded {}",
                                            path.file_name()
                                                .and_then(|n| n.to_str())
                                                .unwrap_or("file")
                                        ),
                                        (true, None) => "Download finished".to_string(),
                                        (false, _) => "Download failed".to_string(),
                                    };
                                    show_toast(&window, &message);
                                }
                            }
                            _ => {}
                        }
                        true
                    })
                    .on_page_load(|window, payload| {
                        if payload.event() == PageLoadEvent::Finished {
                            let app = window.app_handle();
                            if let Some(state) = app.try_state::<ShellState>() {
                                let zoom = state.zoom.lock().map(|z| *z).unwrap_or(1.0);
                                if (zoom - 1.0).abs() > f64::EPSILON {
                                    let _ = window.set_zoom(zoom);
                                }
                            }
                            refresh_nav_state(app);
                        }
                    });
            if let Some((x, y)) = position {
                builder = builder.position(x, y);
            }
            let window = builder.build()?;
            let _ = window.set_menu(menu)?;
            if saved.map(|b| b.maximized).unwrap_or(false) {
                let _ = window.maximize();
            }
            start_watchdog(handle.clone());
            let update_handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                check_for_updates(&update_handle, false);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Rustbuff");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn internal(url: &str) -> bool {
        is_internal_url(&url.parse::<Url>().unwrap())
    }

    #[test]
    fn classifies_urls() {
        assert!(internal("https://freebuff.com/app"));
        assert!(internal("https://www.freebuff.com/login"));
        assert!(internal("https://codebuff.com/api"));
        assert!(internal("https://github.com/login?client_id=x"));
        assert!(internal("https://github.com/sessions/two-factor"));
        assert!(internal("https://accounts.google.com/v3/signin/identifier"));
        assert!(internal("https://appleid.apple.com/auth/authorize"));
        assert!(!internal("https://github.com/CodebuffAI/freebuff"));
        assert!(!internal("https://example.org/"));
        assert!(!internal("https://freebuff.com.evil.example/"));
    }

    #[test]
    fn parses_action_urls_and_rejects_other_links() {
        let parsed = parse_rustbuff_url(
            &"rustbuff://open?url=https%3A%2F%2Ffreebuff.com%2Flogin"
                .parse::<Url>()
                .unwrap(),
        );
        assert_eq!(
            parsed,
            Some(RustbuffAction::OpenBrowser(
                "https://freebuff.com/login".parse::<Url>().unwrap()
            ))
        );
        assert_eq!(
            parse_rustbuff_url(&"rustbuff://install-update".parse::<Url>().unwrap()),
            Some(RustbuffAction::InstallUpdate)
        );
        assert_eq!(
            parse_rustbuff_url(
                &"rustbuff://open?url=file%3A%2F%2F%2Fetc%2Fpasswd"
                    .parse::<Url>()
                    .unwrap()
            ),
            None
        );
        assert_eq!(
            parse_rustbuff_url(&"https://freebuff.com/app".parse::<Url>().unwrap()),
            None
        );
    }

    #[cfg(windows)]
    #[test]
    fn migrates_nested_profile_files() {
        let dir = std::env::temp_dir().join(format!("fb-rs-profile-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let src = dir.join("old");
        let dst = dir.join("new");
        fs::create_dir_all(src.join("nested")).unwrap();
        fs::write(src.join("Cookies"), b"cookie").unwrap();
        fs::write(src.join("nested").join("leveldb"), b"data").unwrap();
        copy_dir_all(&src, &dst).unwrap();
        assert_eq!(fs::read(dst.join("Cookies")).unwrap(), b"cookie");
        assert_eq!(fs::read(dst.join("nested").join("leveldb")).unwrap(), b"data");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_names_do_not_overwrite() {
        let dir = std::env::temp_dir().join(format!("fb-rs-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let first = unique_path(&dir, OsStr::new("file.txt"));
        assert_eq!(first, dir.join("file.txt"));
        fs::write(&first, b"x").unwrap();
        let second = unique_path(&dir, OsStr::new("file.txt"));
        assert_eq!(second, dir.join("file (1).txt"));
        let _ = fs::remove_dir_all(&dir);
    }
}
