use eframe::egui::{self, Color32, FontId, Pos2, Rect, Sense, Stroke, StrokeKind, Ui, Vec2};
use egui::text::{LayoutJob, TextFormat};
use vt100::{Color, Screen};

pub const DEFAULT_BG: Color32 = Color32::from_rgb(12, 12, 12);
pub const DEFAULT_FG: Color32 = Color32::from_rgb(220, 220, 220);

const ANSI: [Color32; 16] = [
    Color32::from_rgb(0, 0, 0),
    Color32::from_rgb(205, 49, 49),
    Color32::from_rgb(13, 188, 121),
    Color32::from_rgb(229, 229, 16),
    Color32::from_rgb(36, 114, 200),
    Color32::from_rgb(188, 63, 188),
    Color32::from_rgb(17, 168, 205),
    Color32::from_rgb(229, 229, 229),
    Color32::from_rgb(102, 102, 102),
    Color32::from_rgb(241, 76, 76),
    Color32::from_rgb(35, 209, 139),
    Color32::from_rgb(245, 245, 67),
    Color32::from_rgb(59, 142, 234),
    Color32::from_rgb(214, 112, 214),
    Color32::from_rgb(41, 184, 219),
    Color32::from_rgb(255, 255, 255),
];

pub struct Metrics {
    pub cols: u16,
    pub rows: u16,
    pub glyph_w: f32,
    pub row_h: f32,
    pub font_id: FontId,
}

/// Work out how many terminal cells fit in the space left in `ui`.
pub fn metrics(ui: &Ui, font_size: f32) -> Metrics {
    let font_id = FontId::monospace(font_size);
    let (glyph_w, row_h) = ui.ctx().fonts_mut(|f| {
        (
            f.glyph_width(&font_id, 'M'),
            f.row_height(&font_id),
        )
    });
    let avail = ui.available_size();
    let cols = ((avail.x / glyph_w).floor() as i64).clamp(20, 500) as u16;
    let rows = ((avail.y / row_h).floor() as i64).clamp(5, 300) as u16;
    Metrics {
        cols,
        rows,
        glyph_w,
        row_h,
        font_id,
    }
}

fn color_to_rgb(c: Color, default: Color32) -> Color32 {
    match c {
        Color::Default => default,
        Color::Idx(i) => {
            if (i as usize) < 16 {
                ANSI[i as usize]
            } else if i < 232 {
                let i = i - 16;
                let lv = |v: u8| if v == 0 { 0 } else { 55 + v * 40 };
                Color32::from_rgb(lv(i / 36), lv((i % 36) / 6), lv(i % 6))
            } else {
                let v = 8 + (i - 232) * 10;
                Color32::from_rgb(v, v, v)
            }
        }
        Color::Rgb(r, g, b) => Color32::from_rgb(r, g, b),
    }
}

struct Run {
    start: u16,
    cols: u16,
    text: String,
    fg: Color32,
    bg: Color32,
    bold: bool,
    underline: bool,
}

/// The visible screen as plain text with line breaks (trimmed line ends).
pub fn screen_text(screen: &Screen, cols: u16) -> String {
    let lines: Vec<String> = screen
        .rows(0, cols)
        .map(|r| r.trim_end().to_string())
        .collect();
    let mut out = lines.join("\n");
    while out.ends_with('\n') {
        out.pop();
    }
    out
}

/// Plain text inside a cell selection (rows/columns of the visible grid).
pub fn selection_text(
    screen: &Screen,
    rows: u16,
    cols: u16,
    selection: ((u16, u16), (u16, u16)),
) -> String {
    let ((r1, c1), (r2, c2)) = selection;
    let last_row = r2.min(rows.saturating_sub(1));
    let last_col = cols.saturating_sub(1);
    let mut out = String::new();
    for row in r1..=last_row {
        let from = if row == r1 { c1 } else { 0 };
        let to = if row == r2 { c2.min(last_col) } else { last_col };
        let mut line = String::new();
        let mut col = from;
        while col <= to && col <= last_col {
            if let Some(cell) = screen.cell(row, col) {
                if !cell.is_wide_continuation() {
                    let s = cell.contents();
                    if s.is_empty() {
                        line.push(' ');
                    } else {
                        line.push_str(s);
                    }
                }
            }
            col += 1;
        }
        out.push_str(line.trim_end());
        if row < last_row {
            out.push('\n');
        }
    }
    out
}

