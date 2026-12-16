//! Classifies the freebuff TUI screen (text rows, ANSI stripped) into a state.
//! The rules follow bufflink's research on freebuff 0.2.x screens.

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ScreenState {
    Idle,
    Busy,
    ModelSplash,
    ModelList,
    Login,
    SessionEnded,
    KickedOut,
    AlreadyRunning,
    TakeOver,
    FreebucksGate,
    HoursGate,
    Booting,
    Unknown,
}

pub fn classify(rows: &[String]) -> ScreenState {
    let any = |needle: &str| rows.iter().any(|r| r.contains(needle));

    if any("Not enough Freebucks") && (any("against") || any("Enter opens plans")) {
        return ScreenState::FreebucksGate;
    }
    if any("Not enough hours for") && any("an hour on it takes") {
        return ScreenState::HoursGate;
    }
    if any("one session across CLI and Desktop") || any("Take over to stop the other") {
        return ScreenState::TakeOver;
    }
    if any("Freebuff is already running") {
        return ScreenState::AlreadyRunning;
    }
    if any("Press ENTER to login") || any("Press Enter to login") {
        return ScreenState::Login;
    }
    if any("Session ended") && any("Press Enter to continue") {
        return ScreenState::SessionEnded;
    }
    if any("Another freebuff instance took over this account") {
        return ScreenState::KickedOut;
    }
    if rows.iter().any(|r| is_busy_row(r)) {
        return ScreenState::Busy;
    }

    // Input box / model box borders.
    let boxes = rows
        .iter()
        .filter(|r| r.contains('╭') && r.contains('╮'))
        .count();
    let model_picker_footer = any("choose model") && any("Tab reasoning");
    if any("Show fewer") || model_picker_footer {
        return ScreenState::ModelList;
    }
    if any("Start coding for free")
        || any("Freebucks/hr")
        || any("Choose a model to start a new session")
        || has_see_all_models(rows)
    {
        return ScreenState::ModelSplash;
    }

    let has_status_row = active_model(rows).is_some();
    let has_placeholder = any("Enter a coding task or / for commands");
    let has_end_session = any("✕ End session");
    let has_input_box = boxes >= 1;
    if has_status_row && (has_placeholder || has_end_session || has_input_box) {
        return ScreenState::Idle;
    }

    if any("█") && !has_any_marker(rows) {
        return ScreenState::Booting;
    }
    ScreenState::Unknown
}

fn is_busy_row(row: &str) -> bool {
    if !(row.contains("thinking...") || row.contains("working...")) {
        return false;
    }
    if row.contains("Esc") {
        return true;
    }
    // "thinking... 12s" shape.
    let bytes = row.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i > start && i < bytes.len() && bytes[i] == b's' {
                return true;
            }
        } else {
            i += 1;
        }
    }
    false
}

fn has_see_all_models(rows: &[String]) -> bool {
    rows.iter().any(|row| {
        let Some(idx) = row.find("See all ") else {
            return false;
        };
        let after = &row[idx + "See all ".len()..];
        let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
        !digits.is_empty() && after[digits.len()..].trim_start().starts_with("models")
    })
}

fn has_any_marker(rows: &[String]) -> bool {
    const MARKERS: [&str; 16] = [
        "Start coding for free",
        "Freebuff will run commands",
        "Directory ",
        "Enter a coding task",
        "thinking...",
        "working...",
        "Not enough Freebucks",
        "Not enough hours",
        "Freebuff is already running",
        "Another freebuff instance",
        "See all ",
        "Choose a model to start a new session",
        "Freebucks/hr",
        "Session ended",
        "Press Enter to continue",
        "Show fewer",
    ];
    MARKERS
        .iter()
        .any(|m| rows.iter().any(|r| r.contains(m)))
}

