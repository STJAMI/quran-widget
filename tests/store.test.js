const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  DEFAULT_SETTINGS,
  SettingsStore,
  sanitizeSettings,
  resolveSafePosition,
} = require("../src/main/store");

function makeTempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quran-widget-test-"));
  return path.join(dir, "settings.json");
}

test("SettingsStore persists updates atomically and recovers from corrupt JSON", () => {
  const filePath = makeTempFile();
  const store = new SettingsStore(filePath, 6236);

  assert.equal(store.getAll().theme, DEFAULT_SETTINGS.theme);
  store.update({ theme: "dark", fontSize: "lg", pinMode: "always-on-top" });

  const reloaded = new SettingsStore(filePath, 6236);
  assert.equal(reloaded.getAll().theme, "dark");
  assert.equal(reloaded.getAll().fontSize, "lg");
  assert.equal(reloaded.getAll().pinMode, "always-on-top");

  // Simulate corrupt file recovery
  fs.writeFileSync(filePath, "{broken json", "utf8");
  const recovered = new SettingsStore(filePath, 6236);
  assert.equal(recovered.getAll().theme, "light");
});

test("SettingsStore toggles and deduplicates bookmarks safely", () => {
  const filePath = makeTempFile();
  const store = new SettingsStore(filePath, 6236);

  const added = store.toggleBookmark(254);
  assert.equal(added.bookmarked, true);
  assert.deepEqual(added.bookmarks, [254]);

  const addedSecond = store.toggleBookmark(0);
  assert.deepEqual(addedSecond.bookmarks, [0, 254]);

  const removed = store.toggleBookmark(254);
  assert.equal(removed.bookmarked, false);
  assert.deepEqual(removed.bookmarks, [0]);

  const invalid = store.toggleBookmark(99999);
  assert.equal(invalid.bookmarked, false);
  assert.deepEqual(invalid.bookmarks, [0]);
});

test("sanitizeSettings rejects unknown values cleanly", () => {
  const clean = sanitizeSettings({
    theme: "neon-purple",
    pinMode: "floating-invalid",
    fontSize: "xxl",
    bookmarks: [5, 5, -1, 7000, "12"],
    lastDate: "not-a-date",
    lastIndex: 99999,
  });

  assert.equal(clean.theme, "light");
  assert.equal(clean.pinMode, "desktop");
  assert.equal(clean.fontSize, "md");
  assert.deepEqual(clean.bookmarks, [5, 12]);
  assert.equal(clean.lastDate, null);
  assert.equal(clean.lastIndex, null);
});

test("resolveSafePosition keeps visible positions and rescues off-screen monitors", () => {
  const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const secondary = { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } };

  // Valid position on secondary display stays put
  const onSecond = resolveSafePosition({ x: 2100, y: 120 }, 448, 300, [primary, secondary], primary);
  assert.deepEqual(onSecond, { x: 2100, y: 120 });

  // Secondary display unplugged -> rescued to top-right of primary
  const rescued = resolveSafePosition({ x: 2100, y: 120 }, 448, 300, [primary], primary);
  assert.deepEqual(rescued, { x: 1920 - 448 - 24, y: 24 });

  // Null position -> default top-right corner
  const initial = resolveSafePosition(null, 448, 300, [primary], primary);
  assert.deepEqual(initial, { x: 1920 - 448 - 24, y: 24 });
});
