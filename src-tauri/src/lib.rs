pub mod quran;
pub mod store;
mod win32;

use chrono::{Local, NaiveTime, TimeZone};
use quran::{
    format_ayah_for_clipboard, format_date_key, get_daily_ayah_index, get_random_ayah_index,
    step_ayah_index, Ayah, QuranDataset, SurahMeta,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use store::{resolve_safe_position, MonitorRect, Position, Settings, SettingsPatch, SettingsStore};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewWindow, WindowEvent,
};

const TRAY_ID: &str = "main-tray";
const WIDGET_WIDTH: f64 = 448.0;
const MIN_WIDGET_HEIGHT: f64 = 180.0;
const INITIAL_WIDGET_HEIGHT: f64 = 310.0;

static TRAY_ICON_PNG: &[u8] = include_bytes!("../icons/tray.png");

struct InnerState {
    quran: QuranDataset,
    store: SettingsStore,
    current_index: usize,
}

struct AppState {
    inner: Mutex<InnerState>,
    user_hidden: AtomicBool,
    is_quitting: AtomicBool,
    move_seq: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    ayah: Ayah,
    daily_index: usize,
    is_daily: bool,
    bookmarked: bool,
    settings: Settings,
    total_ayats: usize,
    is_packaged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapPayload {
    #[serde(flatten)]
    state: StatePayload,
    surahs: Vec<SurahMeta>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BookmarkToggleResponse {
    bookmarks: Vec<usize>,
    bookmarked: bool,
    state: StatePayload,
}

fn today_local() -> chrono::NaiveDate {
    Local::now().date_naive()
}

fn build_state_payload(inner: &InnerState) -> StatePayload {
    let settings = inner.store.get();
    let daily_index = get_daily_ayah_index(inner.quran.len(), today_local());
    let ayah = inner.quran.get(inner.current_index).clone();
    let bookmarked = settings.bookmarks.contains(&ayah.index);
    StatePayload {
        is_daily: ayah.index == daily_index,
        ayah,
        daily_index,
        bookmarked,
        settings,
        total_ayats: inner.quran.len(),
        is_packaged: !cfg!(debug_assertions),
    }
}

fn set_current_ayah(inner: &mut InnerState, index: usize) -> StatePayload {
    let clamped = index.min(inner.quran.len().saturating_sub(1));
    inner.current_index = clamped;
    inner
        .store
        .set_last_verse(format_date_key(today_local()), clamped);
    build_state_payload(inner)
}

fn emit_state(app: &AppHandle, payload: &StatePayload) {
    let _ = app.emit("widget:state-changed", payload);
}

#[cfg(windows)]
fn get_hwnd(window: &WebviewWindow) -> Option<isize> {
    window.hwnd().ok().map(|h| h.0 as isize)
}

#[cfg(not(windows))]
fn get_hwnd(_window: &WebviewWindow) -> Option<isize> {
    None
}

fn apply_pin_mode(window: &WebviewWindow, pin_mode: &str) {
    let (always_on_top, skip_taskbar) = match pin_mode {
        "always-on-top" => (true, true),
        "normal" => (false, false),
        _ => (false, true), // "desktop"
    };

    let _ = window.set_always_on_top(always_on_top);
    let _ = window.set_skip_taskbar(skip_taskbar);
    if let Some(hwnd) = get_hwnd(window) {
        win32::apply_taskbar_style(hwnd, skip_taskbar);
    }
}

fn collect_monitor_rects(window: &WebviewWindow) -> (Vec<MonitorRect>, MonitorRect) {
    let fallback_primary = MonitorRect {
        x: 0,
        y: 0,
        width: 1366,
        height: 768,
    };

    let to_rect = |m: &tauri::Monitor| -> MonitorRect {
        let scale = m.scale_factor().max(0.5);
        let wa = m.work_area();
        MonitorRect {
            x: (f64::from(wa.position.x) / scale).round() as i32,
            y: (f64::from(wa.position.y) / scale).round() as i32,
            width: (f64::from(wa.size.width) / scale).round() as i32,
            height: (f64::from(wa.size.height) / scale).round() as i32,
        }
    };

    let primary = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| to_rect(&m))
        .unwrap_or(fallback_primary);

    let monitors: Vec<MonitorRect> = window
        .available_monitors()
        .map(|list| list.iter().map(to_rect).collect())
        .unwrap_or_else(|_| vec![primary]);

    (monitors, primary)
}

fn reset_widget_position(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (monitors, primary) = collect_monitor_rects(&window);
    let height = window
        .outer_size()
        .ok()
        .and_then(|s| {
            window
                .scale_factor()
                .ok()
                .map(|sf| (f64::from(s.height) / sf).round() as i32)
        })
        .unwrap_or(INITIAL_WIDGET_HEIGHT as i32);

    let pos = resolve_safe_position(None, WIDGET_WIDTH as i32, height, &monitors, primary);
    let _ = window.set_position(LogicalPosition::new(f64::from(pos.x), f64::from(pos.y)));

    let state = app.state::<AppState>();
    if let Ok(mut inner) = state.inner.lock() {
        inner.store.set_position(pos);
    };
}

fn toggle_window_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<AppState>();
    let visible = window.is_visible().unwrap_or(false);

