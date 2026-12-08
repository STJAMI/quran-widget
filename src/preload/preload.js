/**
 * Secure preload bridge.
 * Exposes a minimal, explicit API to the renderer while keeping
 * contextIsolation enabled and nodeIntegration disabled.
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("quranWidget", {
  getBootstrap: () => ipcRenderer.invoke("widget:get-bootstrap"),
  navigate: (action) => ipcRenderer.invoke("widget:navigate", action),
  selectSurahAyah: (surahNumber, ayahNumber) =>
    ipcRenderer.invoke("widget:select-surah-ayah", { surahNumber, ayahNumber }),
  selectIndex: (index) => ipcRenderer.invoke("widget:select-index", index),
  toggleBookmark: (index) => ipcRenderer.invoke("widget:toggle-bookmark", index),
  getBookmarks: () => ipcRenderer.invoke("widget:get-bookmarks"),
  updateSettings: (patch) => ipcRenderer.invoke("widget:update-settings", patch),
  copyAyah: (index) => ipcRenderer.invoke("widget:copy-ayah", index),
  setHeight: (height) => ipcRenderer.send("widget:set-height", height),
  hide: () => ipcRenderer.send("widget:hide"),
  resetPosition: () => ipcRenderer.send("widget:reset-position"),
  onStateChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("widget:state-changed", listener);
    return () => ipcRenderer.removeListener("widget:state-changed", listener);
  },
});
