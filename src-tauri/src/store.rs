//! Atomic JSON settings persistence + multi-monitor safe window positioning.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Position {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: String,
    pub pin_mode: String,
    pub font_size: String,
    pub show_translation: bool,
    pub auto_launch: bool,
    pub position: Option<Position>,
    pub bookmarks: Vec<usize>,
    pub last_date: Option<String>,
    pub last_index: Option<usize>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "light".to_string(),
            pin_mode: "desktop".to_string(),
            font_size: "md".to_string(),
            show_translation: true,
            auto_launch: false,
            position: None,
            bookmarks: Vec::new(),
            last_date: None,
            last_index: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub theme: Option<String>,
    pub pin_mode: Option<String>,
    pub font_size: Option<String>,
    pub show_translation: Option<bool>,
    pub auto_launch: Option<bool>,
    pub position: Option<Option<Position>>,
}

pub fn sanitize_settings(mut s: Settings, total_count: usize) -> Settings {
    if !matches!(s.theme.as_str(), "light" | "dark") {
        s.theme = "light".to_string();
    }
    if !matches!(s.pin_mode.as_str(), "desktop" | "always-on-top" | "normal") {
        s.pin_mode = "desktop".to_string();
    }
    if !matches!(s.font_size.as_str(), "sm" | "md" | "lg") {
        s.font_size = "md".to_string();
    }

    let mut seen = HashSet::new();
    s.bookmarks.retain(|&idx| idx < total_count && seen.insert(idx));

    if let Some(ref date) = s.last_date {
        let valid = date.len() == 10
            && date.as_bytes()[4] == b'-'
            && date.as_bytes()[7] == b'-'
            && date
                .bytes()
                .enumerate()
                .all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit());
        if !valid {
            s.last_date = None;
        }
    }

    if let Some(idx) = s.last_index {
        if idx >= total_count {
            s.last_index = None;
        }
    }

    s
}

/// Ensures the widget position is visible on at least one active display.
/// Falls back to a tasteful top-right corner margin on the primary monitor.
pub fn resolve_safe_position(
    saved: Option<Position>,
    widget_width: i32,
    widget_height: i32,
    displays: &[MonitorRect],
    primary: MonitorRect,
) -> Position {
    let fallback = Position {
        x: (primary.x + primary.width - widget_width - 24).max(primary.x + 16),
        y: primary.y + 24,
    };

    let Some(pos) = saved else {
        return fallback;
    };

    let list: &[MonitorRect] = if displays.is_empty() {
        std::slice::from_ref(&primary)
    } else {
        displays
    };

    let visible_on_any = list.iter().any(|wa| {
        let overlap_x = (pos.x + widget_width).min(wa.x + wa.width) - pos.x.max(wa.x);
        let overlap_y = (pos.y + widget_height).min(wa.y + wa.height) - pos.y.max(wa.y);
        overlap_x >= 100 && overlap_y >= 48
    });

    if visible_on_any {
        pos
    } else {
        fallback
    }
}

pub struct SettingsStore {
    file_path: PathBuf,
    total_count: usize,
    state: Settings,
}

impl SettingsStore {
    pub fn open(file_path: PathBuf, total_count: usize) -> Self {
        let state = Self::load_from(&file_path, total_count);
        Self {
            file_path,
            total_count,
            state,
        }
    }

    fn load_from(path: &Path, total_count: usize) -> Settings {
        match fs::read_to_string(path) {
            Ok(raw) => match serde_json::from_str::<Settings>(&raw) {
                Ok(parsed) => sanitize_settings(parsed, total_count),
                Err(_) => Settings::default(),
            },
            Err(_) => Settings::default(),
        }
    }

    fn save(&self) {
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let Ok(json) = serde_json::to_string_pretty(&self.state) else {
            return;
        };
        let tmp_path = self.file_path.with_extension("json.tmp");
        if fs::write(&tmp_path, &json).is_ok() {
            if fs::rename(&tmp_path, &self.file_path).is_err() {
                let _ = fs::write(&self.file_path, &json);
                let _ = fs::remove_file(&tmp_path);
            }
        }
    }

    pub fn get(&self) -> Settings {
        self.state.clone()
    }