    if visible {
        state.user_hidden.store(true, Ordering::SeqCst);
        let _ = window.hide();
    } else {
        state.user_hidden.store(false, Ordering::SeqCst);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    rebuild_tray_menu(app);
}

fn apply_settings_update(app: &AppHandle, patch: SettingsPatch) -> StatePayload {
    let state = app.state::<AppState>();
    let pin_changed = patch.pin_mode.is_some();
    let auto_launch_changed = patch.auto_launch;

    let payload = {
        let mut inner = state.inner.lock().expect("state lock");
        inner.store.apply_patch(patch);
        build_state_payload(&inner)
    };

    if pin_changed {
        if let Some(window) = app.get_webview_window("main") {
            apply_pin_mode(&window, &payload.settings.pin_mode);
        }
    }
    if let Some(enabled) = auto_launch_changed {
        let _ = win32::set_auto_launch(enabled);
    }

    rebuild_tray_menu(app);
    emit_state(app, &payload);
    payload
}

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let state = app.state::<AppState>();
    let settings = state.inner.lock().expect("state lock").store.get();
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let packaged = !cfg!(debug_assertions);

    let toggle_label = if visible { "Hide Widget" } else { "Show Widget" };
    let toggle_item = MenuItem::with_id(app, "toggle", toggle_label, true, None::<&str>)?;
    let daily_item = MenuItem::with_id(app, "daily", "Today's Ayah", true, None::<&str>)?;
    let random_item = MenuItem::with_id(app, "random", "Random Ayah", true, None::<&str>)?;
    let copy_item = MenuItem::with_id(app, "copy", "Copy Current Ayah", true, None::<&str>)?;

    let mode_desktop = CheckMenuItem::with_id(
        app,
        "mode:desktop",
        "Stay on Desktop",
        true,
        settings.pin_mode == "desktop",
        None::<&str>,
    )?;
    let mode_top = CheckMenuItem::with_id(
        app,
        "mode:always-on-top",
        "Always on Top",
        true,
        settings.pin_mode == "always-on-top",
        None::<&str>,
    )?;
    let mode_normal = CheckMenuItem::with_id(
        app,
        "mode:normal",
        "Standard Window",
        true,
        settings.pin_mode == "normal",
        None::<&str>,
    )?;
    let mode_sub = Submenu::with_items(
        app,
        "Window Mode",
        true,
        &[&mode_desktop, &mode_top, &mode_normal],
    )?;

