//! Reads the freebuff CLI's own files: chat folders, transcript JSON, and log.jsonl.

use std::collections::BTreeSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Deserialize;
use serde_json::Value;

pub fn manicode_dir() -> PathBuf {
    if let Ok(d) = std::env::var("RUSTBUFF_MANICODE_DIR") {
        if !d.trim().is_empty() {
            return PathBuf::from(d);
        }
    }
    #[cfg(windows)]
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME").map(PathBuf::from);
    home.unwrap_or_else(|| PathBuf::from("."))
        .join(".config")
        .join("manicode")
}

/// `<manicode>/projects/<cwd basename>/chats`
pub fn chats_dir(cwd: &Path) -> PathBuf {
    let name = cwd
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown");
    manicode_dir().join("projects").join(name).join("chats")
}

pub fn snapshot(dir: &Path) -> BTreeSet<String> {
    let mut set = BTreeSet::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                set.insert(name.to_string());
            }
        }
    }
    set
}

/// Newest chat folder created after the snapshot was taken.
pub fn newest_new_chat(dir: &Path, before: &BTreeSet<String>) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .collect();
    names.sort();
    names
        .into_iter()
        .rev()
        .find(|name| !before.contains(name))
        .map(|name| dir.join(name))
}

#[derive(Clone, Debug)]
pub struct ChatInfo {
    pub id: String,
    pub title: String,
    pub message_count: u64,
}

/// List saved chats for a folder, newest activity first.
pub fn list_chats(cwd: &Path) -> Vec<ChatInfo> {
    let dir = chats_dir(cwd);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out: Vec<(u64, ChatInfo)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(id) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        let updated_ms = fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let (title, message_count) = chat_meta(&path);
        out.push((
            updated_ms,
            ChatInfo {
                id,
                title,
                message_count,
            },
        ));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, chat)| chat).collect()
}

fn chat_meta(chat_dir: &Path) -> (String, u64) {
    if let Ok(text) = fs::read_to_string(chat_dir.join("chat-meta.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            let count = v.get("messageCount").and_then(|c| c.as_u64()).unwrap_or(0);
            if let Some(prompt) = v.get("firstPrompt").and_then(|p| p.as_str()) {
                let clean = squash(prompt, 90);
                if !clean.is_empty() {
                    return (clean, count);
                }
            }
        }
    }
    // Fallback: first user message from the transcript.
    if let Ok(messages) = parse_messages(&chat_dir.join("chat-messages.json")) {
        let count = messages.len() as u64;
        for m in &messages {
            if let Message::User { content } = m {
                let clean = squash(content, 90);
                if !clean.is_empty() {
                    return (clean, count);
                }
            }
        }
        return ("(no text)".to_string(), count);
    }
    ("(empty chat)".to_string(), 0)
}

fn squash(s: &str, max_chars: usize) -> String {
    let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&one, max_chars)
}

pub fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let cut: String = s.chars().take(max).collect();
        format!("{cut}…")
    }
}

/// "2026-12-16T09-41-43.235Z" -> "2026-12-16 09:41"
pub fn pretty_time(id: &str) -> String {
    let s = id.replace('T', " ");
    let mut out: String = s.chars().take(16).collect();
    if out.len() == 16 && out.as_bytes()[13] == b'-' {
        out.replace_range(13..14, ":");
    }
    out
}

// ---- Transcript (chat-messages.json) ----

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "variant", rename_all = "lowercase")]
pub enum Message {
    User {
        #[serde(default)]
        content: String,
    },
    Ai {
        #[serde(default)]
        blocks: Vec<Block>,
        #[serde(default, rename = "isComplete")]
        is_complete: bool,
    },
    #[serde(other)]
    Other,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Block {
    Text {
        #[serde(default, rename = "textType")]
        text_type: String,
        #[serde(default)]
        content: String,
    },
    Tool {
        #[serde(default, rename = "toolName")]
        tool_name: String,
        #[serde(default)]
        input: Value,
        #[serde(default)]
        output: Option<String>,
    },
    #[serde(rename = "mode-divider")]
    ModeDivider {
        #[serde(default)]
        mode: String,
    },
    #[serde(other)]
    Other,
}

pub fn parse_messages(path: &Path) -> Result<Vec<Message>, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("read transcript: {e}"))?;
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(&text).map_err(|e| format!("parse transcript: {e}"))
}

/// One-line description of a tool call's input.
pub fn tool_summary(input: &Value) -> String {
    if let Some(obj) = input.as_object() {
        for key in ["command", "path", "file_path", "pattern", "query", "url"] {
            if let Some(v) = obj.get(key).and_then(|v| v.as_str()) {
                return squash(v, 80);
            }
        }
    }
    if input.is_null() {
        String::new()
    } else {
        squash(&input.to_string(), 80)
    }
}