/// Pointer position -> terminal cell.
pub fn cell_at(origin: Pos2, m: &Metrics, pos: Pos2) -> (u16, u16) {
    let col = ((pos.x - origin.x) / m.glyph_w).floor();
    let row = ((pos.y - origin.y) / m.row_h).floor();
    let col = (col as i64).clamp(0, m.cols.saturating_sub(1) as i64) as u16;
    let row = (row as i64).clamp(0, m.rows.saturating_sub(1) as i64) as u16;
    (row, col)
}

/// Draw the terminal grid and return the click/drag response.
pub fn draw(
    ui: &mut Ui,
    screen: &Screen,
    m: &Metrics,
    focused: bool,
    selection: Option<((u16, u16), (u16, u16))>,
) -> egui::Response {
    let size = Vec2::new(m.cols as f32 * m.glyph_w, m.rows as f32 * m.row_h);
    let (rect, response) = ui.allocate_exact_size(size, Sense::click_and_drag());
    let painter = ui.painter_at(rect);
    let origin = rect.min;

    for row in 0..m.rows {
        let mut runs: Vec<Run> = Vec::new();
        let mut col = 0u16;
        while col < m.cols {
            let Some(cell) = screen.cell(row, col) else {
                break;
            };
            if cell.is_wide_continuation() {
                col += 1;
                continue;
            }
            let cols = if cell.is_wide() { 2 } else { 1 };

            let fg_raw = color_to_rgb(cell.fgcolor(), DEFAULT_FG);
            let bg_raw = cell.bgcolor();
            let bg_eff = if matches!(bg_raw, Color::Default) {
                DEFAULT_BG
            } else {
                color_to_rgb(bg_raw, DEFAULT_BG)
            };
            let (fg, bg) = if cell.inverse() {
                (bg_eff, fg_raw)
            } else {
                (fg_raw, bg_eff)
            };
            let ch = cell.contents();
            let text = if ch.is_empty() { " " } else { ch };

            let bold = cell.bold();
            let underline = cell.underline();
            match runs.last_mut() {
                Some(r)
                    if r.fg == fg && r.bg == bg && r.bold == bold && r.underline == underline =>
                {
                    r.text.push_str(text);
                    r.cols += cols;
                }
                _ => runs.push(Run {
                    start: col,
                    cols,
                    text: text.to_string(),
                    fg,
                    bg,
                    bold,
                    underline,
                }),
            }
            col += cols;
        }

        let y = origin.y + row as f32 * m.row_h;
        for run in &runs {
            let x = origin.x + run.start as f32 * m.glyph_w;
            let cell_rect = Rect::from_min_size(
                egui::pos2(x, y),
                Vec2::new(run.cols as f32 * m.glyph_w, m.row_h),
            );
            if run.bg != DEFAULT_BG {
                painter.rect_filled(cell_rect, 0.0, run.bg);
            }
        }

        if let Some(((r1, c1), (r2, c2))) = selection {
            if row >= r1 && row <= r2 {
                let from = if row == r1 { c1 } else { 0 };
                let to = if row == r2 {
                    c2.min(m.cols.saturating_sub(1))
                } else {
                    m.cols.saturating_sub(1)
                };
                if to >= from {
                    let sel_rect = Rect::from_min_size(
                        egui::pos2(origin.x + from as f32 * m.glyph_w, y),
                        Vec2::new((to - from + 1) as f32 * m.glyph_w, m.row_h),
                    );
                    painter.rect_filled(
                        sel_rect,
                        0.0,
                        Color32::from_rgba_unmultiplied(90, 140, 255, 90),
                    );
                }
            }
        }

        for run in runs {
            let x = origin.x + run.start as f32 * m.glyph_w;
            if run.text.trim().is_empty() {
                continue;
            }
            let fg = if run.bold && run.fg == DEFAULT_FG {
                Color32::WHITE
            } else {
                run.fg
            };
            let mut job = LayoutJob::default();
            job.append(
                &run.text,
                0.0,
                TextFormat {
                    font_id: m.font_id.clone(),
                    color: fg,
                    underline: if run.underline {
                        Stroke::new(1.0, fg)
                    } else {
                        Stroke::NONE
                    },
                    ..Default::default()
                },
            );
            let galley = painter.layout_job(job);
            painter.galley(egui::pos2(x, y), galley, fg);
        }
    }

    if !screen.hide_cursor() {
        let (crow, ccol) = screen.cursor_position();
        if crow < m.rows && ccol < m.cols {
            let r = Rect::from_min_size(
                egui::pos2(
                    origin.x + ccol as f32 * m.glyph_w,
                    origin.y + crow as f32 * m.row_h,
                ),
                Vec2::new(m.glyph_w, m.row_h),
            );
            painter.rect_filled(r, 0.0, Color32::from_rgba_unmultiplied(255, 255, 255, 110));
        }
    }

    if focused {
        painter.rect_stroke(
            rect,
            0.0,
            Stroke::new(1.5, Color32::from_rgb(90, 160, 255)),
            StrokeKind::Inside,
        );
    }

    response
}

