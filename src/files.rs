use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use ignore::WalkBuilder;

const MAX_ENTRIES: usize = 30_000;
const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    "__pycache__",
    ".venv",
    "venv",
];

/// Walks the folder in a background thread so the file palette opens instantly.
pub struct FileIndex {
    entries: Arc<Mutex<Vec<String>>>,
    ready: Arc<AtomicBool>,
}

impl FileIndex {
    pub fn build(root: &Path) -> Self {
        let entries = Arc::new(Mutex::new(Vec::new()));
        let ready = Arc::new(AtomicBool::new(false));

        let root = root.to_path_buf();
        let e2 = entries.clone();
        let r2 = ready.clone();
        std::thread::spawn(move || {
            let mut out: Vec<String> = Vec::new();
            let mut builder = WalkBuilder::new(&root);
            builder
                .hidden(true)
                .git_ignore(true)
                .git_global(true)
                .git_exclude(true)
                .parents(true)
                .max_depth(Some(14))
                .follow_links(false)
                .filter_entry(|e| {
                    if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                        let name = e.file_name().to_string_lossy();
                        !SKIP_DIRS.contains(&name.as_ref())
                    } else {
                        true
                    }
                });

            for res in builder.build() {
                let Ok(ent) = res else { continue };
                if ent.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    continue;
                }
                let Some(rel) = ent.path().strip_prefix(&root).ok() else {
                    continue;
                };
                let s = rel.to_string_lossy().replace('\\', "/");
                if s.is_empty() {
                    continue;
                }
                out.push(s);
                if out.len() >= MAX_ENTRIES {
                    break;
                }
            }
            out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
            *e2.lock().unwrap() = out;
            r2.store(true, Ordering::Relaxed);
        });

        Self { entries, ready }
    }

    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::Relaxed)
    }

    pub fn len(&self) -> usize {
        self.entries.lock().unwrap().len()
    }

    /// Fuzzy search. An empty query lists recently used files first, then the folder.
    pub fn search(&self, query: &str, recent: &[String], limit: usize) -> Vec<String> {
        let entries = self.entries.lock().unwrap();
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            let mut out: Vec<String> = Vec::new();
            for r in recent {
                if entries.iter().any(|e| e == r) && !out.contains(r) {
                    out.push(r.clone());
                    if out.len() >= limit {
                        return out;
                    }
                }
            }
            for e in entries.iter() {
                if !out.contains(e) {
                    out.push(e.clone());
                    if out.len() >= limit {
                        break;
                    }
                }
            }
            return out;
        }
        let tokens: Vec<&str> = q.split_whitespace().collect();
        let mut scored: Vec<(i32, usize, &String)> = Vec::new();
        for e in entries.iter() {
            let lower = e.to_lowercase();
            let mut total = 0i32;
            let mut ok = true;
            for t in &tokens {
                match fuzzy_score(t, &lower) {
                    Some(s) => total += s,
                    None => {
                        ok = false;
                        break;
                    }
                }
            }
            if ok {
                scored.push((total, e.len(), e));
            }
        }
        scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        scored
            .into_iter()
            .take(limit)
            .map(|(_, _, e)| e.clone())
            .collect()
    }
}

/// Higher is better. Substring matches beat scattered subsequence matches.
fn fuzzy_score(query: &str, candidate: &str) -> Option<i32> {
    let base = candidate.rsplit('/').next().unwrap_or(candidate);
    if let Some(pos) = base.find(query) {
        let start_bonus = if pos == 0 { 200 } else { 0 };
        return Some(1000 + start_bonus - base.len() as i32);
    }
    if let Some(pos) = candidate.find(query) {
        let start_bonus = if pos == 0 { 100 } else { 0 };
        return Some(700 + start_bonus - candidate.len() as i32);
    }
    let mut want = query.chars();
    let mut next = want.next()?;
    let mut score = 0i32;
    let mut prev_end: Option<usize> = None;
    for (i, ch) in candidate.char_indices() {
        if ch == next {
            let consecutive = prev_end == Some(i);
            score += if consecutive { 12 } else { 4 };
            let word_start = candidate[..i]
                .chars()
                .next_back()
                .map(|p| matches!(p, '/' | '_' | '-' | '.' | ' '))
                .unwrap_or(true);
            if word_start {
                score += 10;
            }
            if candidate.rfind('/').map(|p| i > p).unwrap_or(true) {
                score += 3;
            }
            prev_end = Some(i + ch.len_utf8());
            match want.next() {
                Some(c) => next = c,
                None => {
                    score -= candidate.len() as i32 / 8;
                    return Some(score - 500);
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_prefers_basename_and_ordered_chars() {
        assert!(
            fuzzy_score("main", "src/main.rs").unwrap() > fuzzy_score("main", "src/domain.txt").unwrap()
        );
        assert!(fuzzy_score("mrs", "src/main.rs").is_some());
        assert!(fuzzy_score("zzz", "src/main.rs").is_none());
        assert!(fuzzy_score("sam", "src/main.rs").is_none());
    }
}
