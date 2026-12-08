//! Pure domain model for the offline 6,236-verse / 114-surah Quran dataset.
//! The JSON dataset is gzip-compressed at compile time (`build.rs`) and embedded
//! inside the executable, reducing 4.0 MB of JSON down to ~850 KB.

use chrono::{Datelike, NaiveDate};
use flate2::read::GzDecoder;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::io::Read;

const PREFERRED_STEP: i64 = 1979; // Prime and coprime to 6236 (= 4 * 1559)
const EPOCH_OFFSET: i64 = 17;
const UNIX_EPOCH_CE_DAYS: i64 = 719_163; // 1970-01-01 in proleptic Gregorian CE days

static EMBEDDED_AYATS_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/ayats.json.gz"));

#[derive(Debug, Deserialize)]
struct RawAyah {
    surah: String,
    ayah: String,
    text: String,
    translation: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Ayah {
    pub index: usize,
    pub surah_number: usize,
    pub surah: String,
    pub ayah: usize,
    pub text: String,
    pub translation: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SurahMeta {
    pub number: usize,
    pub name: String,
    pub start_index: usize,
    pub count: usize,
}

#[derive(Debug, Clone)]
pub struct QuranDataset {
    pub ayats: Vec<Ayah>,
    pub surahs: Vec<SurahMeta>,
}

fn gcd(mut a: i64, mut b: i64) -> i64 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

fn get_coprime_step(total_count: i64) -> i64 {
    if total_count <= 1 {
        return 1;
    }
    if gcd(PREFERRED_STEP, total_count) == 1 {
        return PREFERRED_STEP;
    }
    let mut candidate = ((total_count as f64 * 0.317).floor() as i64).max(1);
    while candidate < total_count && gcd(candidate, total_count) != 1 {
        candidate += 1;
    }
    if candidate < total_count {
        candidate
    } else {
        1
    }
}

impl QuranDataset {
    /// Decompresses and indexes the embedded Quran dataset.
    pub fn load_embedded() -> Result<Self, String> {
        let mut decoder = GzDecoder::new(EMBEDDED_AYATS_GZ);
        let mut json_str = String::with_capacity(4_100_000);
        decoder
            .read_to_string(&mut json_str)
            .map_err(|e| format!("Failed to decompress Quran dataset: {e}"))?;

        let raw: Vec<RawAyah> = serde_json::from_str(&json_str)
            .map_err(|e| format!("Failed to parse Quran dataset: {e}"))?;

        if raw.is_empty() {
            return Err("Quran dataset is empty".to_string());
        }

        let mut ayats = Vec::with_capacity(raw.len());
        let mut surahs: Vec<SurahMeta> = Vec::with_capacity(114);

        for (i, item) in raw.into_iter().enumerate() {
            let surah_name = item.surah.trim().to_string();
            let ayah_number = item.ayah.trim().parse::<usize>().unwrap_or(1).max(1);
            let text = item.text.trim().to_string();
            let translation = item.translation.trim().to_string();

            let is_new_surah = surahs
                .last()
                .map(|last| last.name != surah_name)
                .unwrap_or(true);

            if is_new_surah {
                surahs.push(SurahMeta {
                    number: surahs.len() + 1,
                    name: surah_name.clone(),
                    start_index: i,
                    count: 0,
                });
            }

            let current_surah = surahs.last_mut().expect("surah just pushed");
            current_surah.count += 1;
            let surah_number = current_surah.number;

            ayats.push(Ayah {
                index: i,
                surah_number,
                surah: surah_name,
                ayah: ayah_number,
                text,
                translation,
            });
        }

        Ok(Self { ayats, surahs })
    }

    pub fn len(&self) -> usize {
        self.ayats.len()
    }

    pub fn get(&self, index: usize) -> &Ayah {
        let clamped = index.min(self.ayats.len().saturating_sub(1));
        &self.ayats[clamped]
    }

    pub fn find_ayah_index(&self, surah_number: usize, ayah_number: usize) -> usize {
        if self.surahs.is_empty() {
            return 0;
        }
        let clamped_surah = surah_number.clamp(1, self.surahs.len());
        let surah = &self.surahs[clamped_surah - 1];
        let clamped_ayah = ayah_number.clamp(1, surah.count);
        surah.start_index + (clamped_ayah - 1)
    }
}

pub fn format_date_key(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

/// Deterministic bijection across all verses: every calendar day maps to a unique
/// verse across the full 6,236-verse Quran with zero repeats for 17+ years.
pub fn get_daily_ayah_index(total_count: usize, date: NaiveDate) -> usize {
    if total_count <= 1 {
        return 0;
    }
    let total = total_count as i64;
    let day_number = i64::from(date.num_days_from_ce()) - UNIX_EPOCH_CE_DAYS;
    let step = get_coprime_step(total);
    let idx = (day_number.saturating_mul(step) + EPOCH_OFFSET).rem_euclid(total);
    idx as usize
}

pub fn step_ayah_index(current_index: usize, delta: isize, total_count: usize) -> usize {
    if total_count == 0 {
        return 0;
    }
    let cur = (current_index % total_count) as isize;
    let total = total_count as isize;
    (cur + delta).rem_euclid(total) as usize
}

pub fn get_random_ayah_index(total_count: usize, exclude_index: usize) -> usize {
    if total_count <= 1 {
        return 0;
    }
    let mut rng = rand::thread_rng();
    let candidate = rng.gen_range(0..total_count);
    if candidate == exclude_index {
        (candidate + 1) % total_count
    } else {
        candidate
    }
}

pub fn format_ayah_for_clipboard(ayah: &Ayah, include_translation: bool) -> String {
    if include_translation && !ayah.translation.is_empty() {
        format!(
            "{}\n\n{}\n\n— Surah {}, Ayah {} ({}:{})",
            ayah.text, ayah.translation, ayah.surah, ayah.ayah, ayah.surah_number, ayah.ayah
        )
    } else {
        format!(
            "{}\n\n— Surah {}, Ayah {} ({}:{})",
            ayah.text, ayah.surah, ayah.ayah, ayah.surah_number, ayah.ayah
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn embedded_dataset_contains_all_6236_ayats_and_114_surahs() {
        let quran = QuranDataset::load_embedded().expect("load embedded dataset");
        assert_eq!(quran.ayats.len(), 6236);
        assert_eq!(quran.surahs.len(), 114);
        assert_eq!(quran.surahs[0].name, "Al-Fatihah");
        assert_eq!(quran.surahs[0].count, 7);
        assert_eq!(quran.surahs[1].name, "Al-Baqarah");
        assert_eq!(quran.surahs[1].count, 286);
        assert_eq!(quran.surahs[113].name, "An-Nas");
        assert_eq!(quran.surahs[113].count, 6);

        for ayah in &quran.ayats {
            assert!(!ayah.text.is_empty(), "Missing Arabic at {}", ayah.index);
            assert!(
                !ayah.translation.is_empty(),
                "Missing Bangla at {}",
                ayah.index
            );
        }
    }

    #[test]
    fn daily_ayah_bijection_covers_all_6236_verses_without_collision() {
        let mut seen = HashSet::with_capacity(6236);
        let start = NaiveDate::from_ymd_opt(2025, 1, 1).unwrap();
        for offset in 0..6236 {
            let date = start + chrono::Duration::days(offset);
            let idx = get_daily_ayah_index(6236, date);
            assert!(idx < 6236);
            seen.insert(idx);
        }
        assert_eq!(seen.len(), 6236);
    }

    #[test]
    fn daily_ayah_matches_known_date_key() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 8).unwrap();
        assert_eq!(format_date_key(d), "2026-12-08");
        // Verify deterministic repeatability
        assert_eq!(get_daily_ayah_index(6236, d), get_daily_ayah_index(6236, d));
    }

    #[test]
    fn step_and_lookup_wrap_and_clamp_cleanly() {
        let quran = QuranDataset::load_embedded().unwrap();
        assert_eq!(step_ayah_index(0, -1, 6236), 6235);
        assert_eq!(step_ayah_index(6235, 1, 6236), 0);
        assert_eq!(quran.find_ayah_index(1, 1), 0);
        assert_eq!(quran.find_ayah_index(1, 999), 6);
        assert_eq!(quran.find_ayah_index(2, 1), 7);
        assert_eq!(quran.find_ayah_index(114, 6), 6235);
    }

    #[test]
    fn clipboard_format_handles_translation_toggle() {
        let quran = QuranDataset::load_embedded().unwrap();
        let first = quran.get(0);
        let full = format_ayah_for_clipboard(first, true);
        assert!(full.contains(&first.text));
        assert!(full.contains(&first.translation));
        assert!(full.contains("Surah Al-Fatihah, Ayah 1 (1:1)"));

        let arabic_only = format_ayah_for_clipboard(first, false);
        assert!(arabic_only.contains(&first.text));
        assert!(!arabic_only.contains(&first.translation));
    }
}
