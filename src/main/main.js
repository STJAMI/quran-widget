/**
 * Quran Widget — Electron Main Process
 * Manages the frameless desktop widget window, system tray, native auto-launch,
 * midnight daily refresh, and secure IPC communication.
 */
const fs = require("fs");
const path = require("path");
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  ipcMain,
  nativeImage,
  screen,
} = require("electron");

const {
  buildQuranIndex,
  findAyahIndex,
  formatAyahForClipboard,
  getDailyAyahIndex,
  getDateKey,
  getRandomAyahIndex,
  stepAyahIndex,
} = require("../shared/quran");
const { SettingsStore, resolveSafePosition } = require("./store");

const APP_ID = "com.stjami.quranwidget";
const WIDGET_WIDTH = 448; // 420px visual card + 14px outer shadow margin on each side
const MIN_WIDGET_HEIGHT = 180;
const INITIAL_WIDGET_HEIGHT = 310;

let mainWindow = null;
let tray = null;
let store = null;
let quran = null;
let currentIndex = 0;
let isQuitting = false;
let userHidden = false;
let moveDebounceTimer = null;
let midnightTimer = null;

// Single-instance guarantee: focus existing widget if user launches a second copy
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      userHidden = false;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      rebuildTrayMenu();
    }
  });
}

function getAssetPath(...segments) {
  return path.join(__dirname, "..", "..", "assets", ...segments);
}

function loadQuranDataset() {
  const dataPath = getAssetPath("data", "ayats.json");
  const raw = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  return buildQuranIndex(raw);
}

function getTodayDailyIndex() {
  return getDailyAyahIndex(quran.ayats.length, new Date());
}

function buildStatePayload() {
  const settings = store.getAll();
  const dailyIndex = getTodayDailyIndex();
  const ayah = quran.ayats[currentIndex] || quran.ayats[0];
  return {
    ayah,
    dailyIndex,
    isDaily: ayah.index === dailyIndex,
    bookmarked: settings.bookmarks.includes(ayah.index),
    settings,
    totalAyats: quran.ayats.length,
    isPackaged: app.isPackaged,
  };
}

function pushStateToRenderer() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("widget:state-changed", buildStatePayload());
  }
}

function setCurrentAyah(index) {
  const clamped = Math.min(Math.max(0, Number(index) || 0), quran.ayats.length - 1);
  currentIndex = clamped;
  store.update({
    lastDate: getDateKey(new Date()),
    lastIndex: currentIndex,
  });
  return buildStatePayload();
}

function applyPinMode(pinMode) {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (pinMode === "always-on-top") {
    mainWindow.setAlwaysOnTop(true, "floating");
    mainWindow.setSkipTaskbar(true);
  } else if (pinMode === "normal") {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setSkipTaskbar(false);
  } else {
    // "desktop" — calm desktop companion, hidden from taskbar
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setSkipTaskbar(true);
  }
}

function applyAutoLaunch(enabled) {
  // Never pollute Windows startup with electron.exe during local development
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      name: "Quran Widget",
    });
  } catch (err) {
    console.error("Failed to configure login item:", err);
  }
}

function resetWidgetPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [, height] = mainWindow.getSize();
  const primary = screen.getPrimaryDisplay();
  const pos = resolveSafePosition(null, WIDGET_WIDTH, height, screen.getAllDisplays(), primary);
  mainWindow.setPosition(pos.x, pos.y);
  store.update({ position: pos });
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    userHidden = true;
    mainWindow.hide();
  } else {
    userHidden = false;
    mainWindow.show();
    mainWindow.focus();
  }
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const settings = store.getAll();
  const visible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible();

  const contextMenu = Menu.buildFromTemplate([
    {
      label: visible ? "Hide Widget" : "Show Widget",
      click: () => toggleWindowVisibility(),
    },
    { type: "separator" },
    {
      label: "Today's Ayah",
      click: () => {
        setCurrentAyah(getTodayDailyIndex());
        pushStateToRenderer();
        if (mainWindow && !mainWindow.isVisible()) toggleWindowVisibility();
      },
    },
    {
      label: "Random Ayah",
      click: () => {
        setCurrentAyah(getRandomAyahIndex(quran.ayats.length, currentIndex));
        pushStateToRenderer();
      },
    },
    {
      label: "Copy Current Ayah",
      click: () => {
        const ayah = quran.ayats[currentIndex];
        clipboard.writeText(formatAyahForClipboard(ayah, settings.showTranslation));
      },
    },
    { type: "separator" },
    {
      label: "Window Mode",
      submenu: [
        {
          label: "Stay on Desktop",
          type: "radio",
          checked: settings.pinMode === "desktop",
          click: () => updateSettingsFromMain({ pinMode: "desktop" }),
        },
        {
          label: "Always on Top",
          type: "radio",
          checked: settings.pinMode === "always-on-top",
          click: () => updateSettingsFromMain({ pinMode: "always-on-top" }),
        },
        {
          label: "Standard Window",
          type: "radio",
          checked: settings.pinMode === "normal",
          click: () => updateSettingsFromMain({ pinMode: "normal" }),
        },
      ],
    },
    {
      label: "Theme",
      submenu: [
        {
          label: "Light — Alabaster",
          type: "radio",
          checked: settings.theme === "light",
          click: () => updateSettingsFromMain({ theme: "light" }),
        },
        {
          label: "Dark — Sanctuary",
          type: "radio",
          checked: settings.theme === "dark",
          click: () => updateSettingsFromMain({ theme: "dark" }),
        },
      ],
    },
    {
      label: "Text Size",
      submenu: [
        {
          label: "Compact",
          type: "radio",
          checked: settings.fontSize === "sm",
          click: () => updateSettingsFromMain({ fontSize: "sm" }),
        },
        {
          label: "Standard",
          type: "radio",
          checked: settings.fontSize === "md",
          click: () => updateSettingsFromMain({ fontSize: "md" }),
        },
        {
          label: "Large",
          type: "radio",
          checked: settings.fontSize === "lg",
          click: () => updateSettingsFromMain({ fontSize: "lg" }),
        },
      ],
    },
    {
      label: "Show Bangla Translation",
      type: "checkbox",
      checked: settings.showTranslation,
      click: (item) => updateSettingsFromMain({ showTranslation: item.checked }),
    },
    {
      label: "Reset Position",
      click: () => resetWidgetPosition(),
    },
    { type: "separator" },
    {
      label: app.isPackaged
        ? "Launch at Windows Startup"
        : "Launch at Startup (Packaged Build Only)",
      type: "checkbox",
      enabled: app.isPackaged,
      checked: settings.autoLaunch,
      click: (item) => updateSettingsFromMain({ autoLaunch: item.checked }),
    },
    { type: "separator" },
    {
      label: "Quit Quran Widget",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function updateSettingsFromMain(patch) {
  const updated = store.update(patch);
  if (Object.prototype.hasOwnProperty.call(patch, "pinMode")) {
    applyPinMode(updated.pinMode);
  }
  if (Object.prototype.hasOwnProperty.call(patch, "autoLaunch")) {
    applyAutoLaunch(updated.autoLaunch);
  }
  rebuildTrayMenu();
  pushStateToRenderer();
  return updated;
}

function createTray() {
  const iconPath = getAssetPath("icons", "tray.png");
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip("Quran Widget — Click to show or hide");
  tray.on("click", () => toggleWindowVisibility());
  rebuildTrayMenu();
}

function scheduleMidnightRefresh() {
  if (midnightTimer) clearTimeout(midnightTimer);
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    2,
    0
  );
  const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());

  midnightTimer = setTimeout(() => {
    setCurrentAyah(getTodayDailyIndex());
    pushStateToRenderer();
    scheduleMidnightRefresh();
  }, delay);
}

function createWindow() {
  const settings = store.getAll();
  const safePos = resolveSafePosition(
    settings.position,
    WIDGET_WIDTH,
    INITIAL_WIDGET_HEIGHT,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay()
  );

  mainWindow = new BrowserWindow({
    width: WIDGET_WIDTH,
    height: INITIAL_WIDGET_HEIGHT,
    x: safePos.x,
    y: safePos.y,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    skipTaskbar: settings.pinMode !== "normal",
    alwaysOnTop: settings.pinMode === "always-on-top",
    show: false,
    icon: getAssetPath("icons", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // Prevent navigation or opening external URLs inside the widget
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());

  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  mainWindow.once("ready-to-show", () => {
    applyPinMode(settings.pinMode);
    mainWindow.showInactive();
    rebuildTrayMenu();
  });

  // Counter Win+D minimization in "desktop" mode without stealing focus
  mainWindow.on("minimize", () => {
    const mode = store.getAll().pinMode;
    if (mode === "desktop" && !userHidden && !isQuitting) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !userHidden && !isQuitting) {
          mainWindow.restore();
          mainWindow.showInactive();
        }
      }, 120);
    }
  });

  // Persist dragged position (debounced)
  mainWindow.on("moved", () => {
    if (moveDebounceTimer) clearTimeout(moveDebounceTimer);
    moveDebounceTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const [x, y] = mainWindow.getPosition();
      store.update({ position: { x, y } });
    }, 250);
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      userHidden = true;
      mainWindow.hide();
      rebuildTrayMenu();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  ipcMain.handle("widget:get-bootstrap", () => ({
    ...buildStatePayload(),
    surahs: quran.surahs,
  }));

  ipcMain.handle("widget:navigate", (_event, action) => {
    if (action === "prev") {
      return setCurrentAyah(stepAyahIndex(currentIndex, -1, quran.ayats.length));
    }
    if (action === "next") {
      return setCurrentAyah(stepAyahIndex(currentIndex, 1, quran.ayats.length));
    }
    if (action === "random") {
      return setCurrentAyah(getRandomAyahIndex(quran.ayats.length, currentIndex));
    }
    if (action === "daily") {
      return setCurrentAyah(getTodayDailyIndex());
    }
    return buildStatePayload();
  });

  ipcMain.handle("widget:select-surah-ayah", (_event, payload) => {
    const surahNumber = payload && payload.surahNumber;
    const ayahNumber = payload && payload.ayahNumber;
    const target = findAyahIndex(quran.surahs, surahNumber, ayahNumber);
    return setCurrentAyah(target);
  });

  ipcMain.handle("widget:select-index", (_event, index) => setCurrentAyah(index));

  ipcMain.handle("widget:toggle-bookmark", (_event, index) => {
    const target = Number.isInteger(index) ? index : currentIndex;
    const result = store.toggleBookmark(target);
    return {
      ...result,
      state: buildStatePayload(),
    };
  });

  ipcMain.handle("widget:get-bookmarks", () => {
    const { bookmarks } = store.getAll();
    return bookmarks
      .map((idx) => quran.ayats[idx])
      .filter(Boolean)
      .map((a) => ({
        index: a.index,
        surahNumber: a.surahNumber,
        surah: a.surah,
        ayah: a.ayah,
        text: a.text,
        translation: a.translation,
      }));
  });

  ipcMain.handle("widget:update-settings", (_event, patch) => {
    updateSettingsFromMain(patch || {});
    return buildStatePayload();
  });

  ipcMain.handle("widget:copy-ayah", (_event, index) => {
    const target = Number.isInteger(index) ? index : currentIndex;
    const ayah = quran.ayats[target] || quran.ayats[currentIndex];
    const { showTranslation } = store.getAll();
    clipboard.writeText(formatAyahForClipboard(ayah, showTranslation));
    return true;
  });

  ipcMain.on("widget:set-height", (_event, rawHeight) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const numeric = Number(rawHeight);
    if (!Number.isFinite(numeric)) return;

    const bounds = mainWindow.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const maxHeight = Math.max(360, Math.floor(display.workArea.height * 0.82));
    const clampedHeight = Math.min(Math.max(MIN_WIDGET_HEIGHT, Math.ceil(numeric)), maxHeight);

    if (Math.abs(bounds.height - clampedHeight) >= 2) {
      mainWindow.setBounds({
        x: bounds.x,
        y: bounds.y,
        width: WIDGET_WIDTH,
        height: clampedHeight,
      });
    }
  });

  ipcMain.on("widget:hide", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    userHidden = true;
    mainWindow.hide();
    rebuildTrayMenu();
  });

  ipcMain.on("widget:reset-position", () => resetWidgetPosition());
}