    let theme_light = CheckMenuItem::with_id(
        app,
        "theme:light",
        "Light — Alabaster",
        true,
        settings.theme == "light",
        None::<&str>,
    )?;
    let theme_dark = CheckMenuItem::with_id(
        app,
        "theme:dark",
        "Dark — Sanctuary",
        true,
        settings.theme == "dark",
        None::<&str>,
    )?;
    let theme_sub = Submenu::with_items(app, "Theme", true, &[&theme_light, &theme_dark])?;

    let size_sm = CheckMenuItem::with_id(
        app,
        "size:sm",
        "Compact",
        true,
        settings.font_size == "sm",
        None::<&str>,
    )?;
    let size_md = CheckMenuItem::with_id(
        app,
        "size:md",
        "Standard",
        true,
        settings.font_size == "md",
        None::<&str>,
    )?;
    let size_lg = CheckMenuItem::with_id(
        app,
        "size:lg",
        "Large",
        true,
        settings.font_size == "lg",
        None::<&str>,
    )?;
    let size_sub = Submenu::with_items(app, "Text Size", true, &[&size_sm, &size_md, &size_lg])?;

    let bangla_item = CheckMenuItem::with_id(
        app,
        "toggle-bangla",
        "Show Bangla Translation",
        true,
        settings.show_translation,
        None::<&str>,
    )?;
    let reset_pos_item =
        MenuItem::with_id(app, "reset-position", "Reset Position", true, None::<&str>)?;

    let startup_label = if packaged {
        "Launch at Windows Startup"
    } else {
        "Launch at Startup (Release Build Only)"
    };
    let startup_item = CheckMenuItem::with_id(
        app,
        "toggle-startup",
        startup_label,
        packaged,
        if packaged {
            win32::is_auto_launch_enabled() || settings.auto_launch
        } else {
            settings.auto_launch
        },
        None::<&str>,
    )?;

    let quit_item = MenuItem::with_id(app, "quit", "Quit Quran Widget", true, None::<&str>)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let sep4 = PredefinedMenuItem::separator(app)?;

    Menu::with_items(
        app,
        &[
            &toggle_item,
            &sep1,
            &daily_item,
            &random_item,
            &copy_item,
            &sep2,
            &mode_sub,
            &theme_sub,
            &size_sub,
            &bangla_item,
            &reset_pos_item,
            &sep3,
            &startup_item,
            &sep4,
            &quit_item,
        ],
    )
}

fn rebuild_tray_menu(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let icon = Image::from_bytes(TRAY_ICON_PNG)?;
    let menu = build_tray_menu(app)?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Quran Widget — Click to show or hide")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window_visibility(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            let state = app.state::<AppState>();

            match id {
                "toggle" => toggle_window_visibility(app),
                "daily" => {
                    let payload = {
                        let mut inner = state.inner.lock().expect("state lock");
                        let daily = get_daily_ayah_index(inner.quran.len(), today_local());
                        set_current_ayah(&mut inner, daily)
                    };
                    emit_state(app, &payload);
                    if let Some(win) = app.get_webview_window("main") {
                        if !win.is_visible().unwrap_or(false) {
                            toggle_window_visibility(app);
                        }
                    }
                }
                "random" => {
                    let payload = {
                        let mut inner = state.inner.lock().expect("state lock");
                        let next = get_random_ayah_index(inner.quran.len(), inner.current_index);
                        set_current_ayah(&mut inner, next)
                    };
                    emit_state(app, &payload);
                }
                "copy" => {
                    let text = {
                        let inner = state.inner.lock().expect("state lock");
                        let show = inner.store.get().show_translation;
                        format_ayah_for_clipboard(inner.quran.get(inner.current_index), show)
                    };
                    if let Ok(mut cb) = arboard::Clipboard::new() {
                        let _ = cb.set_text(text);
                    }
                }
                "mode:desktop" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            pin_mode: Some("desktop".into()),
                            ..Default::default()
                        },
                    );
                }
                "mode:always-on-top" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            pin_mode: Some("always-on-top".into()),
                            ..Default::default()
                        },
                    );
                }
                "mode:normal" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            pin_mode: Some("normal".into()),
                            ..Default::default()
                        },
                    );
                }
                "theme:light" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            theme: Some("light".into()),
                            ..Default::default()
                        },
                    );
                }
                "theme:dark" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            theme: Some("dark".into()),
                            ..Default::default()
                        },
                    );
                }
                "size:sm" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            font_size: Some("sm".into()),
                            ..Default::default()
                        },
                    );
                }
                "size:md" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            font_size: Some("md".into()),
                            ..Default::default()
                        },
                    );
                }
                "size:lg" => {
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            font_size: Some("lg".into()),
                            ..Default::default()
                        },
                    );
                }
                "toggle-bangla" => {
                    let cur = state.inner.lock().expect("state lock").store.get().show_translation;
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            show_translation: Some(!cur),
                            ..Default::default()
                        },
                    );
                }
                "reset-position" => reset_widget_position(app),
                "toggle-startup" => {
                    let cur = state.inner.lock().expect("state lock").store.get().auto_launch;
                    apply_settings_update(
                        app,
                        SettingsPatch {
                            auto_launch: Some(!cur),
                            ..Default::default()
                        },
                    );
                }
                "quit" => {
                    state.is_quitting.store(true, Ordering::SeqCst);
                    app.exit(0);
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}

