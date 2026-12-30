//! `[audio_conversational.giving_way]`: the times by which the app's voice
//! gives way to a sound over it and takes the floor back, in milliseconds.
//! The rules are the web app's; these are the values it reads. A language's
//! table under `languages` replaces single values while the user speaks that
//! language, which is how a content package tunes one language without
//! touching another.

use std::collections::HashMap;
use std::ops::RangeInclusive;

use config::Config;
use erato_memory::HeapSize;
use facet::Facet;
use serde::{Deserialize, Deserializer, Serialize};

use crate::config_facet_attrs as erato_config;
use crate::language_words::language_tables;
use crate::spoken::{Written, written_table};

const PLACE: &str = "audio_conversational.giving_way";

/// Each time with its default and the values it takes.
const TIMES: &[(&str, u32, RangeInclusive<u32>)] = &[
    ("trail_off_ms", 300, 100..=2000),
    ("in_place_min_left_ms", 100, 0..=1000),
    ("quiet_before_going_on_ms", 400, 0..=5000),
    ("quiet_after_second_sound_ms", 900, 0..=5000),
    ("second_sound_within_ms", 2000, 0..=10_000),
    ("went_on_twice_within_ms", 5000, 0..=60_000),
    ("pause_at_once_for_ms", 10_000, 0..=120_000),
];

/// `[audio_conversational.giving_way]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Facet, HeapSize)]
#[serde(default)]
pub struct GivingWayConfig {
    /// Whether the voice trails off for a sound over it where it can. `false`
    /// has it pause at once everywhere, as it does where it cannot trail off.
    /// Defaults to `true`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub enabled: bool,
    /// How long the voice takes at most to trail off for a sound over it.
    /// Shorter leaves less of the voice over the person; longer lets more
    /// short sounds end while the voice still sounds, so that it goes on in
    /// place. Defaults to `300`; allowed from `100` to `2000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub trail_off_ms: u32,
    /// The voice goes on from where it is only when at least this much of its
    /// trail-off is left once the sound is over. With less it falls silent
    /// and goes on after `quiet_before_going_on_ms`. Defaults to `100`;
    /// allowed from `0` to `1000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub in_place_min_left_ms: u32,
    /// Quiet after one sound before a voice that fell silent goes on.
    /// Defaults to `400`; allowed from `0` to `5000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub quiet_before_going_on_ms: u32,
    /// Quiet after a second sound in a row before the voice goes on, from
    /// the start of its phrase. Defaults to `900`; allowed from `0` to
    /// `5000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub quiet_after_second_sound_ms: u32,
    /// A sound that begins within this time of the voice going on is a second
    /// sound in a row: the voice trails off again and does not go on in
    /// place. With `0` only a sound while the voice still waits is one.
    /// Defaults to `2000`; allowed from `0` to `10000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub second_sound_within_ms: u32,
    /// When the voice went on twice within this time, sounds keep coming (a
    /// keyboard, a colleague) and it pauses at once instead of trailing off,
    /// for `pause_at_once_for_ms`. `0` never does. Defaults to `5000`;
    /// allowed from `0` to `60000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub went_on_twice_within_ms: u32,
    /// How long the voice pauses at once for a sound after it went on twice
    /// within `went_on_twice_within_ms`. Defaults to `10000`; allowed from
    /// `0` to `120000`.
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub pause_at_once_for_ms: u32,
    /// Times that differ while the user speaks a language, by lowercase
    /// language tag (`de`, `en-gb`), usually from a content package. A time not set for a
    /// language is the one above.
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub languages: HashMap<String, GivingWayLanguageConfig>,
}

/// `[audio_conversational.giving_way.languages.<language>]`.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, Facet, HeapSize)]
#[serde(default)]
pub struct GivingWayLanguageConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub trail_off_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub in_place_min_left_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub quiet_before_going_on_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub quiet_after_second_sound_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub second_sound_within_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub went_on_twice_within_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[facet(erato_config::introduced_in(version = "0.11.0"))]
    pub pause_at_once_for_ms: Option<u32>,
}

impl Default for GivingWayConfig {
    fn default() -> Self {
        let of = |key: &str| {
            TIMES
                .iter()
                .find(|(name, ..)| *name == key)
                .map_or(0, |(_, default, _)| *default)
        };
        Self {
            enabled: true,
            trail_off_ms: of("trail_off_ms"),
            in_place_min_left_ms: of("in_place_min_left_ms"),
            quiet_before_going_on_ms: of("quiet_before_going_on_ms"),
            quiet_after_second_sound_ms: of("quiet_after_second_sound_ms"),
            second_sound_within_ms: of("second_sound_within_ms"),
            went_on_twice_within_ms: of("went_on_twice_within_ms"),
            pause_at_once_for_ms: of("pause_at_once_for_ms"),
            languages: HashMap::new(),
        }
    }
}

