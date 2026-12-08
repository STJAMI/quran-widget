/**
 * Atomic JSON settings store + multi-monitor safe window position clamping.
 */
const fs = require("fs");
const path = require("path");

const VALID_THEMES = new Set(["light", "dark"]);
const VALID_PIN_MODES = new Set(["desktop", "always-on-top", "normal"]);
const VALID_FONT_SIZES = new Set(["sm", "md", "lg"]);

const DEFAULT_SETTINGS = Object.freeze({
  theme: "light",
  pinMode: "desktop",
  fontSize: "md",
  showTranslation: true,
  autoLaunch: false,
  position: null,
  bookmarks: [],
  lastDate: null,
  lastIndex: null,
});

function sanitizePosition(pos) {
  if (!pos || typeof pos !== "object") return null;
  const x = Number(pos.x);
  const y = Number(pos.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: Math.round(x), y: Math.round(y) };
}

function sanitizeBookmarks(list, totalCount) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const clean = [];
  for (const item of list) {
    const idx = Number.parseInt(item, 10);
    if (Number.isInteger(idx) && idx >= 0 && idx < totalCount && !seen.has(idx)) {
      seen.add(idx);
      clean.push(idx);
    }
  }
  return clean;
}

function sanitizeSettings(raw, totalCount = 6236) {
  const src = raw && typeof raw === "object" ? raw : {};
  const lastIndex =
    Number.isInteger(src.lastIndex) && src.lastIndex >= 0 && src.lastIndex < totalCount
      ? src.lastIndex
      : null;

  return {
    theme: VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme,
    pinMode: VALID_PIN_MODES.has(src.pinMode) ? src.pinMode : DEFAULT_SETTINGS.pinMode,
    fontSize: VALID_FONT_SIZES.has(src.fontSize) ? src.fontSize : DEFAULT_SETTINGS.fontSize,
    showTranslation:
      typeof src.showTranslation === "boolean"
        ? src.showTranslation
        : DEFAULT_SETTINGS.showTranslation,
    autoLaunch:
      typeof src.autoLaunch === "boolean" ? src.autoLaunch : DEFAULT_SETTINGS.autoLaunch,
    position: sanitizePosition(src.position),
    bookmarks: sanitizeBookmarks(src.bookmarks, totalCount),
    lastDate: typeof src.lastDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(src.lastDate)
      ? src.lastDate
      : null,
    lastIndex,
  };
}

/**
 * Ensures the widget position is visible on at least one active display.
 * Falls back to a tasteful top-right desktop corner margin on the primary display.
 */
function resolveSafePosition(savedPos, widgetWidth, widgetHeight, displays, primaryDisplay) {
  const primaryArea = (primaryDisplay && primaryDisplay.workArea) || {
    x: 0,
    y: 0,
    width: 1366,
    height: 768,
  };

  const fallback = {
    x: Math.max(primaryArea.x + 16, primaryArea.x + primaryArea.width - widgetWidth - 24),
    y: primaryArea.y + 24,
  };

  if (!savedPos) return fallback;

  const list = Array.isArray(displays) && displays.length > 0 ? displays : [{ workArea: primaryArea }];
  const visibleOnAny = list.some((d) => {
    const wa = d.workArea;
    const overlapX =
      Math.min(savedPos.x + widgetWidth, wa.x + wa.width) - Math.max(savedPos.x, wa.x);
    const overlapY =
      Math.min(savedPos.y + widgetHeight, wa.y + wa.height) - Math.max(savedPos.y, wa.y);
    return overlapX >= 100 && overlapY >= 48;
  });

  return visibleOnAny ? savedPos : fallback;
}

class SettingsStore {
  constructor(filePath, totalCount = 6236) {
    this.filePath = filePath;
    this.totalCount = totalCount;
    this.state = this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_SETTINGS, bookmarks: [] };
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      return sanitizeSettings(JSON.parse(raw), this.totalCount);
    } catch {
      return { ...DEFAULT_SETTINGS, bookmarks: [] };
    }
  }

  save() {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), "utf8");
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      console.error("Failed to persist settings:", err);
    }
  }

  getAll() {
    return {
      ...this.state,
      position: this.state.position ? { ...this.state.position } : null,
      bookmarks: [...this.state.bookmarks],
    };
  }

  update(patch) {
    this.state = sanitizeSettings({ ...this.state, ...patch }, this.totalCount);
    this.save();
    return this.getAll();
  }

  toggleBookmark(index) {
    const idx = Number.parseInt(index, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.totalCount) {
      return { bookmarks: [...this.state.bookmarks], bookmarked: false };
    }

    const exists = this.state.bookmarks.includes(idx);
    const next = exists
      ? this.state.bookmarks.filter((i) => i !== idx)
      : [idx, ...this.state.bookmarks];

    this.state = { ...this.state, bookmarks: next };
    this.save();
    return { bookmarks: [...next], bookmarked: !exists };
  }
}

module.exports = {
  DEFAULT_SETTINGS,
  SettingsStore,
  sanitizeSettings,
  resolveSafePosition,
};