fn spawn_midnight_refresh(app: AppHandle) {
    std::thread::spawn(move || loop {
        let now = Local::now();
        let tomorrow = now.date_naive() + chrono::Duration::days(1);
        let next_midnight_naive = tomorrow.and_time(NaiveTime::from_hms_opt(0, 0, 2).unwrap());
        let wait_secs = Local
            .from_local_datetime(&next_midnight_naive)
            .earliest()
            .map(|dt| (dt - now).num_seconds().max(5) as u64)
            .unwrap_or(3600);

        std::thread::sleep(Duration::from_secs(wait_secs));

        let state = app.state::<AppState>();
        if state.is_quitting.load(Ordering::SeqCst) {
            break;
        }
        let payload = {
            let mut inner = state.inner.lock().expect("state lock");
            let daily = get_daily_ayah_index(inner.quran.len(), today_local());
            set_current_ayah(&mut inner, daily)
        };
        emit_state(&app, &payload);
    });
}

// ---------------------------------------------------------------------------
// Tauri IPC Commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    let inner = state.inner.lock().expect("state lock");
    BootstrapPayload {
        state: build_state_payload(&inner),
        surahs: inner.quran.surahs.clone(),
    }
}

#[tauri::command]
fn navigate(action: String, state: State<'_, AppState>) -> StatePayload {
    let mut inner = state.inner.lock().expect("state lock");
    let target = match action.as_str() {
        "prev" => step_ayah_index(inner.current_index, -1, inner.quran.len()),
        "next" => step_ayah_index(inner.current_index, 1, inner.quran.len()),
        "random" => get_random_ayah_index(inner.quran.len(), inner.current_index),
        "daily" => get_daily_ayah_index(inner.quran.len(), today_local()),
        _ => inner.current_index,
    };
    set_current_ayah(&mut inner, target)
}

#[tauri::command]
fn select_surah_ayah(
    surah_number: usize,
    ayah_number: usize,
    state: State<'_, AppState>,
) -> StatePayload {
    let mut inner = state.inner.lock().expect("state lock");
    let target = inner.quran.find_ayah_index(surah_number, ayah_number);
    set_current_ayah(&mut inner, target)
}

#[tauri::command]
fn select_index(index: usize, state: State<'_, AppState>) -> StatePayload {
    let mut inner = state.inner.lock().expect("state lock");
    set_current_ayah(&mut inner, index)
}