app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_ID);
  }

  quran = loadQuranDataset();
  store = new SettingsStore(path.join(app.getPath("userData"), "settings.json"), quran.ayats.length);

  // Start on today's Daily Ayah on a fresh day, or restore the user's verse within the same day
  const saved = store.getAll();
  const todayKey = getDateKey(new Date());
  if (saved.lastDate === todayKey && Number.isInteger(saved.lastIndex)) {
    currentIndex = saved.lastIndex;
  } else {
    currentIndex = getTodayDailyIndex();
    store.update({ lastDate: todayKey, lastIndex: currentIndex });
  }

  // Sync native auto-launch setting when packaged
  applyAutoLaunch(saved.autoLaunch);

  registerIpcHandlers();
  createTray();
  createWindow();
  scheduleMidnightRefresh();

  // Keep widget within screen bounds if display configuration changes
  screen.on("display-removed", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bounds = mainWindow.getBounds();
    const safePos = resolveSafePosition(
      { x: bounds.x, y: bounds.y },
      bounds.width,
      bounds.height,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()
    );
    mainWindow.setPosition(safePos.x, safePos.y);
    store.update({ position: safePos });
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  if (midnightTimer) clearTimeout(midnightTimer);
  if (moveDebounceTimer) clearTimeout(moveDebounceTimer);
});

app.on("window-all-closed", () => {
  if (isQuitting && process.platform !== "darwin") {
    app.quit();
  }
});