/// Translate an egui key press into bytes for the PTY.
pub fn key_to_bytes(key: egui::Key, mods: egui::Modifiers, app_cursor: bool) -> Option<Vec<u8>> {
    use egui::Key::*;

    if mods.ctrl && !mods.alt {
        let b = match key {
            A => 0x01,
            B => 0x02,
            C => 0x03,
            D => 0x04,
            E => 0x05,
            F => 0x06,
            G => 0x07,
            H => 0x08,
            I => 0x09,
            J => 0x0a,
            K => 0x0b,
            L => 0x0c,
            M => 0x0d,
            N => 0x0e,
            O => 0x0f,
            P => 0x10,
            Q => 0x11,
            R => 0x12,
            S => 0x13,
            T => 0x14,
            U => 0x15,
            V => 0x16,
            W => 0x17,
            X => 0x18,
            Y => 0x19,
            Z => 0x1a,
            _ => return None,
        };
        return Some(vec![b]);
    }

    let arrow = |c: u8| -> Vec<u8> {
        if app_cursor {
            vec![0x1b, b'O', c]
        } else {
            vec![0x1b, b'[', c]
        }
    };

    let bytes: Vec<u8> = match key {
        Enter => vec![b'\r'],
        Tab => {
            if mods.shift {
                b"\x1b[Z".to_vec()
            } else {
                vec![b'\t']
            }
        }
        Backspace => vec![0x7f],
        Escape => vec![0x1b],
        Delete => b"\x1b[3~".to_vec(),
        Insert => b"\x1b[2~".to_vec(),
        ArrowUp => arrow(b'A'),
        ArrowDown => arrow(b'B'),
        ArrowRight => arrow(b'C'),
        ArrowLeft => arrow(b'D'),
        Home => b"\x1b[H".to_vec(),
        End => b"\x1b[F".to_vec(),
        PageUp => b"\x1b[5~".to_vec(),
        PageDown => b"\x1b[6~".to_vec(),
        F1 => b"\x1bOP".to_vec(),
        F2 => b"\x1bOQ".to_vec(),
        F3 => b"\x1bOR".to_vec(),
        F4 => b"\x1bOS".to_vec(),
        F5 => b"\x1b[15~".to_vec(),
        F7 => b"\x1b[18~".to_vec(),
        F8 => b"\x1b[19~".to_vec(),
        F9 => b"\x1b[20~".to_vec(),
        F10 => b"\x1b[21~".to_vec(),
        F11 => b"\x1b[23~".to_vec(),
        F12 => b"\x1b[24~".to_vec(),
        _ => return None,
    };
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::num::NonZeroU16;

    fn parser(rows: u16, cols: u16, scrollback: usize) -> vt100::Parser {
        vt100::Parser::new(
            NonZeroU16::new(rows).unwrap(),
            NonZeroU16::new(cols).unwrap(),
            scrollback,
        )
    }

    #[test]
    fn selection_text_reads_cells() {
        let mut p = parser(3, 10, 5);
        p.process(b"hello\r\nworld\r\n");
        assert_eq!(selection_text(p.screen(), 3, 10, ((0, 0), (0, 4))), "hello");
        assert_eq!(selection_text(p.screen(), 3, 10, ((0, 2), (1, 2))), "llo\nwor");
    }

    #[test]
    fn screen_text_has_line_breaks() {
        let mut p = parser(3, 12, 5);
        p.process(b"hello\r\nworld\r\n");
        let text = screen_text(p.screen(), 12);
        assert_eq!(text, "hello\nworld");
        assert_eq!(text.lines().count(), 2);
    }

    #[test]
    fn scrollback_keeps_history() {
        let mut p = parser(2, 10, 10);
        for i in 0..5 {
            p.process(format!("row{i}\r\n").as_bytes());
        }
        let len = p.screen().scrollback_len();
        assert!(len >= 4);
        p.screen_mut().set_scrollback(len);
        let first: String = p.screen().rows(0, 10).next().unwrap();
        assert!(first.starts_with("row0"), "first row: {first:?}");
    }
}