    pub fn apply_patch(&mut self, patch: SettingsPatch) -> Settings {
        let mut next = self.state.clone();
        if let Some(theme) = patch.theme {
            next.theme = theme;
        }
        if let Some(pin_mode) = patch.pin_mode {
            next.pin_mode = pin_mode;
        }
        if let Some(font_size) = patch.font_size {
            next.font_size = font_size;
        }
        if let Some(show_translation) = patch.show_translation {
            next.show_translation = show_translation;
        }
        if let Some(auto_launch) = patch.auto_launch {
            next.auto_launch = auto_launch;
        }
        if let Some(pos) = patch.position {
            next.position = pos;
        }
        self.state = sanitize_settings(next, self.total_count);
        self.save();
        self.state.clone()
    }

    pub fn set_last_verse(&mut self, date_key: String, index: usize) {
        self.state.last_date = Some(date_key);
        self.state.last_index = Some(index.min(self.total_count.saturating_sub(1)));
        self.save();
    }

    pub fn set_position(&mut self, pos: Position) {
        self.state.position = Some(pos);
        self.save();
    }

    pub fn toggle_bookmark(&mut self, index: usize) -> (Vec<usize>, bool) {
        if index >= self.total_count {
            return (self.state.bookmarks.clone(), false);
        }
        let bookmarked = if let Some(pos) = self.state.bookmarks.iter().position(|&i| i == index) {
            self.state.bookmarks.remove(pos);
            false
        } else {
            self.state.bookmarks.insert(0, index);
            true
        };
        self.save();
        (self.state.bookmarks.clone(), bookmarked)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_settings_path(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("quran-widget-rs-{tag}-{nanos}"))
            .join("settings.json")
    }

    #[test]
    fn store_persists_atomically_and_recovers_from_corrupt_json() {
        let path = temp_settings_path("persist");
        let mut store = SettingsStore::open(path.clone(), 6236);
        assert_eq!(store.get().theme, "light");

        store.apply_patch(SettingsPatch {
            theme: Some("dark".into()),
            font_size: Some("lg".into()),
            pin_mode: Some("always-on-top".into()),
            ..Default::default()
        });

        let reloaded = SettingsStore::open(path.clone(), 6236);
        assert_eq!(reloaded.get().theme, "dark");
        assert_eq!(reloaded.get().font_size, "lg");
        assert_eq!(reloaded.get().pin_mode, "always-on-top");

        fs::write(&path, "{corrupt json").unwrap();
        let recovered = SettingsStore::open(path.clone(), 6236);
        assert_eq!(recovered.get().theme, "light");

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn store_toggles_and_sanitizes_bookmarks() {
        let path = temp_settings_path("bookmarks");
        let mut store = SettingsStore::open(path.clone(), 6236);

        let (list, added) = store.toggle_bookmark(254);
        assert!(added);
        assert_eq!(list, vec![254]);

        let (list, added) = store.toggle_bookmark(0);
        assert!(added);
        assert_eq!(list, vec![0, 254]);

        let (list, added) = store.toggle_bookmark(254);
        assert!(!added);
        assert_eq!(list, vec![0]);

        let (_, invalid) = store.toggle_bookmark(99_999);
        assert!(!invalid);

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn sanitize_rejects_invalid_values() {
        let clean = sanitize_settings(
            Settings {
                theme: "neon".into(),
                pin_mode: "floating".into(),
                font_size: "xxl".into(),
                bookmarks: vec![5, 5, 9999],
                last_date: Some("bad".into()),
                last_index: Some(9999),
                ..Default::default()
            },
            6236,
        );

        assert_eq!(clean.theme, "light");
        assert_eq!(clean.pin_mode, "desktop");
        assert_eq!(clean.font_size, "md");
        assert_eq!(clean.bookmarks, vec![5]);
        assert_eq!(clean.last_date, None);
        assert_eq!(clean.last_index, None);
    }

    #[test]
    fn resolve_safe_position_rescues_disconnected_monitors() {
        let primary = MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let secondary = MonitorRect {
            x: 1920,
            y: 0,
            width: 1920,
            height: 1040,
        };

        let kept = resolve_safe_position(
            Some(Position { x: 2100, y: 120 }),
            448,
            300,
            &[primary, secondary],
            primary,
        );
        assert_eq!(kept, Position { x: 2100, y: 120 });

        let rescued = resolve_safe_position(
            Some(Position { x: 2100, y: 120 }),
            448,
            300,
            &[primary],
            primary,
        );
        assert_eq!(
            rescued,
            Position {
                x: 1920 - 448 - 24,
                y: 24
            }
        );
    }
}
