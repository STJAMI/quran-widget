# Quran Widget

An ultra-lightweight, completely offline Windows desktop widget built with **Rust & Tauri v2**, displaying daily Quran verses in Indo-Pak Arabic script alongside their Bangla (Bengali) translation.

<p align="center">
  <img src="docs/preview-light.png" alt="Quran Widget Light Theme (Alabaster)" width="420" />
  &nbsp;&nbsp;
  <img src="docs/preview-dark.png" alt="Quran Widget Dark Theme with Surah Picker" width="420" />
</p>

---

## Why Rust + Tauri v2? (v3.0.0 vs v2.1.0 Electron)

| Metric | v2.1.0 (Electron) | v3.0.0 (Rust + Tauri v2) | Improvement |
| --- | --- | --- | --- |
| **Windows Installer (`.exe`)** | 88.3 MB | **2.54 MB** | **~35× smaller** |
| **Installed App Footprint** | ~280 MB | **4.68 MB** (single `.exe`) | **~60× smaller** |
| **Embedded Quran Dataset** | 4.00 MB raw JSON | **739.8 KB** compile-time gzip | **5.4× smaller** |
| **Native Backend** | Node.js + V8 | Compiled Rust + native Win32 (`windows-sys`) | Zero Node/Chromium runtime bloat |

---

## Features

- **100% Offline Complete Quran** — Compresses and embeds all **6,236 ayahs across 114 surahs** directly inside the native binary (`build.rs`), paired with bundled Indo-Pak Arabic (`AlQuran`) and dual-script **Shurjo Studio v1.2.0** (Bangla + Latin) fonts.
- **True Daily Ayah Rotation** — Deterministic coprime daily bijection covering every single verse of the Quran across 17+ years without repeating, plus automatic local-midnight refresh.
- **Dual Manuscript Themes** — Switch instantly between **Light (Alabaster & Mosque Emerald)** and **Dark (Night Sanctuary & Burnished Gold)**.
- **Surah & Ayah Explorer** — Search all 114 surahs by name or number and jump directly to any ayah.
- **Bookmarks & Clipboard Copy** — Save favorite verses locally and copy Arabic, Bangla, and reference citations in one click via native clipboard access.
- **System Tray & Native Win32 Controls** — Lives cleanly in the Windows system tray with native `WS_EX_TOOLWINDOW` taskbar hiding, focus-free desktop restoration (`SW_SHOWNOACTIVATE`), and quick toggles for:
  - **Stay on Desktop**, **Always on Top**, or **Standard Window**
  - **Compact / Standard / Large** text sizing
  - **Bangla translation** visibility
  - **Launch at Windows Startup** (native `HKCU\...\Run` registry integration, release builds only)
- **Multi-Monitor Safe Persistence** — Atomically persists your dragged widget position, theme, bookmarks, and preferences while automatically recovering if an external display is disconnected.
- **Single-Instance & Strict CSP** — Prevents duplicate instances and locks down the WebView2 sandbox.

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `←` / `→` | Previous / Next ayah |
| `R` | Random ayah |
| `D` | Return to today's daily ayah |
| `C` | Copy current verse to clipboard |
| `B` | Save / remove bookmark |
| `T` | Toggle Light / Dark theme |
| `S` or `/` | Open Surah & Ayah picker |
| `Esc` | Close drawer or hide widget to tray |

---

## Project Structure

```text
quran-widget/
├── assets/
│   ├── data/ayats.json              # Full Quran source dataset (6,236 ayahs, 114 surahs)
│   └── icons/                       # Multi-resolution .ico, .png, and tray icon
├── docs/                            # Light & Dark preview screenshots
├── scripts/
│   └── generate-icons.js            # Procedural vector-to-PNG/ICO icon generator
├── src-tauri/
│   ├── Cargo.toml                   # Rust + Tauri v2 crate manifest
│   ├── build.rs                     # Compile-time gzip compression of ayats.json
│   ├── tauri.conf.json              # Tauri v2 window, CSP & NSIS bundle config
│   ├── capabilities/default.json    # Minimal window & event permissions
│   └── src/
│       ├── main.rs                  # Windows GUI entry point
│       ├── lib.rs                   # Tauri IPC commands, System Tray, midnight refresh
│       ├── quran.rs                 # Embedded dataset loader, daily bijection & unit tests
│       ├── store.rs                 # Atomic settings store, display clamping & unit tests
│       └── win32.rs                 # Native Win32 taskbar, no-activate show & startup registry
└── ui/
    ├── index.html                   # Widget markup
    ├── styles.css                   # Dual theme tokens, AlQuran & Shurjo Studio typography
    ├── renderer.js                  # Interactive UI controller wired to Tauri v2 IPC
    └── fonts/                       # Bundled AlQuran (Indo-Pak) & Shurjo Studio v1.2.0 WOFF2
```

---

## Getting Started

### Prerequisites

- **Windows 10 / 11** (Edge WebView2 Runtime is built into Windows 11 and modern Windows 10)
- **Rust** (`rustup` / `cargo` with `x86_64-pc-windows-msvc`)
- **Node.js 18+** (only for `@tauri-apps/cli` dev/build commands)

### Run Locally

```bash
npm install
npm run dev
```

### Run Rust Unit Tests

```bash
npm test
# or: cargo test --manifest-path src-tauri/Cargo.toml
```

### Build Production Windows Installer (NSIS `.exe`)

```bash
npm run build
```

Outputs:
- Standalone binary: `src-tauri/target/release/quran-widget.exe` (~4.68 MB)
- NSIS installer: `src-tauri/target/release/bundle/nsis/Quran Widget_3.0.0_x64-setup.exe` (~2.54 MB)

---

## License

MIT © [Subhe Tahsin Jami](https://github.com/STJAMI)
