const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  buildQuranIndex,
  getDateKey,
  getDailyAyahIndex,
  stepAyahIndex,
  getRandomAyahIndex,
  findAyahIndex,
  formatAyahForClipboard,
} = require("../src/shared/quran");

const DATA_PATH = path.join(__dirname, "..", "assets", "data", "ayats.json");
const rawAyats = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
const dataset = buildQuranIndex(rawAyats);

test("ayats.json builds complete 114-surah, 6236-ayah index without missing fields", () => {
  assert.equal(dataset.ayats.length, 6236);
  assert.equal(dataset.surahs.length, 114);

  assert.equal(dataset.surahs[0].name, "Al-Fatihah");
  assert.equal(dataset.surahs[0].count, 7);
  assert.equal(dataset.surahs[1].name, "Al-Baqarah");
  assert.equal(dataset.surahs[1].count, 286);
  assert.equal(dataset.surahs[113].name, "An-Nas");
  assert.equal(dataset.surahs[113].count, 6);

  for (const ayah of dataset.ayats) {
    assert.ok(ayah.text.length > 0, `Missing Arabic at index ${ayah.index}`);
    assert.ok(ayah.translation.length > 0, `Missing Bangla at index ${ayah.index}`);
    assert.ok(ayah.surah.length > 0, `Missing Surah name at index ${ayah.index}`);
    assert.ok(ayah.ayah >= 1, `Invalid ayah number at index ${ayah.index}`);
  }
});

test("getDailyAyahIndex visits every single one of 6,236 verses without collision", () => {
  const seen = new Set();
  const base = Date.UTC(2025, 0, 1);

  for (let day = 0; day < 6236; day += 1) {
    const d = new Date(base + day * 86_400_000);
    const idx = getDailyAyahIndex(6236, d);
    assert.ok(idx >= 0 && idx < 6236);
    seen.add(idx);
  }

  assert.equal(seen.size, 6236);
});

test("getDailyAyahIndex is deterministic for the same local calendar day", () => {
  const morning = new Date(2026, 11, 8, 6, 15, 0);
  const night = new Date(2026, 11, 8, 23, 55, 0);
  assert.equal(getDailyAyahIndex(6236, morning), getDailyAyahIndex(6236, night));
  assert.equal(getDateKey(morning), "2026-12-08");
});

test("stepAyahIndex wraps cleanly across start and end of dataset", () => {
  assert.equal(stepAyahIndex(0, -1, 6236), 6235);
  assert.equal(stepAyahIndex(6235, 1, 6236), 0);
  assert.equal(stepAyahIndex(10, 1, 6236), 11);
  assert.equal(stepAyahIndex(10, -1, 6236), 9);
});

test("getRandomAyahIndex avoids repeating the excluded verse", () => {
  const idx = getRandomAyahIndex(6236, 42, () => 42 / 6236);
  assert.notEqual(idx, 42);
  assert.ok(idx >= 0 && idx < 6236);
});

test("findAyahIndex maps surah and ayah numbers accurately with clamping", () => {
  assert.equal(findAyahIndex(dataset.surahs, 1, 1), 0);
  assert.equal(findAyahIndex(dataset.surahs, 1, 7), 6);
  assert.equal(findAyahIndex(dataset.surahs, 1, 999), 6);
  assert.equal(findAyahIndex(dataset.surahs, 2, 1), 7);
  assert.equal(findAyahIndex(dataset.surahs, 114, 6), 6235);
});

test("formatAyahForClipboard formats with and without translation", () => {
  const first = dataset.ayats[0];
  const full = formatAyahForClipboard(first, true);
  assert.ok(full.includes(first.text));
  assert.ok(full.includes(first.translation));
  assert.ok(full.includes("Surah Al-Fatihah, Ayah 1 (1:1)"));

  const arabicOnly = formatAyahForClipboard(first, false);
  assert.ok(arabicOnly.includes(first.text));
  assert.ok(!arabicOnly.includes(first.translation));
});
