use std::collections::{BTreeSet, VecDeque};
use std::fs;
use std::io::BufWriter;
use std::num::NonZeroU16;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crossbeam_channel::{Receiver, Sender, unbounded};
use eframe::egui::{self, Color32, Context, Key, Modifiers, RichText, Ui};

use crate::files::FileIndex;
use crate::manicode::{self, ChatBlock, ChatItem, ChatInfo, LogEvent, LogTail, Message};
use crate::notify;
use crate::pty_session::{self, Launch, Session, SessionEvent};
use crate::screen_state::{self, ScreenState};
use crate::settings::{self, Settings};
use crate::terminal;

const COMPOSER_ID: &str = "fb_composer";
const PALETTE_ID: &str = "fb_palette_filter";
const SCROLLBACK_ROWS: usize = 2000;
const POLL_INTERVAL: Duration = Duration::from_millis(120);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Focus {
    Prompt,
    Terminal,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ViewMode {
    Chat,
    Terminal,
}

fn nz(v: u16) -> NonZeroU16 {
    NonZeroU16::new(v.max(1)).unwrap()
}

/// Encode pasted text for the PTY: bracketed paste when the app asked for it.
fn paste_bytes(text: &str, bracketed: bool) -> Vec<u8> {
    if bracketed {
        let mut out = Vec::with_capacity(text.len() + 12);
        out.extend_from_slice(b"\x1b[200~");
        out.extend_from_slice(text.as_bytes());
        out.extend_from_slice(b"\x1b[201~");
        out
    } else {
        text.replace("\r\n", "\r").replace('\n', "\r").into_bytes()
    }
}

fn open_url(url: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

fn save_paste_image(img: &egui::ColorImage) -> Option<PathBuf> {
    let dir = std::env::temp_dir().join("rustbuff");
    fs::create_dir_all(&dir).ok()?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis();
    let path = dir.join(format!("paste-{stamp}.png"));
    let [w, h] = img.resolution();
    if w == 0 || h == 0 {
        return None;
    }
    let file = fs::File::create(&path).ok()?;
    let mut encoder = png::Encoder::new(BufWriter::new(file), w as u32, h as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(img.as_raw()).ok()?;
    Some(path)
}

type TranscriptResult = Result<(Vec<Message>, Vec<ChatItem>), String>;

/// Parses transcripts on a worker thread so large chats never block the UI.
struct TranscriptLoader {
    requests: Sender<PathBuf>,
    results: Receiver<(PathBuf, TranscriptResult)>,
    pending: bool,
}

impl TranscriptLoader {
    fn new() -> Self {
        let (requests, request_rx) = unbounded::<PathBuf>();
        let (result_tx, results) = unbounded::<(PathBuf, TranscriptResult)>();
        std::thread::spawn(move || {
            while let Ok(path) = request_rx.recv() {
                let result = manicode::parse_messages(&path).map(|messages| {
                    let view = manicode::build_chat_view(&messages);
                    (messages, view)
                });
                if result_tx.send((path, result)).is_err() {
                    break;
                }
            }
        });
        Self {
            requests,
            results,
            pending: false,
        }
    }
}

/// Rough height of a chat item before it has been drawn once.
fn estimate_chat_item_height(item: &ChatItem, width: f32) -> f32 {
    let chars_per_line = (width / 7.5).max(20.0);
    let text_h = |s: &str| {
        let lines = (s.chars().count() as f32 / chars_per_line).ceil().max(1.0);
        lines * 18.0 + 6.0
    };
    match item {
        ChatItem::User(s) => text_h(s) + 34.0,
        ChatItem::Ai { blocks, .. } => {
            34.0 + blocks
                .iter()
                .map(|b| match b {
                    ChatBlock::Text(s) => text_h(s),
                    ChatBlock::Reasoning(_) => 24.0,
                    ChatBlock::Tool { .. } => 24.0,
                    ChatBlock::ModeDivider(_) => 28.0,
                })
                .sum::<f32>()
        }
    }
}

fn draw_chat_item(ui: &mut Ui, item_idx: usize, item: &ChatItem) {
    match item {
        ChatItem::User(content) => {
            ui.add_space(8.0);
            ui.label(
                RichText::new("You")
                    .strong()
                    .color(Color32::from_rgb(130, 180, 255)),
            );
            ui.label(content.as_str());
        }
        ChatItem::Ai { complete, blocks } => {
            ui.add_space(8.0);
            let title = if *complete {
                "Freebuff"
            } else {
                "Freebuff (working…)"
            };
            ui.label(
                RichText::new(title)
                    .strong()
                    .color(Color32::from_rgb(120, 220, 160)),
            );
            for (block_idx, block) in blocks.iter().enumerate() {
                match block {
                    ChatBlock::Text(text) => {
                        ui.label(text.as_str());
                    }
                    ChatBlock::Reasoning(text) => {
                        egui::CollapsingHeader::new("Reasoning")
                            .id_salt(("fb_reason", item_idx, block_idx))
                            .default_open(false)
                            .show(ui, |ui| {
                                ui.weak(text.as_str());
                            });
                    }
                    ChatBlock::Tool { head, input, output } => {
                        egui::CollapsingHeader::new(head.as_str())
                            .id_salt(("fb_tool", item_idx, block_idx))
                            .default_open(false)
                            .show(ui, |ui| {
                                if !input.is_empty() {
                                    ui.add(egui::Label::new(
                                        RichText::new(input.as_str()).monospace().size(12.0),
                                    ));
                                }
                                if let Some(out) = output {
                                    ui.separator();
                                    ui.add(egui::Label::new(
                                        RichText::new(out.as_str()).monospace().size(12.0),
                                    ));
                                }
                            });
                    }
                    ChatBlock::ModeDivider(mode) => {
                        ui.separator();
                        ui.weak(format!("mode: {mode}"));
                    }
                }
            }
        }
    }
}

pub struct BuffApp {
    settings: Settings,
    settings_dirty: bool,
    last_save: Instant,

    cwd: PathBuf,
    cwd_input: String,
    session: Option<Session>,
    session_launch: Option<Launch>,
    parser: vt100::Parser,
    cols: u16,
    rows: u16,
    running: bool,
    status: String,
    focus: Focus,
    initial_focus: bool,
    composer: String,
    history_pos: Option<usize>,
    pending_enter_at: Option<Instant>,

    palette_open: bool,
    palette_query: String,
    palette_selected: usize,
    file_results: Vec<String>,
    files: Option<FileIndex>,

    // View + backend state
    view: ViewMode,
    screen_state: ScreenState,
    last_poll: Instant,
    auto_started: bool,
    auto_login_tried: bool,
    logging_in: bool,
    installing_freebuff: bool,
    awaiting_busy: Option<Instant>,
    queued: VecDeque<String>,
    screen_changed_at: Instant,
    last_auto_key: Option<Instant>,
    auto_enter_attempts: u32,

    // Chat transcript + notifications
    chats_before: BTreeSet<String>,
    active_chat: Option<PathBuf>,
    transcript_stamp: Option<(u64, Option<SystemTime>)>,
    messages: Vec<Message>,
    chat_items: Vec<ChatItem>,
    chat_heights: Vec<f32>,
    chat_layout_width: f32,
    transcript_error: Option<String>,
    log_path: Option<PathBuf>,
    log_tail: LogTail,
    loader: TranscriptLoader,

    // History window
    history_open: bool,
    chat_list: Vec<ChatInfo>,
    chat_list_loaded_at: Option<Instant>,

    // Terminal selection
    sel_anchor: Option<(u16, u16)>,
    selection: Option<((u16, u16), (u16, u16))>,

    // First-run setup + diagnostics
    setup_open: bool,
    setup: pty_session::SetupStatus,
    setup_verify: pty_session::SetupVerification,
    setup_checking: bool,
    setup_checked: bool,
    setup_check_rx: Option<Receiver<(pty_session::SetupStatus, pty_session::SetupVerification)>>,
    diagnostics_open: bool,
    event_log: Vec<String>,
    started_at: Instant,
}

impl BuffApp {
    pub fn new(cc: &eframe::CreationContext<'_>) -> Self {
        cc.egui_ctx.set_visuals(egui::Visuals::dark());
        let settings = settings::load();
        let cwd = settings
            .cwd
            .as_ref()
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
        let (cols, rows) = (120u16, 35u16);
        let parser = vt100::Parser::new(nz(rows), nz(cols), SCROLLBACK_ROWS);
        let setup = pty_session::setup_status();
        let mut app = Self {
            settings,
            settings_dirty: false,
            last_save: Instant::now(),
            cwd_input: cwd.display().to_string(),
            cwd,
            session: None,
            session_launch: None,
            parser,
            cols,
            rows,
            running: false,
            status: "Starting…".into(),
            focus: Focus::Prompt,
            initial_focus: true,
            composer: String::new(),
            history_pos: None,
            pending_enter_at: None,
            palette_open: false,
            palette_query: String::new(),
            palette_selected: 0,
            file_results: Vec::new(),
            files: None,
            view: ViewMode::Chat,
            screen_state: ScreenState::Unknown,
            last_poll: Instant::now() - POLL_INTERVAL,
            auto_started: false,
            auto_login_tried: false,
            logging_in: false,
            installing_freebuff: false,
            awaiting_busy: None,
            queued: VecDeque::new(),
            screen_changed_at: Instant::now(),
            last_auto_key: None,
            auto_enter_attempts: 0,
            chats_before: BTreeSet::new(),
            active_chat: None,
            transcript_stamp: None,
            messages: Vec::new(),
            chat_items: Vec::new(),
            chat_heights: Vec::new(),
            chat_layout_width: 0.0,
            transcript_error: None,
            log_path: None,
            log_tail: LogTail::default(),
            loader: TranscriptLoader::new(),
            history_open: false,
            chat_list: Vec::new(),
            chat_list_loaded_at: None,
            sel_anchor: None,
            selection: None,
            setup_open: false,
            setup,
            setup_verify: Default::default(),
            setup_checking: false,
            setup_checked: false,
            setup_check_rx: None,
            diagnostics_open: false,
            event_log: Vec::new(),
            started_at: Instant::now(),
        };
        app.log_event(format!(
            "Rustbuff CLI v{} started ({} {})",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
        app.log_event(format!(
            "freebuff={:?}; node={:?}; npm={:?}",
            app.setup.freebuff, app.setup.node, app.setup.npm
        ));
        app
    }

    fn log_event(&mut self, message: impl Into<String>) {
        let stamp = format!("{:>6.1}s", self.started_at.elapsed().as_secs_f32());
        self.event_log.push(format!("{stamp} {}", message.into()));
        if self.event_log.len() > 200 {
            self.event_log.remove(0);
        }
    }

    fn refresh_setup(&mut self) {
        self.setup = pty_session::setup_status();
    }

    fn start_setup_check(&mut self, ctx: &Context) {
        let (tx, rx) = unbounded();
        self.setup_check_rx = Some(rx);
        self.setup_checking = true;
        self.setup_checked = false;
        self.setup_verify = Default::default();
        let repaint_ctx = ctx.clone();
        std::thread::spawn(move || {
            let status = pty_session::setup_status();
            let verify = pty_session::verify_setup(&status);
            let _ = tx.send((status, verify));
            repaint_ctx.request_repaint();
        });
    }

    fn poll_setup_check(&mut self) {
        let result = self.setup_check_rx.as_ref().map(|rx| rx.try_recv());
        let Some(result) = result else {
            return;
        };
        match result {
            Ok((status, verify)) => {
                let ready = verify.ready();
                self.setup = status;
                self.setup_verify = verify;
                self.setup_check_rx = None;
                self.setup_checking = false;
                self.setup_checked = true;
                self.log_event(format!(
                    "Setup checked: ready={ready} node={:?} npm={:?} freebuff={:?}",
                    self.setup_verify.node, self.setup_verify.npm, self.setup_verify.freebuff
                ));
                if !self.running {
                    self.status = if ready {
                        "Setup ready. Press Start Freebuff.".into()
                    } else {
                        "Setup needs attention. See the Setup helper window.".into()
                    };
                }
            }
            Err(crossbeam_channel::TryRecvError::Disconnected) => {
                self.setup_check_rx = None;
                self.setup_checking = false;
                self.setup_checked = true;
                self.log_event("Setup check stopped without a result");
                if !self.running {
                    self.status = "Setup check failed. Press Retry in the Setup helper.".into();
                }
            }
            Err(crossbeam_channel::TryRecvError::Empty) => {}
        }
    }

    fn open_setup(&mut self, ctx: &Context) {
        self.refresh_setup();
        self.setup_open = true;
        self.start_setup_check(ctx);
    }

    fn setup_report(&self) -> String {
        let show = |p: &Option<PathBuf>| {
            p.as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| "not found".to_string())
        };
        let mut out = String::new();
        out.push_str(&format!(
            "Rustbuff CLI {}\nOS: {} {}\n",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
        out.push_str(&format!("freebuff: {}\n", show(&self.setup.freebuff)));
        out.push_str(&format!("node: {}\n", show(&self.setup.node)));
        out.push_str(&format!("npm: {}\n", show(&self.setup.npm)));
        out.push_str(&format!("Working folder: {}\n", self.cwd.display()));
        out.push_str(&format!("Config folder: {}\n", settings::config_dir().display()));
        out.push_str(&format!(
            "Session: {}; last status: {}\n",
            if self.running { "running" } else { "stopped" },
            self.status
        ));
        out.push_str(&format!("PATH for child processes:\n{}\n", self.setup.path));
        out.push_str("Recent events:\n");
        if self.event_log.is_empty() {
            out.push_str("  (none)\n");
        } else {
            for line in &self.event_log {
                out.push_str("  ");
                out.push_str(line);
                out.push('\n');
            }
        }
        out
    }

    fn save_now(&mut self) {
        self.settings.cwd = Some(self.cwd.display().to_string());
        settings::save(&self.settings);
        self.settings_dirty = false;
        self.last_save = Instant::now();
    }

    fn maybe_save(&mut self) {
        if self.settings_dirty && self.last_save.elapsed() >= Duration::from_millis(500) {
            self.save_now();
        }
    }

    fn track_window_size(&mut self, ctx: &Context) {
        if let Some(rect) = ctx.input(|i| i.viewport().inner_rect) {
            let size = [rect.width(), rect.height()];
            if size[0] > 200.0 && size[1] > 200.0 {
                let changed = match self.settings.window {
                    Some(w) => (w[0] - size[0]).abs() > 1.0 || (w[1] - size[1]).abs() > 1.0,
                    None => true,
                };
                if changed {
                    self.settings.window = Some(size);
                    self.settings_dirty = true;
                }
            }
        }
    }

    fn start_session(&mut self, ctx: &Context, launch: Launch) {
        self.stop_inner();
        self.log_event(format!("Launch requested: {launch:?}"));
        let spec = match pty_session::build_spec_for(&self.cwd, &launch) {
            Ok(s) => s,
            Err(e) => {
                self.running = false;
                self.log_event(format!("Launch error: {e}"));
                self.refresh_setup();
                if !self.setup.ready() {
                    self.setup_open = true;
                    self.start_setup_check(ctx);
                }
                self.status = e;
                return;
            }
        };
        self.log_event(format!(
            "Resolved command: {} ({})",
            spec.program.to_string_lossy(),
            spec.label
        ));
        let chats = manicode::chats_dir(&self.cwd);
        self.chats_before = manicode::snapshot(&chats);
        self.active_chat = match &launch {
            Launch::Resume(id) => {
                self.view = ViewMode::Chat;
                Some(chats.join(id))
            }
            _ => None,
        };
        self.messages.clear();
        self.chat_items.clear();
        self.chat_heights.clear();
        self.transcript_stamp = None;
        self.transcript_error = None;
        self.log_path = None;
        self.log_tail.reset();
        // Show a resumed chat's saved text right away while the CLI starts in the background.
        if let Some(dir) = self.active_chat.clone() {
            self.request_transcript(&dir);
        }
        self.selection = None;
        self.sel_anchor = None;
        self.awaiting_busy = None;
        self.auto_enter_attempts = 0;
        self.last_auto_key = None;
        self.screen_state = ScreenState::Unknown;
        self.screen_changed_at = Instant::now();

        let repaint_ctx = ctx.clone();
        let repaint: Arc<dyn Fn() + Send + Sync> = Arc::new(move || repaint_ctx.request_repaint());

        match Session::spawn(&spec, self.cols, self.rows, repaint) {
            Ok(session) => {
                self.session = Some(session);
                self.running = true;
                self.session_launch = Some(launch.clone());
                self.logging_in = matches!(launch, Launch::Login);
                self.installing_freebuff = matches!(launch, Launch::InstallFreebuff);
                self.parser = vt100::Parser::new(nz(self.rows), nz(self.cols), SCROLLBACK_ROWS);
                self.auto_started = true;
                self.log_event(format!("Session started: {}", spec.label));
                if self.logging_in {
                    self.status =
                        "Sign in: follow the prompts in the terminal. Freebuff restarts after login."
                            .into();
                    self.view = ViewMode::Terminal;
                } else if self.installing_freebuff {
                    self.status = "Installing freebuff with npm…".into();
                    self.view = ViewMode::Terminal;
                } else {
                    self.status = format!("Starting: {}", spec.label);
                }
            }
            Err(e) => {
                self.running = false;
                self.logging_in = false;
                self.installing_freebuff = false;
                self.log_event(format!("Spawn failed: {e}"));
                self.refresh_setup();
                if !self.setup.ready() {
                    self.setup_open = true;
                    self.start_setup_check(ctx);
                }
                self.status = e;
            }
        }
    }

    fn stop_inner(&mut self) {
        if self.running {
            self.log_event("Session stopped");
        }
        drop(self.session.take());
        self.running = false;
        self.logging_in = false;
        self.installing_freebuff = false;
        self.pending_enter_at = None;
        self.awaiting_busy = None;
        self.session_launch = None;
    }

    fn stop_session(&mut self) {
        self.stop_inner();
        self.queued.clear();
        self.status = "Stopped.".into();
    }

    fn drain_events(&mut self, ctx: &Context) {
        let events: Vec<SessionEvent> = match self.session.as_ref() {
            Some(s) => s.events.try_iter().collect(),
            None => return,
        };
        for ev in events {
            match ev {
                SessionEvent::Output(bytes) => self.parser.process(&bytes),
                SessionEvent::Exited(msg) => {
                    self.log_event(format!("Session exited: {msg}"));
                    if self.installing_freebuff {
                        self.installing_freebuff = false;
                        self.running = false;
                        self.refresh_setup();
                        self.setup_open = true;
                        self.log_event("freebuff install finished; verifying setup");
                        self.start_setup_check(ctx);
                        self.status = "Checking installed tools…".into();
                        return;
                    }
                    if self.logging_in {
                        self.logging_in = false;
                        self.status = "Login finished. Starting Freebuff…".into();
                        self.start_session(ctx, Launch::Tui);
                        return;
                    }
                    self.running = false;
                    self.refresh_setup();
                    self.status = format!("Freebuff exited ({msg})");
                }
            }
        }
    }

    fn maybe_auto_key(&mut self, bytes: &[u8], max_attempts: u32) {
        if self.auto_enter_attempts >= max_attempts {
            return;
        }
        let due = self.screen_changed_at.elapsed() >= Duration::from_millis(300)
            && self
                .last_auto_key
                .map(|t| t.elapsed() >= Duration::from_millis(1200))
                .unwrap_or(true);
        if due {
            if let Some(s) = self.session.as_mut() {
                s.write(bytes);
            }
            self.last_auto_key = Some(Instant::now());
            self.auto_enter_attempts += 1;
        }
    }

    fn poll_backend(&mut self, ctx: &Context) {
        if self.running
            && !self.logging_in
            && !self.installing_freebuff
            && self.parser.screen().scrollback() == 0
        {
            let rows: Vec<String> = self
                .parser
                .screen()
                .rows(0, self.cols)
                .map(|l| l.trim_end().to_string())
                .collect();
            let state = screen_state::classify(&rows);
            if state != self.screen_state {
                self.screen_state = state.clone();
                self.screen_changed_at = Instant::now();
                self.last_auto_key = None;
                self.auto_enter_attempts = 0;
            }
            if !matches!(state, ScreenState::Idle) {
                self.awaiting_busy = None;
            }
            match &state {
                ScreenState::Idle => {
                    let waiting = self
                        .awaiting_busy
                        .map(|t| t.elapsed() < Duration::from_millis(1500))
                        .unwrap_or(false);
                    if !waiting {
                        self.awaiting_busy = None;
                        if let Some(prompt) = self.queued.pop_front() {
                            self.send_now(&prompt);
                            self.status = if self.queued.is_empty() {
                                "Sending queued prompt…".into()
                            } else {
                                format!("Sending queued prompt ({} more waiting)…", self.queued.len())
                            };
                        } else {
                            self.status = "Ready.".into();
                        }
                    }
                }
                ScreenState::Busy => {
                    self.status = "Freebuff is working…".into();
                }
                ScreenState::ModelSplash => {
                    self.status = "Starting session…".into();
                    self.maybe_auto_key(b"\r", 6);
                }
                ScreenState::SessionEnded => {
                    self.status = "Previous session ended. Starting fresh…".into();
                    self.maybe_auto_key(b"\x1b", 4);
                }
                ScreenState::ModelList => {
                    self.status = "Model picker open — choose a model in the Terminal view.".into();
                }
                ScreenState::Login => {
                    self.status = "Not signed in. Starting freebuff login…".into();
                    if !self.auto_login_tried {
                        self.auto_login_tried = true;
                        self.start_session(ctx, Launch::Login);
                        return;
                    }
                }
                ScreenState::FreebucksGate => {
                    self.status =
                        "Not enough Freebucks for this session. See the Terminal view.".into();
                }
                ScreenState::HoursGate => {
                    self.status = "Not enough hours for this model. See the Terminal view.".into();
                }
                ScreenState::TakeOver => {
                    self.status =
                        "A session is active elsewhere. Close it or take over in the Terminal view."
                            .into();
                }
                ScreenState::AlreadyRunning => {
                    self.status = "Freebuff is already running in another window.".into();
                }
                ScreenState::KickedOut => {
                    self.status = "Another freebuff instance took over this account.".into();
                }
                ScreenState::Booting | ScreenState::Unknown => {}
            }
        }
        self.poll_chat();
    }

    fn poll_chat(&mut self) {
        if self.running
            && !self.logging_in
            && !self.installing_freebuff
            && !matches!(
                self.session_launch,
                Some(Launch::Resume(_)) | Some(Launch::Login)
            )
            && self.active_chat.is_none()
        {
            let chats = manicode::chats_dir(&self.cwd);
            if let Some(dir) = manicode::newest_new_chat(&chats, &self.chats_before) {
                self.active_chat = Some(dir);
            }
        }
        let Some(dir) = self.active_chat.clone() else {
            return;
        };

        self.request_transcript(&dir);

        let log_path = dir.join("log.jsonl");
        if self.log_path.as_ref() != Some(&log_path) {
            self.log_path = Some(log_path.clone());
            self.log_tail.skip_to_end(&log_path);
        }
        let events = self.log_tail.read_new(&log_path);
        for ev in events {
            match ev {
                LogEvent::Finished => {
                    let snippet = manicode::last_reply_text(&self.messages);
                    let body = if snippet.is_empty() {
                        "Turn finished.".to_string()
                    } else {
                        snippet
                    };
                    notify::send("Freebuff finished", &body);
                }
                LogEvent::Failed { message } => {
                    notify::send("Freebuff error", &manicode::truncate_chars(&message, 160));
                }
            }
        }
    }

    fn request_transcript(&mut self, dir: &Path) {
        let transcript = dir.join("chat-messages.json");
        if let Ok(meta) = fs::metadata(&transcript) {
            let stamp = (meta.len(), meta.modified().ok());
            if self.transcript_stamp != Some(stamp) && !self.loader.pending {
                self.transcript_stamp = Some(stamp);
                if self.loader.requests.send(transcript).is_ok() {
                    self.loader.pending = true;
                }
            }
        }
    }

    /// Apply a finished background parse if it belongs to the chat we are showing.
    fn poll_transcript(&mut self) {
        while let Ok((path, result)) = self.loader.results.try_recv() {
            self.loader.pending = false;
            let current = self
                .active_chat
                .as_ref()
                .map(|dir| dir.join("chat-messages.json") == path)
                .unwrap_or(false);
            if !current {
                continue;
            }
            match result {
                Ok((messages, view)) => {
                    let old_len = self.chat_items.len();
                    let new_len = view.len();
                    if new_len == old_len && new_len > 0 {
                        self.chat_heights.truncate(new_len - 1);
                    } else {
                        self.chat_heights.truncate(new_len);
                    }
                    self.messages = messages;
                    self.chat_items = view;
                    self.transcript_error = None;
                }
                Err(e) => self.transcript_error = Some(e),
            }
        }
    }

    fn send_now(&mut self, text: &str) {
        let bytes = paste_bytes(text, self.parser.screen().bracketed_paste());
        if let Some(s) = self.session.as_mut() {
            s.write(&bytes);
        }
        self.pending_enter_at = Some(Instant::now() + Duration::from_millis(80));
        self.awaiting_busy = Some(Instant::now());
        self.last_auto_key = Some(Instant::now());
    }

    fn tick_pending_enter(&mut self) {
        if let Some(at) = self.pending_enter_at {
            if Instant::now() >= at {
                self.pending_enter_at = None;
                if self.running {
                    if let Some(s) = self.session.as_mut() {
                        s.write(b"\r");
                    }
                }
            }
        }
    }

    fn handle_shortcuts(&mut self, ctx: &Context) {
        let toggle = ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::F6));
        if toggle {
            self.toggle_focus(ctx);
        }
        if self.focus == Focus::Prompt && !self.palette_open {
            let open = ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::P));
            if open {
                self.open_palette(ctx);
            }
        }
        let ctrl_shift = Modifiers::COMMAND.plus(Modifiers::SHIFT);
        let copy = ctx.input_mut(|i| i.consume_key(ctrl_shift, Key::C));
        let paste = ctx.input_mut(|i| i.consume_key(ctrl_shift, Key::V));
        if copy {
            self.copy_terminal(ctx);
        }
        if paste && self.focus == Focus::Terminal && self.running {
            if let Ok(mut cb) = arboard::Clipboard::new() {
                if let Ok(text) = cb.get_text() {
                    if !text.is_empty() {
                        let bytes = paste_bytes(&text, self.parser.screen().bracketed_paste());
                        if let Some(s) = self.session.as_mut() {
                            s.write(&bytes);
                        }
                    }
                }
            }
        }
    }

    /// Copy the terminal selection, or the whole visible screen when nothing is selected.
    fn copy_terminal(&mut self, ctx: &Context) {
        let text = self
            .selection
            .map(|sel| terminal::selection_text(self.parser.screen(), self.rows, self.cols, sel))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| terminal::screen_text(self.parser.screen(), self.cols));
        ctx.copy_text(text);
        self.status = "Copied terminal text.".into();
    }

    fn toggle_focus(&mut self, ctx: &Context) {
        match self.focus {
            Focus::Prompt => {
                self.focus = Focus::Terminal;
                if let Some(id) = ctx.memory(|m| m.focused()) {
                    ctx.memory_mut(|m| m.surrender_focus(id));
                }
            }
            Focus::Terminal => {
                self.focus = Focus::Prompt;
                ctx.memory_mut(|m| m.request_focus(egui::Id::unique(COMPOSER_ID)));
            }
        }
    }

    fn focus_prompt(&mut self, ctx: &Context) {
        self.focus = Focus::Prompt;
        ctx.memory_mut(|m| m.request_focus(egui::Id::unique(COMPOSER_ID)));
    }

    fn open_palette(&mut self, ctx: &Context) {
        self.focus = Focus::Prompt;
        self.palette_open = true;
        self.palette_query.clear();
        self.palette_selected = 0;
        if self.files.is_none() {
            self.files = Some(FileIndex::build(&self.cwd));
        }
        self.refresh_palette();
        ctx.memory_mut(|m| m.request_focus(egui::Id::unique(PALETTE_ID)));
    }

    fn close_palette(&mut self, ctx: &Context) {
        self.palette_open = false;
        self.palette_query.clear();
        self.focus_prompt(ctx);
    }

    fn refresh_palette(&mut self) {
        self.file_results = match &self.files {
            Some(fi) => fi.search(&self.palette_query, &self.settings.recent_files, 40),
            None => Vec::new(),
        };
        if self.palette_selected >= self.file_results.len() {
            self.palette_selected = 0;
        }
    }

    fn rebuild_index(&mut self) {
        self.files = Some(FileIndex::build(&self.cwd));
        self.chat_list_loaded_at = None;
        self.refresh_palette();
    }

    fn insert_path(&mut self, rel: &str) {
        if !self.composer.is_empty() && !self.composer.ends_with(|c| c == ' ' || c == '\n') {
            self.composer.push(' ');
        }
        self.composer.push_str(rel);
        self.composer.push(' ');
        self.settings.recent_files.retain(|r| r != rel);
        self.settings.recent_files.insert(0, rel.to_string());
        self.settings.recent_files.truncate(20);
        self.settings_dirty = true;
    }

    fn send_prompt(&mut self, ctx: &Context) {
        let text = self.composer.trim_end_matches(['\r', '\n']).trim().to_string();
        if text.is_empty() {
            return;
        }
        self.composer.clear();
        self.history_pos = None;
        if self.settings.history.last().map(|h| h != &text).unwrap_or(true) {
            self.settings.history.push(text.clone());
            if self.settings.history.len() > 200 {
                self.settings.history.remove(0);
            }
        }
        self.settings_dirty = true;

        if self.logging_in {
            self.queued.push_back(text);
            self.status = "Queued. It sends after sign-in.".into();
            return;
        }
        if !(self.running && self.session.is_some()) {
            self.start_session(ctx, Launch::Tui);
            if self.running {
                self.queued.push_back(text);
                self.status = "Starting Freebuff; prompt queued.".into();
            }
            return;
        }
        let ready = self.screen_state == ScreenState::Idle
            && self
                .awaiting_busy
                .map(|t| t.elapsed() > Duration::from_millis(1500))
                .unwrap_or(true);
        if ready {
            self.send_now(&text);
            self.status = "Prompt sent.".into();
        } else {
            self.queued.push_back(text);
            self.status = format!("Queued ({}). It sends when Freebuff is ready.", self.queued.len());
        }
    }

    fn history_step(&mut self, step: i32) {
        if self.settings.history.is_empty() {
            return;
        }
        let len = self.settings.history.len();
        let next = match self.history_pos {
            None => {
                if step < 0 {
                    Some(len - 1)
                } else {
                    None
                }
            }
            Some(i) => {
                if step < 0 {
                    Some(i.saturating_sub(1))
                } else if i + 1 >= len {
                    None
                } else {
                    Some(i + 1)
                }
            }
        };
        self.history_pos = next;
        self.composer = match next {
            Some(i) => self.settings.history[i].clone(),
            None => String::new(),
        };
    }

    fn forward_terminal_input(&mut self, ctx: &Context) {
        if self.focus != Focus::Terminal || !self.running {
            return;
        }
        let app_cursor = self.parser.screen().application_cursor();
        let bracketed = self.parser.screen().bracketed_paste();
        let events = ctx.input(|i| i.events.clone());
        let mods = ctx.input(|i| i.modifiers);

        let mut out: Vec<u8> = Vec::new();
        for ev in events {
            match ev {
                egui::Event::Text(t) => {
                    if !(mods.ctrl || mods.alt || mods.command) {
                        out.extend_from_slice(t.as_bytes());
                    }
                }
                egui::Event::Paste(s) => {
                    out.extend_from_slice(&paste_bytes(&s, bracketed));
                }
                egui::Event::Key {
                    key,
                    pressed: true,
                    modifiers,
                    ..
                } => {
                    if let Some(bytes) = terminal::key_to_bytes(key, modifiers, app_cursor) {
                        out.extend_from_slice(&bytes);
                    }
                }
                _ => {}
            }
        }
        if !out.is_empty() {
            if let Some(s) = self.session.as_mut() {
                s.write(&out);
            }
        }
    }

    fn toolbar_ui(&mut self, ui: &mut Ui, ctx: &Context) {
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            ui.label("Folder:");
            let resp = ui.add(egui::TextEdit::singleline(&mut self.cwd_input).desired_width(300.0));
            if resp.changed() {
                let p = PathBuf::from(self.cwd_input.trim());
                if p.is_dir() && p != self.cwd {
                    self.cwd = p;
                    self.settings_dirty = true;
                    self.rebuild_index();
                }
            }
            if ui.button("Browse…").clicked() {
                if let Some(dir) = rfd::FileDialog::new().set_directory(&self.cwd).pick_folder() {
                    self.cwd = dir.clone();
                    self.cwd_input = dir.display().to_string();
                    self.settings_dirty = true;
                    self.rebuild_index();
                }
            }
            ui.separator();
            if self.running {
                if ui.button("Restart").clicked() {
                    self.start_session(ctx, Launch::Tui);
                }
                if ui.button("Stop").clicked() {
                    self.stop_session();
                }
            } else {
                if ui.button("Start Freebuff").clicked() {
                    self.start_session(ctx, Launch::Tui);
                }
                if ui
                    .button("Login")
                    .on_hover_text("Runs `freebuff login` in the terminal. Follow the prompts there.")
                    .clicked()
                {
                    self.start_session(ctx, Launch::Login);
                }
            }
            ui.separator();
            if ui
                .button("History")
                .on_hover_text("Saved chats for this folder. Click one to resume it.")
                .clicked()
            {
                self.history_open = true;
                self.chat_list_loaded_at = None;
            }
            if ui.button("New chat").clicked() {
                self.start_session(ctx, Launch::Tui);
            }
            ui.separator();
            if ui.selectable_label(self.view == ViewMode::Chat, "Chat").clicked() {
                self.view = ViewMode::Chat;
            }
            if ui
                .selectable_label(self.view == ViewMode::Terminal, "Terminal")
                .clicked()
            {
                self.view = ViewMode::Terminal;
            }
        });
        ui.add_space(2.0);
        ui.horizontal_wrapped(|ui| {
            let dot = if self.logging_in {
                Color32::from_rgb(255, 170, 60)
            } else if self.running {
                match self.screen_state {
                    ScreenState::Idle => Color32::from_rgb(80, 210, 120),
                    ScreenState::Busy => Color32::from_rgb(240, 200, 80),
                    _ => Color32::from_rgb(110, 170, 255),
                }
            } else {
                Color32::from_rgb(150, 150, 150)
            };
            ui.colored_label(dot, "●");
            ui.label(&self.status);
            if !self.queued.is_empty() {
                ui.weak(format!("({} queued)", self.queued.len()));
            }
            ui.separator();
            ui.label(format!("grid {}x{}", self.cols, self.rows));
            if ui.small_button("A-").clicked() {
                self.settings.font_size = (self.settings.font_size - 1.0).clamp(9.0, 28.0);
                self.settings_dirty = true;
            }
            ui.label(format!("{:.0}px", self.settings.font_size));
            if ui.small_button("A+").clicked() {
                self.settings.font_size = (self.settings.font_size + 1.0).clamp(9.0, 28.0);
                self.settings_dirty = true;
            }
            ui.separator();
            if ui.button("Files (Ctrl+P)").clicked() {
                self.open_palette(ctx);
            }
            if ui.button("Setup").clicked() {
                self.open_setup(ctx);
            }
            if ui.button("Diagnostics").clicked() {
                self.diagnostics_open = true;
            }
            if ui.button("Copy screen").clicked() {
                ctx.copy_text(terminal::screen_text(self.parser.screen(), self.cols));
            }
            if ui
                .button("Copy selection (Ctrl+Shift+C)")
                .on_hover_text("Terminal: drag to select. Ctrl+Shift+C copies, Ctrl+Shift+V pastes.")
                .clicked()
            {
                self.copy_terminal(ctx);
            }
            ui.separator();
            let focus_label = match self.focus {
                Focus::Prompt => "Focus: prompt (F6 -> terminal)",
                Focus::Terminal => "Focus: terminal (F6 -> prompt)",
            };
            if ui.button(focus_label).clicked() {
                self.toggle_focus(ctx);
            }
            let auto = ui.checkbox(&mut self.settings.auto_start, "Auto-start");
            if auto.changed() {
                self.settings_dirty = true;
            }
        });
        ui.add_space(4.0);
    }

    fn setup_window(&mut self, ctx: &Context) {
        if !self.setup_open {
            return;
        }
        let mut open = self.setup_open;
        let status = self.setup.clone();
        let verify = self.setup_verify.clone();
        let installing = self.installing_freebuff;
        let checking = self.setup_checking;
        let checked = self.setup_checked;
        let mut recheck = false;
        let mut install = false;
        let mut copy_cmd = false;
        let mut open_node = false;
        let mut open_diag = false;
        egui::Window::new("Setup helper")
            .open(&mut open)
            .default_width(640.0)
            .show(ctx, |ui| {
                ui.heading("First-run setup");
                ui.label("Rustbuff CLI needs Node.js 18 or newer and the official freebuff CLI.");
                ui.add_space(6.0);
                let path_line = |ui: &mut Ui,
                                 name: &str,
                                 found: &Option<PathBuf>,
                                 check: Option<&pty_session::ToolCheck>| {
                    ui.horizontal(|ui| {
                        ui.strong(format!("{name}:"));
                        match found {
                            Some(p) => ui.colored_label(
                                Color32::from_rgb(120, 220, 160),
                                format!("found — {}", p.display()),
                            ),
                            None => ui.colored_label(Color32::from_rgb(240, 150, 90), "not found"),
                        };
                    });
                    if let Some(check) = check {
                        if let Some(err) = &check.error {
                            ui.horizontal(|ui| {
                                ui.add_space(14.0);
                                ui.colored_label(Color32::from_rgb(230, 120, 120), err.as_str());
                            });
                        } else if let Some(version) = &check.version {
                            if !version.is_empty() {
                                ui.horizontal(|ui| {
                                    ui.add_space(14.0);
                                    ui.colored_label(
                                        Color32::from_rgb(120, 220, 160),
                                        format!("version {version}"),
                                    );
                                });
                            }
                        }
                    }
                };
                path_line(ui, "Node.js", &status.node, verify.node.as_ref());
                path_line(ui, "npm", &status.npm, verify.npm.as_ref());
                path_line(ui, "freebuff", &status.freebuff, verify.freebuff.as_ref());
                ui.add_space(6.0);

                let all_ready = verify.ready();
                let node_ok = verify.node.as_ref().is_some_and(pty_session::ToolCheck::ok);
                let npm_ok = verify.npm.as_ref().is_some_and(pty_session::ToolCheck::ok);
                let freebuff_ok = verify.freebuff.as_ref().is_some_and(pty_session::ToolCheck::ok);

                if installing {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label("Installing freebuff in the Terminal view…");
                    });
                } else if checking || !checked {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label("Checking installed tools and versions…");
                    });
                } else if all_ready {
                    ui.colored_label(
                        Color32::from_rgb(120, 220, 160),
                        "Everything is verified. Close this window and press Start Freebuff.",
                    );
                } else if !node_ok || !npm_ok {
                    if status.node.is_none() {
                        ui.label("Step 1: Install Node.js 18 or newer. It includes npm.");
                    } else {
                        ui.label("Step 1: Update or reinstall Node.js 18 or newer. It includes npm.");
                    }
                    if ui.button("Open Node.js download page").clicked() {
                        open_node = true;
                    }
                    ui.weak("After the installer finishes, press Retry to check again.");
                } else {
                    ui.label("Step 2: Install the official freebuff CLI:");
                    ui.add(egui::Label::new(
                        RichText::new("npm install -g freebuff").monospace(),
                    ));
                    if status.freebuff.is_some() && !freebuff_ok {
                        ui.weak("freebuff was found but its version check failed. Try reinstalling it.");
                    }
                }

                ui.horizontal(|ui| {
                    let can_verify = !installing && !checking;
                    let verify_label = if checked && !all_ready {
                        "Retry"
                    } else {
                        "Verify tools"
                    };
                    if ui
                        .add_enabled(can_verify, egui::Button::new(verify_label))
                        .clicked()
                    {
                        recheck = true;
                    }
                    if node_ok && npm_ok && !all_ready && !installing && !checking {
                        if ui.button("Copy command").clicked() {
                            copy_cmd = true;
                        }
                        let install_label = if status.freebuff.is_some() {
                            "Reinstall freebuff"
                        } else {
                            "Install freebuff"
                        };
                        if ui.button(install_label).clicked() {
                            install = true;
                        }
                    }
                    if ui.button("Diagnostics").clicked() {
                        open_diag = true;
                    }
                });
                if !all_ready && checked && !checking && !installing {
                    ui.separator();
                    ui.weak(
                        "If a tool is still missing after installing it, check that the installer finished, then press Retry. If Retry still cannot find a new install, restart Rustbuff.",
                    );
                    ui.weak(
                        "If automatic freebuff install does not work, run npm install -g freebuff in a terminal. On macOS and Linux, Rustbuff also searches npm, Homebrew, Volta, nvm, and /usr/local/bin folders.",
                    );
                }
            });
        self.setup_open = open;
        if recheck {
            self.log_event("Setup verification requested");
            self.start_setup_check(ctx);
            if !self.running {
                self.status = "Checking installed tools…".into();
            }
        }
        if copy_cmd {
            ctx.copy_text("npm install -g freebuff".to_string());
            self.status = "Copied setup command.".into();
        }
        if open_node {
            open_url("https://nodejs.org/en/download");
        }
        if open_diag {
            self.diagnostics_open = true;
        }
        if install {
            self.refresh_setup();
            if self.setup.npm.is_none() {
                self.status = "npm not found. Install Node.js first.".into();
            } else {
                self.start_session(ctx, Launch::InstallFreebuff);
            }
        }
    }

    fn diagnostics_window(&mut self, ctx: &Context) {
        if !self.diagnostics_open {
            return;
        }
        let mut open = self.diagnostics_open;
        let status = self.setup.clone();
        let report = self.setup_report();
        let mut copy = false;
        let mut recheck = false;
        let mut open_setup = false;
        egui::Window::new("Diagnostics")
            .open(&mut open)
            .default_width(700.0)
            .show(ctx, |ui| {
                ui.heading("Paths Rustbuff found");
                for (name, path) in [
                    ("freebuff", &status.freebuff),
                    ("node", &status.node),
                    ("npm", &status.npm),
                ] {
                    ui.horizontal(|ui| {
                        ui.strong(format!("{name}:"));
                        match path {
                            Some(p) => ui.monospace(p.display().to_string()),
                            None => ui.colored_label(Color32::from_rgb(240, 150, 90), "not found"),
                        };
                    });
                }
                ui.horizontal(|ui| {
                    if ui.button("Recheck paths").clicked() {
                        recheck = true;
                    }
                    if ui.button("Copy report").clicked() {
                        copy = true;
                    }
                    if ui.button("Open setup").clicked() {
                        open_setup = true;
                    }
                });
                ui.separator();
                ui.weak("Report to copy into a bug report:");
                egui::ScrollArea::vertical()
                    .max_height(360.0)
                    .show(ui, |ui| {
                        ui.monospace(&report);
                    });
            });
        self.diagnostics_open = open;
        if recheck {
            self.refresh_setup();
            self.log_event("Diagnostics paths rechecked");
        }
        if open_setup {
            self.open_setup(ctx);
        }
        if copy {
            let text = self.setup_report();
            ctx.copy_text(text);
            self.status = "Copied diagnostics report.".into();
        }
    }

    fn history_window(&mut self, ctx: &Context) {
        if !self.history_open {
            return;
        }
        if self
            .chat_list_loaded_at
            .map(|t| t.elapsed() > Duration::from_secs(2))
            .unwrap_or(true)
        {
            self.chat_list = manicode::list_chats(&self.cwd);
            self.chat_list_loaded_at = Some(Instant::now());
        }
        let cwd_text = self.cwd.display().to_string();
        let chats = self.chat_list.clone();
        let active = self.active_chat.clone();
        let mut open = self.history_open;
        let mut action: Option<Launch> = None;
        egui::Window::new("Chat history")
            .open(&mut open)
            .default_width(600.0)
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(format!("Folder: {cwd_text}"));
                    if ui.button("New chat").clicked() {
                        action = Some(Launch::Tui);
                    }
                });
                ui.separator();
                if chats.is_empty() {
                    ui.weak("No saved chats for this folder yet. Send a prompt first.");
                } else {
                    egui::ScrollArea::vertical().max_height(420.0).show(ui, |ui| {
                        for chat in &chats {
                            let is_active = active.as_ref().map(|p| p.ends_with(&chat.id)).unwrap_or(false);
                            let title = if chat.title.is_empty() {
                                "(no text)"
                            } else {
                                chat.title.as_str()
                            };
                            let label = format!(
                                "{}  ·  {}  ·  {} msg",
                                manicode::pretty_time(&chat.id),
                                title,
                                chat.message_count
                            );
                            if ui
                                .selectable_label(is_active, label)
                                .on_hover_text(&chat.id)
                                .clicked()
                            {
                                action = Some(Launch::Resume(chat.id.clone()));
                            }
                        }
                    });
                }
                ui.separator();
                ui.weak("Click a chat to resume it with `--continue <id>`.");
            });
        self.history_open = open;
        if let Some(launch) = action {
            self.history_open = false;
            self.start_session(ctx, launch);
        }
    }

    fn palette_ui(&mut self, ui: &mut Ui, ctx: &Context) {
        let pal_id = egui::Id::unique(PALETTE_ID);
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            ui.label("Insert file:");
            let resp = ui.add(
                egui::TextEdit::singleline(&mut self.palette_query)
                    .id(pal_id)
                    .desired_width(420.0)
                    .hint_text("Type to fuzzy-filter files in the folder… (empty lists recent)"),
            );
            if resp.changed() {
                self.palette_selected = 0;
                self.refresh_palette();
            }
            let count = self.files.as_ref().map(|f| f.len()).unwrap_or(0);
            let ready = self.files.as_ref().map(|f| f.is_ready()).unwrap_or(false);
            if ready {
                ui.weak(format!("{count} file(s) indexed"));
            } else {
                ui.weak(format!("indexing… {count} so far"));
                ctx.request_repaint_after(std::time::Duration::from_millis(250));
            }
        });

        let (mut up, mut down, mut enter, mut esc) = (false, false, false, false);
        ctx.input_mut(|i| {
            if i.consume_key(Modifiers::NONE, Key::Escape) {
                esc = true;
            }
            if i.consume_key(Modifiers::NONE, Key::Enter) {
                enter = true;
            }
            if i.consume_key(Modifiers::NONE, Key::ArrowDown) {
                down = true;
            }
            if i.consume_key(Modifiers::NONE, Key::ArrowUp) {
                up = true;
            }
        });
        if up {
            self.palette_selected = self.palette_selected.saturating_sub(1);
        }
        if down && self.palette_selected + 1 < self.file_results.len() {
            self.palette_selected += 1;
        }

        let results = self.file_results.clone();
        let mut clicked: Option<String> = None;
        if results.is_empty() {
            ui.weak("No files match yet. The index builds in the background when a folder is chosen.");
        } else {
            egui::ScrollArea::vertical()
                .max_height(150.0)
                .show(ui, |ui| {
                    for (idx, path) in results.iter().enumerate() {
                        let selected = idx == self.palette_selected;
                        let label = if selected {
                            format!("> {path}")
                        } else {
                            format!("  {path}")
                        };
                        if ui.selectable_label(selected, label).clicked() {
                            clicked = Some(path.clone());
                        }
                    }
                });
        }

        if let Some(p) = clicked {
            self.insert_path(&p);
            self.close_palette(ctx);
        } else if esc {
            self.close_palette(ctx);
        } else if enter {
            if let Some(path) = self.file_results.get(self.palette_selected).cloned() {
                self.insert_path(&path);
                self.close_palette(ctx);
            }
        }
        ui.add_space(2.0);
    }

    fn composer_ui(&mut self, ui: &mut Ui, ctx: &Context) {
        if self.palette_open {
            self.palette_ui(ui, ctx);
        }
        ui.add_space(4.0);
        let te_id = egui::Id::unique(COMPOSER_ID);
        let send_w = 96.0;
        let edit_w = (ui.available_width() - send_w - 12.0).max(200.0);
        let return_sc = egui::KeyboardShortcut::new(Modifiers::SHIFT, Key::Enter);

        let mut submit = false;
        let mut history_step = 0;

        ui.horizontal(|ui| {
            let resp = ui.add_sized(
                [edit_w, 74.0],
                egui::TextEdit::multiline(&mut self.composer)
                    .id(te_id)
                    .hint_text("Message Freebuff…  Enter sends, Shift+Enter adds a newline")
                    .return_key(return_sc),
            );
            if self.initial_focus {
                resp.request_focus();
                self.initial_focus = false;
            }
            if resp.has_focus() {
                if self.focus != Focus::Prompt {
                    self.focus = Focus::Prompt;
                }
                if ui.input(|i| i.key_pressed(Key::Enter) && !i.modifiers.shift && !i.modifiers.alt)
                {
                    submit = true;
                }
                if ui.input(|i| i.modifiers.alt && i.key_pressed(Key::ArrowUp)) {
                    history_step = -1;
                }
                if ui.input(|i| i.modifiers.alt && i.key_pressed(Key::ArrowDown)) {
                    history_step = 1;
                }
                let images: Vec<Arc<egui::ColorImage>> = ui.input(|i| {
                    i.events
                        .iter()
                        .filter_map(|e| {
                            if let egui::Event::PasteImage(img) = e {
                                Some(img.clone())
                            } else {
                                None
                            }
                        })
                        .collect()
                });
                for img in images {
                    if let Some(path) = save_paste_image(&img) {
                        let p = path.display().to_string();
                        self.insert_path(&p);
                        self.status = "Image saved to a temp PNG; path inserted into the prompt.".into();
                    }
                }
            }
            ui.vertical(|ui| {
                if ui
                    .add_sized([send_w, 34.0], egui::Button::new("Send"))
                    .clicked()
                {
                    submit = true;
                }
                if ui
                    .add_sized([send_w, 26.0], egui::Button::new("Clear"))
                    .clicked()
                {
                    self.composer.clear();
                    ctx.memory_mut(|m| m.request_focus(te_id));
                }
                if self.settings.history.is_empty() {
                    ui.weak("no history yet");
                } else {
                    ui.weak(format!("{} in history", self.settings.history.len()));
                }
            });
        });

        if history_step != 0 {
            self.history_step(history_step);
            ctx.memory_mut(|m| m.request_focus(te_id));
        }
        if submit {
            self.send_prompt(ctx);
            if self.focus == Focus::Prompt {
                ctx.memory_mut(|m| m.request_focus(te_id));
            }
        }
        ui.add_space(2.0);
        ui.weak(
            "Enter send · Shift+Enter newline · Alt+Up/Down history · Ctrl+P files · F6 terminal focus · Ctrl+V image paste",
        );
    }

    fn chat_ui(&mut self, ui: &mut Ui) {
        if self.chat_items.is_empty() {
            ui.add_space(12.0);
            let hint = if self.logging_in {
                "Sign in using the Terminal view. The chat appears after the first prompt."
            } else if !self.running {
                "No chat open. Press Start Freebuff, or pick a saved chat in History."
            } else {
                "No messages yet. Send a prompt; this view fills from the transcript."
            };
            ui.weak(hint);
            return;
        }

        let width = ui.available_width();
        if (self.chat_layout_width - width).abs() > 1.0 {
            self.chat_layout_width = width;
            self.chat_heights.clear();
        }
        let items = &self.chat_items;
        let mut heights = std::mem::take(&mut self.chat_heights);
        heights.resize(items.len(), 0.0);
        let error = self.transcript_error.clone();
        let busy = self.screen_state == ScreenState::Busy;

        // Draw only the items near the viewport; off-screen items use cached or estimated heights.
        egui::ScrollArea::vertical()
            .id_salt("fb_chat_scroll")
            .auto_shrink([false, false])
            .stick_to_bottom(true)
            .show_viewport(ui, |ui, viewport| {
                let mut total: f32 = items
                    .iter()
                    .enumerate()
                    .map(|(i, item)| {
                        if heights[i] > 0.0 {
                            heights[i]
                        } else {
                            estimate_chat_item_height(item, width)
                        }
                    })
                    .sum();
                if error.is_some() {
                    total += 26.0;
                }
                if busy {
                    total += 30.0;
                }
                ui.set_height(total);

                let top = ui.max_rect().top();
                let left = ui.max_rect().left();
                let mut y = 0.0f32;
                for (i, item) in items.iter().enumerate() {
                    let mut h = if heights[i] > 0.0 {
                        heights[i]
                    } else {
                        estimate_chat_item_height(item, width)
                    };
                    if y + h >= viewport.min.y - 200.0 && y <= viewport.max.y + 200.0 {
                        let rect = egui::Rect::from_min_size(
                            egui::pos2(left, top + y),
                            egui::vec2(width, h),
                        );
                        let mut child = ui.new_child(
                            egui::UiBuilder::new()
                                .max_rect(rect)
                                .layout(egui::Layout::top_down(egui::Align::Min)),
                        );
                        draw_chat_item(&mut child, i, item);
                        let measured = child.min_rect().height().max(1.0);
                        heights[i] = measured;
                        h = measured;
                    }
                    y += h;
                }
                if let Some(err) = &error {
                    if y + 26.0 >= viewport.min.y - 200.0 && y <= viewport.max.y + 200.0 {
                        let rect = egui::Rect::from_min_size(
                            egui::pos2(left, top + y),
                            egui::vec2(width, 26.0),
                        );
                        let mut child = ui.new_child(
                            egui::UiBuilder::new()
                                .max_rect(rect)
                                .layout(egui::Layout::top_down(egui::Align::Min)),
                        );
                        child.colored_label(
                            Color32::from_rgb(230, 120, 120),
                            format!("Transcript: {err}"),
                        );
                    }
                    y += 26.0;
                }
                if busy {
                    if y + 30.0 >= viewport.min.y - 200.0 && y <= viewport.max.y + 200.0 {
                        let rect = egui::Rect::from_min_size(
                            egui::pos2(left, top + y),
                            egui::vec2(width, 30.0),
                        );
                        let mut child = ui.new_child(
                            egui::UiBuilder::new()
                                .max_rect(rect)
                                .layout(egui::Layout::top_down(egui::Align::Min)),
                        );
                        child.add_space(8.0);
                        child.weak("Freebuff is working…");
                    }
                    y += 30.0;
                }
                ui.set_height(y);
            });
        self.chat_heights = heights;
    }

    fn terminal_ui(&mut self, ui: &mut Ui, ctx: &Context) {
        let m = terminal::metrics(ui, self.settings.font_size);
        if (m.cols, m.rows) != (self.cols, self.rows) {
            self.cols = m.cols;
            self.rows = m.rows;
            self.parser.set_size(nz(m.rows), nz(m.cols));
            if let Some(s) = self.session.as_mut() {
                s.resize(m.cols, m.rows);
            }
        }
        let focused = self.focus == Focus::Terminal;
        let resp = terminal::draw(ui, self.parser.screen(), &m, focused, self.selection);

        // Mouse wheel -> scrollback history.
        if resp.hovered() {
            let dy = ui.input(|i| i.smooth_scroll_delta.y);
            if dy.abs() > 0.1 {
                let lines = ((dy.abs() / 40.0).ceil() as usize).max(1);
                let cur = self.parser.screen().scrollback();
                let max = self.parser.screen().scrollback_len();
                let next = if dy > 0.0 {
                    (cur + lines).min(max)
                } else {
                    cur.saturating_sub(lines)
                };
                self.parser.screen_mut().set_scrollback(next);
            }
        }

        // Drag to select, copy on release. Anchor at the press position, not the
        // drag-start position: egui reports `drag_started` only after the pointer has
        // moved past the drag threshold, which would drop the first cells.
        let origin = resp.rect.min;
        if resp.drag_started() {
            let pos = ui
                .input(|i| i.pointer.press_origin())
                .or_else(|| resp.interact_pointer_pos());
            if let Some(pos) = pos {
                let c = terminal::cell_at(origin, &m, pos);
                self.sel_anchor = Some(c);
                self.selection = Some((c, c));
            }
        }
        if resp.dragged() {
            if let (Some(a), Some(pos)) = (self.sel_anchor, resp.interact_pointer_pos()) {
                let c = terminal::cell_at(origin, &m, pos);
                self.selection = Some(if a <= c { (a, c) } else { (c, a) });
            }
        }
        if resp.drag_stopped() {
            if let Some(sel) = self.selection {
                let text = terminal::selection_text(self.parser.screen(), self.rows, self.cols, sel);
                if !text.is_empty() {
                    ctx.copy_text(text);
                    self.status = "Copied selection.".into();
                }
            }
        }
        if resp.clicked() {
            self.selection = None;
            self.sel_anchor = None;
            if self.focus != Focus::Terminal {
                self.focus = Focus::Terminal;
                self.palette_open = false;
                if let Some(id) = ctx.memory(|m| m.focused()) {
                    ctx.memory_mut(|m| m.surrender_focus(id));
                }
            }
        }
    }
}