impl GivingWayConfig {
    fn slot(&mut self, key: &str) -> &mut u32 {
        match key {
            "trail_off_ms" => &mut self.trail_off_ms,
            "in_place_min_left_ms" => &mut self.in_place_min_left_ms,
            "quiet_before_going_on_ms" => &mut self.quiet_before_going_on_ms,
            "quiet_after_second_sound_ms" => &mut self.quiet_after_second_sound_ms,
            "second_sound_within_ms" => &mut self.second_sound_within_ms,
            "went_on_twice_within_ms" => &mut self.went_on_twice_within_ms,
            _ => &mut self.pause_at_once_for_ms,
        }
    }
}

impl GivingWayLanguageConfig {
    fn slot(&mut self, key: &str) -> &mut Option<u32> {
        match key {
            "trail_off_ms" => &mut self.trail_off_ms,
            "in_place_min_left_ms" => &mut self.in_place_min_left_ms,
            "quiet_before_going_on_ms" => &mut self.quiet_before_going_on_ms,
            "quiet_after_second_sound_ms" => &mut self.quiet_after_second_sound_ms,
            "second_sound_within_ms" => &mut self.second_sound_within_ms,
            "went_on_twice_within_ms" => &mut self.went_on_twice_within_ms,
            _ => &mut self.pause_at_once_for_ms,
        }
    }
}

/// The times written in one table, each within its range. `own_language`:
/// a dropped one falls back to the value of all languages, not the default.
fn written_times(
    place: &str,
    settings: &mut HashMap<String, Written>,
    own_language: bool,
    warnings: &mut Vec<String>,
) -> Vec<(&'static str, u32)> {
    let mut times = Vec::new();
    for (key, default, range) in TIMES {
        let otherwise = if own_language {
            "the value of all languages".to_string()
        } else {
            format!("the default {default}")
        };
        match settings.remove(*key) {
            None => {}
            Some(Written::Number(number)) => match u32::try_from(number) {
                Ok(ms) if range.contains(&ms) => times.push((*key, ms)),
                _ => warnings.push(format!(
                    "{place}.{key} = {number} is outside {} to {} milliseconds; using {otherwise}",
                    range.start(),
                    range.end()
                )),
            },
            Some(_) => warnings.push(format!(
                "{place}.{key} is not a whole number; using {otherwise}"
            )),
        }
    }
    times
}

fn warn_never_in_place(place: &str, min_left: u32, trail_off: u32, warnings: &mut Vec<String>) {
    if min_left >= trail_off {
        warnings.push(format!(
            "{place}: in_place_min_left_ms = {min_left} is not below trail_off_ms = {trail_off}, so the voice never goes on in place while it still sounds"
        ));
    }
}

/// `[audio_conversational.giving_way]` as written: a value of the wrong kind
/// or outside its range keeps its default and an unknown key is left out,
/// each with a warning, so that one bad entry of a content package
/// never stops a deployment.
fn shaped_giving_way(written: Written) -> (GivingWayConfig, Vec<String>) {
    let mut warnings = Vec::new();
    let mut config = GivingWayConfig::default();
    let mut settings = written_table(PLACE, written, &mut warnings);
    match settings.remove("enabled") {
        None => {}
        Some(Written::Flag(enabled)) => config.enabled = enabled,
        Some(_) => warnings.push(format!(
            "{PLACE}.enabled is not true or false; using the default true"
        )),
    }
    for (key, ms) in written_times(PLACE, &mut settings, false, &mut warnings) {
        *config.slot(key) = ms;
    }
    warn_never_in_place(
        PLACE,
        config.in_place_min_left_ms,
        config.trail_off_ms,
        &mut warnings,
    );
    if let Some(languages) = settings.remove("languages") {
        let place = format!("{PLACE}.languages");
        for (language, mut settings) in language_tables(&place, languages, &mut warnings) {
            let place = format!("{place}.{language}");
            let mut own = GivingWayLanguageConfig::default();
            for (key, ms) in written_times(&place, &mut settings, true, &mut warnings) {
                *own.slot(key) = Some(ms);
            }
            for other in settings.keys() {
                warnings.push(format!("{place}.{other} is not known and is ignored"));
            }
            if own.in_place_min_left_ms.is_some() || own.trail_off_ms.is_some() {
                warn_never_in_place(
                    &place,
                    own.in_place_min_left_ms
                        .unwrap_or(config.in_place_min_left_ms),
                    own.trail_off_ms.unwrap_or(config.trail_off_ms),
                    &mut warnings,
                );
            }
            if own != GivingWayLanguageConfig::default() {
                config.languages.insert(language, own);
            }
        }
    }
    for other in settings.keys() {
        warnings.push(format!("{PLACE}.{other} is not known and is ignored"));
    }
    warnings.sort();
    (config, warnings)
}

pub fn deserialize_giving_way<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<GivingWayConfig, D::Error> {
    Ok(shaped_giving_way(Written::deserialize(deserializer)?).0)
}