#[tauri::command]
fn toggle_bookmark(index: Option<usize>, state: State<'_, AppState>) -> BookmarkToggleResponse {
    let mut inner = state.inner.lock().expect("state lock");
    let target = index.unwrap_or(inner.current_index);
    let (bookmarks, bookmarked) = inner.store.toggle_bookmark(target);
    let payload = build_state_payload(&inner);
    BookmarkToggleResponse {
        bookmarks,
        bookmarked,
        state: payload,
    }
}

#[tauri::command]
fn get_bookmarks(state: State<'_, AppState>) -> Vec<Ayah> {
    let inner = state.inner.lock().expect("state lock");
    inner
        .store
        .get()
        .bookmarks
        .iter()
        .filter_map(|&idx| inner.quran.ayats.get(idx).cloned())
        .collect()
}

#[tauri::command]
fn update_settings(patch: SettingsPatch, app: AppHandle) -> StatePayload {
    apply_settings_update(&app, patch)
}

#[tauri::command]
fn copy_ayah(index: Option<usize>, state: State<'_, AppState>) -> bool {
    let formatted = {
        let inner = state.inner.lock().expect("state lock");
        let target = index.unwrap_or(inner.current_index);
        let show = inner.store.get().show_translation;
        format_ayah_for_clipboard(inner.quran.get(target), show)
    };
    arboard::Clipboard::new()
        .and_then(|mut cb| cb.set_text(formatted))
        .is_ok()
}

#[tauri::command]
fn set_height(height: f64, window: WebviewWindow) {
    if !height.is_finite() {
        return;
    }

    let max_height = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor().max(0.5);
            let wa_h = f64::from(m.work_area().size.height) / scale;
            (wa_h * 0.82).floor().max(360.0)
        })
        .unwrap_or(720.0);

    let clamped = height.ceil().clamp(MIN_WIDGET_HEIGHT, max_height);
    let current_h = window
        .inner_size()
        .ok()
        .and_then(|s| window.scale_factor().ok().map(|sf| f64::from(s.height) / sf.max(0.5)))
        .unwrap_or(0.0);

    if (current_h - clamped).abs() >= 2.0 {
        let _ = window.set_size(LogicalSize::new(WIDGET_WIDTH, clamped));
    }
}