impl Drop for BuffApp {
    fn drop(&mut self) {
        self.save_now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paste_image_writes_a_png() {
        let img = egui::ColorImage::filled([2, 2], Color32::from_rgb(10, 20, 30));
        let path = save_paste_image(&img).expect("png written");
        let bytes = fs::read(&path).unwrap();
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"), "not a PNG");
        assert!(path.extension().and_then(|e| e.to_str()) == Some("png"));
        let _ = fs::remove_file(&path);
    }
}

impl eframe::App for BuffApp {
    fn ui(&mut self, ui: &mut Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        if !self.auto_started {
            self.auto_started = true;
            self.refresh_setup();
            if !self.setup.ready() {
                self.setup_open = true;
                self.start_setup_check(&ctx);
                self.log_event("Setup needed at startup");
                self.status = "Setup needed. See the Setup helper window.".into();
            } else if self.settings.auto_start {
                self.start_session(&ctx, Launch::Tui);
            } else {
                self.status = "Not running. Press Start Freebuff.".into();
            }
        }
        self.poll_setup_check();
        self.drain_events(&ctx);
        self.poll_transcript();
        self.tick_pending_enter();
        self.handle_shortcuts(&ctx);
        if self.last_poll.elapsed() >= POLL_INTERVAL {
            self.last_poll = Instant::now();
            self.poll_backend(&ctx);
        }
        self.forward_terminal_input(&ctx);
        self.track_window_size(&ctx);
        self.maybe_save();

        egui::Panel::top("fb_toolbar").show(ui, |ui| self.toolbar_ui(ui, &ctx));
        egui::Panel::bottom("fb_composer_panel").show(ui, |ui| self.composer_ui(ui, &ctx));
        egui::CentralPanel::default()
            .frame(
                egui::Frame::NONE
                    .fill(terminal::DEFAULT_BG)
                    .inner_margin(egui::Margin::same(8)),
            )
            .show(ui, |ui| match self.view {
                ViewMode::Chat => self.chat_ui(ui),
                ViewMode::Terminal => self.terminal_ui(ui, &ctx),
            });
        self.history_window(&ctx);
        self.setup_window(&ctx);
        self.diagnostics_window(&ctx);

        if self.running {
            ctx.request_repaint_after(Duration::from_millis(120));
        } else if self.palette_open
            || self.setup_checking
            || self.files.as_ref().map(|f| !f.is_ready()).unwrap_or(false)
        {
            ctx.request_repaint_after(Duration::from_millis(250));
        }
    }
}