/// What the loader replaced or left out of `[audio_conversational.giving_way]`,
/// sorted.
pub fn misshaped_giving_way(schema: &Config) -> Vec<String> {
    schema
        .get::<Written>(PLACE)
        .map(|written| shaped_giving_way(written).1)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shaped(value: serde_json::Value) -> (GivingWayConfig, Vec<String>) {
        shaped_giving_way(serde_json::from_value(value).unwrap())
    }

    #[test]
    fn nothing_written_is_the_defaults() {
        let (config, warnings) = shaped(serde_json::json!({}));
        assert_eq!(config, GivingWayConfig::default());
        assert!(config.enabled);
        assert_eq!(config.trail_off_ms, 300);
        assert_eq!(config.in_place_min_left_ms, 100);
        assert_eq!(config.quiet_before_going_on_ms, 400);
        assert_eq!(config.quiet_after_second_sound_ms, 900);
        assert_eq!(config.second_sound_within_ms, 2000);
        assert_eq!(config.went_on_twice_within_ms, 5000);
        assert_eq!(config.pause_at_once_for_ms, 10_000);
        assert!(warnings.is_empty());
    }

    #[test]
    fn a_language_replaces_single_times() {
        let (config, warnings) = shaped(serde_json::json!({
            "quiet_before_going_on_ms": 500,
            "languages": { "de-at": { "trail_off_ms": 250 }, "en": {} }
        }));
        assert_eq!(config.quiet_before_going_on_ms, 500);
        assert_eq!(config.trail_off_ms, 300);
        assert_eq!(
            config.languages,
            HashMap::from([(
                "de-at".to_string(),
                GivingWayLanguageConfig {
                    trail_off_ms: Some(250),
                    ..GivingWayLanguageConfig::default()
                }
            )])
        );
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(
            serde_json::to_value(&config).unwrap(),
            serde_json::json!({
                "enabled": true,
                "trail_off_ms": 300,
                "in_place_min_left_ms": 100,
                "quiet_before_going_on_ms": 500,
                "quiet_after_second_sound_ms": 900,
                "second_sound_within_ms": 2000,
                "went_on_twice_within_ms": 5000,
                "pause_at_once_for_ms": 10_000,
                "languages": { "de-at": { "trail_off_ms": 250 } }
            })
        );
    }

    #[test]
    fn a_wrong_value_keeps_the_default_and_the_rest() {
        let (config, warnings) = shaped(serde_json::json!({
            "trail_off_ms": 50,
            "pause_at_once_for_ms": "long",
            "went_on_twice_within_ms": 3000,
            "slow_to": 2,
            "languages": {
                "de": { "trail_off_ms": 5000, "quiet_before_going_on_ms": 600, "pitch": 1 }
            }
        }));
        assert_eq!(config.trail_off_ms, 300);
        assert_eq!(config.pause_at_once_for_ms, 10_000);
        assert_eq!(config.went_on_twice_within_ms, 3000);
        assert_eq!(
            config.languages["de"],
            GivingWayLanguageConfig {
                quiet_before_going_on_ms: Some(600),
                ..GivingWayLanguageConfig::default()
            }
        );
        assert_eq!(warnings.len(), 5, "{warnings:?}");
    }

    #[test]
    fn a_wrong_shape_never_fails_and_says_what_it_left_out() {
        for (written, left_out) in [
            (serde_json::json!("slow"), 1),
            (serde_json::json!({ "enabled": "no" }), 1),
            (serde_json::json!({ "trail_off_ms": 250.5 }), 1),
            (serde_json::json!({ "trail_off_ms": -300 }), 1),
            (serde_json::json!({ "languages": 3 }), 1),
            (serde_json::json!({ "languages": { "de": "slow" } }), 1),
            (
                serde_json::json!({ "languages": { "DE": { "trail_off_ms": 250 } } }),
                1,
            ),
        ] {
            let (config, warnings) = shaped(written.clone());
            assert_eq!(config, GivingWayConfig::default(), "{written}");
            assert_eq!(warnings.len(), left_out, "{written}: {warnings:?}");
        }
    }

    #[test]
    fn it_can_be_switched_off() {
        let (config, warnings) = shaped(serde_json::json!({ "enabled": false }));
        assert!(!config.enabled);
        assert!(warnings.is_empty());
    }

    #[test]
    fn it_says_when_the_voice_can_never_go_on_in_place() {
        let (config, warnings) = shaped(serde_json::json!({
            "in_place_min_left_ms": 300,
            "languages": { "de": { "trail_off_ms": 400 }, "fr": { "trail_off_ms": 200 } }
        }));
        assert_eq!(config.in_place_min_left_ms, 300);
        assert_eq!(warnings.len(), 2, "{warnings:?}");
        assert!(warnings[0].starts_with("audio_conversational.giving_way.languages.fr:"));
        assert!(warnings[1].starts_with("audio_conversational.giving_way:"));
    }

    #[test]
    fn every_time_has_a_default_within_its_range() {
        let mut config = GivingWayConfig::default();
        for (key, default, range) in TIMES {
            assert!(range.contains(default), "{key}");
            assert_eq!(*config.slot(key), *default, "{key}");
        }
    }
}