/// Last assistant text (for notifications and history).
pub fn last_reply_text(messages: &[Message]) -> String {
    for m in messages.iter().rev() {
        if let Message::Ai { blocks, .. } = m {
            let mut parts: Vec<&str> = Vec::new();
            for b in blocks {
                if let Block::Text {
                    text_type, content, ..
                } = b
                {
                    if text_type != "reasoning" && !content.trim().is_empty() {
                        parts.push(content.trim());
                    }
                }
            }
            if !parts.is_empty() {
                return squash(&parts.join(" "), 140);
            }
        }
    }
    String::new()
}

/// Preformatted chat content for the chat view, built once per transcript change.
#[derive(Clone, Debug)]
pub enum ChatBlock {
    Text(String),
    Reasoning(String),
    Tool {
        head: String,
        input: String,
        output: Option<String>,
    },
    ModeDivider(String),
}

#[derive(Clone, Debug)]
pub enum ChatItem {
    User(String),
    Ai {
        complete: bool,
        blocks: Vec<ChatBlock>,
    },
}

/// Turn transcript messages into display-ready items (pretty JSON, truncation, tool summaries).
pub fn build_chat_view(messages: &[Message]) -> Vec<ChatItem> {
    let mut items = Vec::new();
    for msg in messages {
        match msg {
            Message::User { content } => {
                items.push(ChatItem::User(content.trim().to_string()));
            }
            Message::Ai {
                blocks,
                is_complete,
            } => {
                let mut out = Vec::new();
                for block in blocks {
                    match block {
                        Block::Text {
                            text_type,
                            content,
                        } => {
                            let text = content.trim();
                            if text.is_empty() {
                                continue;
                            }
                            if text_type == "reasoning" {
                                out.push(ChatBlock::Reasoning(text.to_string()));
                            } else {
                                out.push(ChatBlock::Text(text.to_string()));
                            }
                        }
                        Block::Tool {
                            tool_name,
                            input,
                            output,
                        } => {
                            let summary = tool_summary(input);
                            let head = if summary.is_empty() {
                                format!("Tool · {tool_name}")
                            } else {
                                format!("Tool · {tool_name} · {summary}")
                            };
                            let input = if input.is_null() {
                                String::new()
                            } else {
                                let pretty = serde_json::to_string_pretty(input)
                                    .unwrap_or_else(|_| input.to_string());
                                truncate_chars(&pretty, 3000)
                            };
                            out.push(ChatBlock::Tool {
                                head,
                                input,
                                output: output.as_ref().map(|o| truncate_chars(o, 4000)),
                            });
                        }
                        Block::ModeDivider { mode } => {
                            out.push(ChatBlock::ModeDivider(mode.clone()));
                        }
                        Block::Other => {}
                    }
                }
                items.push(ChatItem::Ai {
                    complete: *is_complete,
                    blocks: out,
                });
            }
            Message::Other => {}
        }
    }
    items
}

// ---- log.jsonl tail ----

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LogEvent {
    Finished,
    Failed { message: String },
}

#[derive(Default)]
pub struct LogTail {
    offset: u64,
    pending: String,
}

impl LogTail {
    pub fn reset(&mut self) {
        self.offset = 0;
        self.pending.clear();
    }

    /// Ignore everything already in the file (used when starting to watch an old chat).
    pub fn skip_to_end(&mut self, path: &Path) {
        self.offset = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        self.pending.clear();
    }

    /// Read complete new lines from `path` and return the turn events in them.
    pub fn read_new(&mut self, path: &Path) -> Vec<LogEvent> {
        let Ok(mut file) = fs::File::open(path) else {
            return Vec::new();
        };
        let len = file.metadata().map(|m| m.len()).unwrap_or(0);
        if len < self.offset {
            self.reset();
        }
        if len == self.offset {
            return Vec::new();
        }
        if file.seek(SeekFrom::Start(self.offset)).is_err() {
            return Vec::new();
        }
        let mut buf = String::new();
        if file.read_to_string(&mut buf).is_err() {
            return Vec::new();
        }
        self.offset = len;
        self.pending.push_str(&buf);
        let mut events = Vec::new();
        while let Some(pos) = self.pending.find('\n') {
            let line: String = self.pending.drain(..=pos).collect();
            if let Some(ev) = parse_log_line(&line) {
                events.push(ev);
            }
        }
        events
    }
}

