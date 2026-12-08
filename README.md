# Quran Widget

A lightweight, completely offline Windows desktop widget that displays daily Quran verses in Indo-Pak Arabic script alongside their Bangla (Bengali) translation.

<p align="center">
  <img src="docs/preview-light.png" alt="Quran Widget Light Theme (Alabaster)" width="420" />
  &nbsp;&nbsp;
  <img src="docs/preview-dark.png" alt="Quran Widget Dark Theme with Surah Picker" width="420" />
</p>

---

## Features

- **100% Offline Complete Quran** — Bundles all **6,236 ayahs across 114 surahs** with custom Indo-Pak Arabic (`AlQuran`) and dual-script **Shurjo Studio v1.2.0** (Bangla + Latin) typography.
- **True Daily Ayah Rotation** — Deterministic daily cycle covering every single verse of the Quran across 17+ years without repeating, plus automatic midnight refresh.
- **Dual Manuscript Themes** — Switch instantly between **Light (Alabaster & Mosque Emerald)** and **Dark (Night Sanctuary & Burnished Gold)**.
- **Surah & Ayah Explorer** — Search all 114 surahs by name or number and jump directly to any ayah.
- **Bookmarks & Clipboard Copy** — Save favorite verses locally and copy Arabic, Bangla, and reference citations in one click.
- **System Tray & Window Controls** — Lives cleanly in the Windows system tray with quick toggles for:
  - **Stay on Desktop**, **Always on Top**, or **Standard Window**
  - **Compact / Standard / Large** text sizing
  - **Bangla translation** visibility
  - **Launch at Windows Startup** (packaged builds only)
- **Multi-Monitor Safe Persistence** — Remembers your dragged widget position, theme, bookmarks, and preferences while automatically recovering if an external display is disconnected.
- **Hardened Electron Architecture** — `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict Content Security Policy, and single-instance enforcement.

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
│   ├── data/ayats.json              # Full Quran dataset (6,236 ayahs, 114 surahs)
│   ├── fonts/                       # Bundled AlQuran (Indo-Pak) & Shurjo Studio v1.2.0 (Bangla + Latin) fonts
│   └── icons/                       # Multi-resolution .ico, .png, and tray icon
├── scripts/
│   └── generate-icons.js            # Procedural vector-to-PNG/ICO icon generator
├── src/
│   ├── main/
│   │   ├── main.js                  # Electron main process, tray, IPC, window management
│   │   └── store.js                 # Atomic JSON settings persistence & display bounds
│   ├── preload/
│   │   └── preload.js               # Context-isolated IPC bridge
│   ├── renderer/
│   │   ├── index.html               # Widget markup with strict CSP
│   │   ├── styles.css               # Dual theme tokens, typography & layout
│   │   └── renderer.js              # Interactive UI, picker, bookmarks & auto-height
│   └── shared/
│       └── quran.js                 # Pure Quran indexing, daily rotation & formatting
└── tests/
    ├── quran.test.js                # Dataset & daily rotation unit tests
    └── store.test.js                # Persistence & multi-monitor clamping tests
```

---

## Getting Started

### Prerequisites

- **Windows 10 / 11**
- **Node.js 18+** (tested on Node 24)

### Run Locally

```bash
npm install
npm start
```

> **Note for npm 12+:** If npm blocks Electron's postinstall script due to `allowScripts`, approve or run `node node_modules/electron/install.js` once to download the Electron runtime binary.

### Run Unit Tests

```bash
npm test
```

### Build Windows Installer (NSIS `.exe`)

```bash
npm run build
```

The installer will be generated in `dist/Quran-Widget-Setup-2.1.0.exe`.

---

## License

MIT © [Subhe Tahsin Jami](https://github.com/STJAMI)