#[tauri::command]
fn hide_widget(app: AppHandle) {
    let state = app.state::<AppState>();
    state.user_hidden.store(true, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    rebuild_tray_menu(&app);
}

#[tauri::command]
fn reset_position(app: AppHandle) {
    reset_widget_position(&app);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let state = app.state::<AppState>();
                state.user_hidden.store(false, Ordering::SeqCst);
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                rebuild_tray_menu(app);
            }
        }))
        .setup(|app| {
            let quran = QuranDataset::load_embedded()
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;

            let config_dir = app.path().app_config_dir()?;
            let mut store = SettingsStore::open(config_dir.join("settings.json"), quran.len());

            // Start on today's Daily Ayah on a new calendar day, or restore the user's verse within the same day
            let saved = store.get();
            let today_key = format_date_key(today_local());
            let current_index = if saved.last_date.as_deref() == Some(today_key.as_str()) {
                saved
                    .last_index
                    .unwrap_or_else(|| get_daily_ayah_index(quran.len(), today_local()))
            } else {
                let daily = get_daily_ayah_index(quran.len(), today_local());
                store.set_last_verse(today_key, daily);
                daily
            };

            let initial_settings = store.get();
            let _ = win32::set_auto_launch(initial_settings.auto_launch);

            app.manage(AppState {
                inner: Mutex::new(InnerState {
                    quran,
                    store,
                    current_index,
                }),
                user_hidden: AtomicBool::new(false),
                is_quitting: AtomicBool::new(false),
                move_seq: AtomicU64::new(0),
            });

            setup_tray(app.handle())?;

            let window = if let Some(existing) = app.get_webview_window("main") {
                existing
            } else {
                let win_cfg = app
                    .config()
                    .app
                    .windows
                    .iter()
                    .find(|w| w.label == "main")
                    .cloned();
                if let Some(ref cfg) = win_cfg {
                    tauri::WebviewWindowBuilder::from_config(app.handle(), cfg)?.build()?
                } else {
                    tauri::WebviewWindowBuilder::new(
                        app.handle(),
                        "main",
                        tauri::WebviewUrl::default(),
                    )
                    .inner_size(WIDGET_WIDTH, INITIAL_WIDGET_HEIGHT)
                    .decorations(false)
                    .transparent(true)
                    .resizable(false)
                    .maximizable(false)
                    .minimizable(false)
                    .shadow(false)
                    .skip_taskbar(true)
                    .focused(false)
                    .visible(false)
                    .build()?
                }
            };

            let (monitors, primary) = collect_monitor_rects(&window);
            let safe_pos = resolve_safe_position(
                initial_settings.position,
                WIDGET_WIDTH as i32,
                INITIAL_WIDGET_HEIGHT as i32,
                &monitors,
                primary,
            );
            let _ = window.set_position(LogicalPosition::new(
                f64::from(safe_pos.x),
                f64::from(safe_pos.y),
            ));
            apply_pin_mode(&window, &initial_settings.pin_mode);

            // Call Tauri's `window.show()` so WebView2 sets controller.SetIsVisible(true);
            // combined with `focus: false`, it reveals cleanly without stealing focus.
            let _ = window.show();
            rebuild_tray_menu(app.handle());

            // Attach window lifecycle handlers
            let handle = app.handle().clone();
            let win_clone = window.clone();
            window.on_window_event(move |event| match event {
                WindowEvent::Moved(phys_pos) => {
                    let scale = win_clone.scale_factor().unwrap_or(1.0).max(0.5);
                    let pos = Position {
                        x: (f64::from(phys_pos.x) / scale).round() as i32,
                        y: (f64::from(phys_pos.y) / scale).round() as i32,
                    };
                    let state = handle.state::<AppState>();
                    let seq = state.move_seq.fetch_add(1, Ordering::SeqCst) + 1;
                    let h = handle.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(250));
                        let st = h.state::<AppState>();
                        if st.move_seq.load(Ordering::SeqCst) == seq {
                            if let Ok(mut inner) = st.inner.lock() {
                                inner.store.set_position(pos);
                            }
                        }
                    });
                }
                WindowEvent::Resized(_) => {
                    let state = handle.state::<AppState>();
                    if !state.user_hidden.load(Ordering::SeqCst)
                        && !state.is_quitting.load(Ordering::SeqCst)
                        && win_clone.is_minimized().unwrap_or(false)
                    {
                        let is_desktop = state
                            .inner
                            .lock()
                            .map(|i| i.store.get().pin_mode == "desktop")
                            .unwrap_or(false);
                        if is_desktop {
                            let w = win_clone.clone();
                            let h = handle.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(Duration::from_millis(120));
                                let st = h.state::<AppState>();
                                if !st.user_hidden.load(Ordering::SeqCst)
                                    && !st.is_quitting.load(Ordering::SeqCst)
                                {
                                    let _ = w.unminimize();
                                    let _ = w.show();
                                    if let Some(hwnd) = get_hwnd(&w) {
                                        win32::show_no_activate(hwnd);
                                    }
                                }
                            });
                        }
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    let state = handle.state::<AppState>();
                    if !state.is_quitting.load(Ordering::SeqCst) {
                        api.prevent_close();
                        state.user_hidden.store(true, Ordering::SeqCst);
                        let _ = win_clone.hide();
                        rebuild_tray_menu(&handle);
                    }
                }
                _ => {}
            });

            spawn_midnight_refresh(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            navigate,
            select_surah_ayah,
            select_index,
            toggle_bookmark,
            get_bookmarks,
            update_settings,
            copy_ayah,
            set_height,
            hide_widget,
            reset_position,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Quran Widget");
}