fn parse_log_line(line: &str) -> Option<LogEvent> {
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    let msg = v.get("msg").and_then(|m| m.as_str())?;
    if msg == "Main prompt finished" {
        return Some(LogEvent::Finished);
    }
    if msg == "Agent execution failed" {
        let message = v
            .get("data")
            .and_then(|d| d.get("error"))
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("Agent execution failed")
            .to_string();
        return Some(LogEvent::Failed { message });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fbc-test-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_transcript_and_tolerates_unknown_blocks() {
        let dir = temp_dir("transcript");
        let path = dir.join("chat-messages.json");
        fs::write(
            &path,
            r#"[
                {"variant":"ai","blocks":[{"type":"mode-divider","mode":"LITE"}],"isComplete":true},
                {"variant":"user","content":"hello"},
                {"variant":"ai","blocks":[
                    {"type":"text","textType":"reasoning","content":"think"},
                    {"type":"tool","toolCallId":"1","toolName":"run_terminal_command","input":{"command":"ls"},"output":"ok"},
                    {"type":"future-block","x":1},
                    {"type":"text","content":"done"}
                ],"isComplete":true}
            ]"#,
        )
        .unwrap();
        let msgs = parse_messages(&path).unwrap();
        assert_eq!(msgs.len(), 3);
        assert!(matches!(msgs[0], Message::Ai { is_complete: true, .. }));
        assert_eq!(last_reply_text(&msgs), "done");
        let view = build_chat_view(&msgs);
        assert_eq!(view.len(), 3);
        match &view[2] {
            ChatItem::Ai { blocks, complete } => {
                assert!(complete);
                assert!(matches!(&blocks[0], ChatBlock::Reasoning(t) if t == "think"));
                assert!(matches!(&blocks[1], ChatBlock::Tool { head, input, .. } if head.contains("ls") && input.contains("\"command\"")));
                assert!(matches!(&blocks[2], ChatBlock::Text(t) if t == "done"));
            }
            _ => panic!("expected ai item"),
        }
        match &msgs[2] {
            Message::Ai { blocks, .. } => {
                assert_eq!(blocks.len(), 4);
                match &blocks[1] {
                    Block::Tool { tool_name, input, .. } => {
                        assert_eq!(tool_name, "run_terminal_command");
                        assert_eq!(tool_summary(input), "ls");
                    }
                    _ => panic!("expected tool block"),
                }
                assert!(matches!(&blocks[2], Block::Other));
            }
            _ => panic!("expected ai message"),
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn tails_log_events_once() {
        let dir = temp_dir("log");
        let path = dir.join("log.jsonl");
        fs::write(
            &path,
            "{\"msg\":\"noise\"}\n{\"msg\":\"Main prompt finished\",\"data\":{\"outputType\":\"lastMessage\"}}\n{\"msg\":\"par",
        )
        .unwrap();
        let mut tail = LogTail::default();
        let evs = tail.read_new(&path);
        assert_eq!(evs, vec![LogEvent::Finished]);
        assert!(tail.read_new(&path).is_empty());
        // Complete the partial line (noise), then add a failed-turn line.
        use std::io::Write;
        let mut f = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "tial\"").unwrap();
        writeln!(
            f,
            "{{\"msg\":\"Agent execution failed\",\"data\":{{\"error\":{{\"message\":\"boom\"}}}}}}"
        )
        .unwrap();
        let evs = tail.read_new(&path);
        assert_eq!(evs, vec![LogEvent::Failed { message: "boom".into() }]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn lists_chats_and_finds_newest() {
        let dir = temp_dir("chats");
        let chats = dir.join("chats");
        let old = chats.join("2026-01-01T00-00-00.000Z");
        let new = chats.join("2026-01-02T00-00-00.000Z");
        fs::create_dir_all(&old).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("chat-meta.json"), r#"{"messageCount":2,"firstPrompt":"Fix the bug"}"#).unwrap();
        let before = snapshot(&chats);
        assert!(newest_new_chat(&chats, &before).is_none());
        let third = chats.join("2026-01-03T00-00-00.000Z");
        fs::create_dir_all(&third).unwrap();
        assert_eq!(newest_new_chat(&chats, &before), Some(third));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pretty_time_trims_iso_stamp() {
        assert_eq!(pretty_time("2026-12-16T09-41-43.235Z"), "2026-12-16 09:41");
    }

    #[test]
    fn lists_chats_from_manicode_dir() {
        let dir = temp_dir("list");
        let cwd = dir.join("proj");
        fs::create_dir_all(&cwd).unwrap();
        let chat = dir
            .join("projects")
            .join("proj")
            .join("chats")
            .join("2026-01-02T03-04-05.000Z");
        fs::create_dir_all(&chat).unwrap();
        fs::write(
            chat.join("chat-meta.json"),
            r#"{"messageCount":4,"firstPrompt":"Add the login button"}"#,
        )
        .unwrap();
        let old_env = std::env::var_os("RUSTBUFF_MANICODE_DIR");
        // SAFETY: only this test reads or writes this variable.
        unsafe { std::env::set_var("RUSTBUFF_MANICODE_DIR", &dir) };
        let chats = list_chats(&cwd);
        // SAFETY: see above.
        unsafe {
            match old_env {
                Some(v) => std::env::set_var("RUSTBUFF_MANICODE_DIR", v),
                None => std::env::remove_var("RUSTBUFF_MANICODE_DIR"),
            }
        }
        assert_eq!(chats.len(), 1);
        assert_eq!(chats[0].id, "2026-01-02T03-04-05.000Z");
        assert_eq!(chats[0].title, "Add the login button");
        assert_eq!(chats[0].message_count, 4);
        let _ = fs::remove_dir_all(&dir);
    }
}
