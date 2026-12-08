/**
 * Pure domain helpers for the Quran verse dataset (6,236 ayahs, 114 surahs).
 * Zero Electron/DOM dependencies so it is fast, deterministic, and unit-testable.
 */

const DAY_MS = 86_400_000;
const PREFERRED_STEP = 1979; // Prime and coprime to 6236 (= 4 * 1559)
const EPOCH_OFFSET = 17;

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function getCoprimeStep(totalCount) {
  if (totalCount <= 1) return 1;
  if (gcd(PREFERRED_STEP, totalCount) === 1) return PREFERRED_STEP;
  let candidate = Math.max(1, Math.floor(totalCount * 0.317));
  while (candidate < totalCount && gcd(candidate, totalCount) !== 1) {
    candidate += 1;
  }
  return candidate < totalCount ? candidate : 1;
}

/**
 * Normalizes raw ayats.json array into indexed verses and a 114-surah lookup table.
 */
function buildQuranIndex(rawAyats) {
  if (!Array.isArray(rawAyats) || rawAyats.length === 0) {
    throw new Error("Quran dataset is empty or invalid.");
  }

  const ayats = [];
  const surahs = [];
  let currentSurah = null;

  for (let i = 0; i < rawAyats.length; i += 1) {
    const raw = rawAyats[i];
    const surahName = String(raw.surah || "").trim();
    const ayahNumber = Number.parseInt(raw.ayah, 10) || 1;
    const text = String(raw.text || "").trim();
    const translation = String(raw.translation || "").trim();

    if (!currentSurah || currentSurah.name !== surahName) {
      currentSurah = {
        number: surahs.length + 1,
        name: surahName,
        startIndex: i,
        count: 0,
      };
      surahs.push(currentSurah);
    }

    currentSurah.count += 1;

    ayats.push({
      index: i,
      surahNumber: currentSurah.number,
      surah: surahName,
      ayah: ayahNumber,
      text,
      translation,
    });
  }

  return { ayats, surahs };
}

/**
 * Local calendar date key (YYYY-MM-DD).
 */
function getDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Deterministic bijection across all verses: every calendar day maps to a unique
 * verse across the full 6,236-verse Quran with zero repeats for 17+ years.
 */
function getDailyAyahIndex(totalCount, date = new Date()) {
  if (!Number.isInteger(totalCount) || totalCount <= 0) return 0;
  if (totalCount === 1) return 0;

  const utcMidnight = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const dayNumber = Math.floor(utcMidnight / DAY_MS);
  const step = getCoprimeStep(totalCount);
  const raw = (dayNumber * step + EPOCH_OFFSET) % totalCount;
  return raw < 0 ? raw + totalCount : raw;
}

/**
 * Wraps verse navigation cleanly across 0 .. totalCount - 1.
 */
function stepAyahIndex(currentIndex, delta, totalCount) {
  if (!Number.isInteger(totalCount) || totalCount <= 0) return 0;
  const safeCurrent = Number.isInteger(currentIndex) ? currentIndex : 0;
  const next = (safeCurrent + delta) % totalCount;
  return next < 0 ? next + totalCount : next;
}

/**
 * Selects a random verse index distinct from excludeIndex when possible.
 */
function getRandomAyahIndex(totalCount, excludeIndex = -1, rng = Math.random) {
  if (!Number.isInteger(totalCount) || totalCount <= 1) return 0;
  let candidate = Math.floor(rng() * totalCount);
  if (candidate === excludeIndex) {
    candidate = (candidate + 1) % totalCount;
  }
  return candidate;
}

/**
 * Resolves a (surahNumber 1..114, ayahNumber 1..N) pair to its global verse index.
 */
function findAyahIndex(surahs, surahNumber, ayahNumber = 1) {
  if (!Array.isArray(surahs) || surahs.length === 0) return 0;
  const clampedSurah = Math.min(Math.max(1, Number(surahNumber) || 1), surahs.length);
  const surah = surahs[clampedSurah - 1];
  const clampedAyah = Math.min(Math.max(1, Number(ayahNumber) || 1), surah.count);
  return surah.startIndex + (clampedAyah - 1);
}

/**
 * Formats an ayah cleanly for plain-text clipboard sharing.
 */
function formatAyahForClipboard(ayah, includeTranslation = true) {
  if (!ayah) return "";
  const lines = [ayah.text];
  if (includeTranslation && ayah.translation) {
    lines.push("", ayah.translation);
  }
  lines.push("", `— Surah ${ayah.surah}, Ayah ${ayah.ayah} (${ayah.surahNumber}:${ayah.ayah})`);
  return lines.join("\n");
}

module.exports = {
  buildQuranIndex,
  getDateKey,
  getDailyAyahIndex,
  stepAyahIndex,
  getRandomAyahIndex,
  findAyahIndex,
  formatAyahForClipboard,
};