/// The live-session status row: a model name with `/model` or a time figure (`58m left` / `1h left`).
/// A long working directory can soft-wrap the row so `/model` splits into `/` + `model to change`;
/// that wrapped pair counts as the status row too.
pub fn active_model(rows: &[String]) -> Option<String> {
    if let Some(name) = rows.iter().find_map(|row| parse_status_row(row)) {
        return Some(name);
    }
    for pair in rows.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        if b.trim_start().starts_with("model to change") && a.contains(" · ") {
            let name = a[..a.find(" · ").unwrap()].trim();
            if !name.is_empty() && name.len() < 60 {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn parse_status_row(row: &str) -> Option<String> {
    if row.contains("Freebucks") {
        return None;
    }
    if row.contains("/model") {
        let sep = [row.find(" · "), row.find(" • ")]
            .into_iter()
            .flatten()
            .min()?;
        let name = row[..sep].trim();
        if name.is_empty() {
            return None;
        }
        return Some(name.to_string());
    }
    if !row.contains('·') {
        return None;
    }
    let sep = row.find(" · ")?;
    let name = row[..sep].trim();
    if name.is_empty() {
        return None;
    }
    let after = row[sep + " · ".len()..].trim_start();
    let time = time_left_at_start(after)?;
    let rest = after[time.len()..].trim_start();
    if !(rest.is_empty() || rest.starts_with('·') || rest.starts_with('✕')) {
        return None;
    }
    Some(name.to_string())
}

fn time_left_at_start(s: &str) -> Option<&str> {
    let bytes = s.as_bytes();
    let mut j = 0;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    if j == 0 || j >= bytes.len() {
        return None;
    }
    if bytes[j] != b'h' && bytes[j] != b'm' {
        return None;
    }
    if s[j + 1..].starts_with(" left") {
        Some(&s[..j + 1 + " left".len()])
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(lines: &[&str]) -> Vec<String> {
        lines.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn classifies_splash_idle_busy_and_login() {
        let splash = rows(&[
            "Welcome to Freebuff",
            "Start coding for free",
            "Freebucks/hr",
        ]);
        assert_eq!(classify(&splash), ScreenState::ModelSplash);

        let idle = rows(&[
            "GLM 5.3 Flash • max · /model to change",
            "╭──────────────────────────────╮",
            "│ Enter a coding task or / for commands │",
            "╰──────────────────────────────╯",
        ]);
        assert_eq!(classify(&idle), ScreenState::Idle);

        let busy = rows(&["GLM 5.3 Flash • max", "thinking... 12s  Esc to cancel"]);
        assert_eq!(classify(&busy), ScreenState::Busy);

        let login = rows(&["Press ENTER to login"]);
        assert_eq!(classify(&login), ScreenState::Login);
    }

    #[test]
    fn classifies_real_0239_idle_screen_with_ad_and_wrapped_status() {
        // Rows captured from freebuff 0.2.39 at 120x35: banner art, ad box, input box,
        // then a status row soft-wrapped after "· /" because the folder path is long.
        let screen = rows(&[
            " ███▀▀▀▀▀▀▀▀                        ██                 ██    ██▀",
            "│ Starter plan                                                     │",
            "│ 🎁 Every streak day earns XP toward rewards                      │",
            " Try one of these:",
            " ╭────────────────────────────────────────────────────────────────────╮",
            " │ Runpod credits for startups: $1K to $5K                            │",
            " ╰────────────────────────────────────────────────────────────────────╯",
            " ╭──────────────────────────────────────────────────────────────────────╮",
            " │  ▍Enter a coding task or / for commands                              │",
            " ╰──────────────────────────────────────────────────────────────────────╯",
            " DeepSeek V4.1 Flash Fast • High · ~\\.config\\freebuff-desktop\\local-projects\\a78bb58c · /",
            " model to change · Chat: New chat",
            " ← for history · ? for help",
        ]);
        assert_eq!(classify(&screen), ScreenState::Idle);
    }

    #[test]
    fn classifies_gates() {
        let gate = rows(&["Not enough Freebucks — 0 against 0 left", "Enter opens plans"]);
        assert_eq!(classify(&gate), ScreenState::FreebucksGate);
        let ended = rows(&["Session ended · 3 Freebucks left", "Press Enter to continue in a new session"]);
        assert_eq!(classify(&ended), ScreenState::SessionEnded);
        let kick = rows(&["Another freebuff instance took over this account."]);
        assert_eq!(classify(&kick), ScreenState::KickedOut);
    }
}
