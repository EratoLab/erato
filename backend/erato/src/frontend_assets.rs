//! Process-local snapshots for fixed-name frontend files. All blocking work runs
//! on a blocking worker, with one lock per logical mounted file.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Bytes;
use eyre::Result;
use sha2::{Digest, Sha256};
use tokio::time::Instant;

use crate::distribution::branding::LocalFile;
use crate::favicon::{self, Variant};
use crate::http_validators::content_etag;

#[derive(Clone, Debug)]
pub struct Asset {
    pub bytes: Bytes,
    pub etag: String,
    pub media_type: &'static str,
}

impl Asset {
    fn new(bytes: Bytes, media_type: &'static str) -> Self {
        Self {
            etag: content_etag(&Sha256::digest(&bytes)),
            bytes,
            media_type,
        }
    }
}

#[derive(Default, Debug)]
struct Derived {
    version: Option<String>,
    failed: bool,
    asset: Option<Asset>,
}

#[derive(Default, Debug)]
struct Snapshot {
    checked: Option<Instant>,
    original: Option<Asset>,
    derived: HashMap<Variant, Derived>,
    #[cfg(test)]
    reads: usize,
    #[cfg(test)]
    conversions: usize,
}

#[derive(Debug)]
struct Source {
    file: LocalFile,
    snapshot: Mutex<Snapshot>,
}

#[derive(Default, Debug)]
struct Index {
    aliases: HashMap<String, Arc<Source>>,
    sources: HashMap<(PathBuf, bool), Arc<Source>>,
}

#[derive(Default, Debug)]
pub struct FrontendAssets {
    interval: Duration,
    index: Mutex<Index>,
}

impl FrontendAssets {
    pub fn new(seconds: u64) -> Self {
        Self {
            interval: Duration::from_secs(seconds),
            ..Self::default()
        }
    }

    #[cfg(test)]
    pub(crate) fn counts(&self, alias: &str) -> (usize, usize) {
        let source = self.index.lock().unwrap().aliases[alias].clone();
        let snapshot = source.snapshot.lock().unwrap();
        (snapshot.reads, snapshot.conversions)
    }

    pub(crate) fn load(
        &self,
        alias: &str,
        variant: Option<Variant>,
        now: Instant,
        candidates: impl FnOnce() -> Result<(Vec<LocalFile>, bool)>,
    ) -> Result<Option<Asset>> {
        let source = self.index.lock().unwrap().aliases.get(alias).cloned();
        let source = match source {
            Some(source) => source,
            None => {
                let (files, required) = candidates()?;
                let Some(source) = self.select(files, variant, now) else {
                    if required {
                        return Err(std::io::Error::from(std::io::ErrorKind::NotFound).into());
                    }
                    return Ok(None);
                };
                self.index
                    .lock()
                    .unwrap()
                    .aliases
                    .insert(alias.into(), source.clone());
                source
            }
        };
        let mut snapshot = source.snapshot.lock().unwrap();
        let original = snapshot.load(&source.file, self.interval, now)?;
        match variant {
            Some(variant) => snapshot.variant(&source.file, original, variant).map(Some),
            None => Ok(Some(original)),
        }
    }

    // A cold alias joins the same in-flight load as any other name for the
    // file. Unresolved paths never accumulate in the process-wide index. A
    // file that cannot supply the variant stays indexed, so it is converted
    // (and warned about) once. Only a file beside it, the theme's other
    // favicon, may then stand in: later directories hold another brand's icon.
    fn select(
        &self,
        files: Vec<LocalFile>,
        variant: Option<Variant>,
        now: Instant,
    ) -> Option<Arc<Source>> {
        let mut beside: Option<PathBuf> = None;
        for file in files {
            if beside
                .as_deref()
                .is_some_and(|dir| file.path.parent() != Some(dir))
            {
                continue;
            }
            let key = file.cache_key();
            let source = self
                .index
                .lock()
                .unwrap()
                .sources
                .entry(key.clone())
                .or_insert_with(|| {
                    Arc::new(Source {
                        file,
                        snapshot: Mutex::default(),
                    })
                })
                .clone();
            let mut snapshot = source.snapshot.lock().unwrap();
            if let Ok(original) = snapshot.load(&source.file, self.interval, now) {
                let usable = variant.is_none_or(|variant| {
                    snapshot.variant(&source.file, original, variant).is_ok()
                });
                drop(snapshot);
                if usable {
                    return Some(source);
                }
                beside = source.file.path.parent().map(Into::into);
                continue;
            }
            let mut index = self.index.lock().unwrap();
            if index
                .sources
                .get(&key)
                .is_some_and(|entry| Arc::ptr_eq(entry, &source))
            {
                index.sources.remove(&key);
            }
        }
        None
    }
}

impl Snapshot {
    fn load(&mut self, file: &LocalFile, interval: Duration, now: Instant) -> Result<Asset> {
        let expired = self.checked.is_none_or(|last| {
            !interval.is_zero() && now.saturating_duration_since(last) >= interval
        });
        if expired || (interval.is_zero() && self.original.is_none()) {
            self.checked = Some(now);
            #[cfg(test)]
            {
                self.reads += 1;
            }
            match file.resolve().and_then(|path| Ok(std::fs::read(path)?)) {
                Ok(bytes) => {
                    let mime = mime_guess::from_path(&file.path)
                        .first_raw()
                        .unwrap_or("application/octet-stream");
                    let asset = Asset::new(bytes.into(), mime);
                    // Only new content gets another conversion attempt.
                    if self.original.as_ref().map(|old| &old.etag) != Some(&asset.etag) {
                        for derived in self.derived.values_mut() {
                            derived.failed = false;
                        }
                    }
                    self.original = Some(asset);
                }
                Err(error) if self.original.is_none() => return Err(error),
                Err(error) => {
                    tracing::warn!(%error, path = %file.path.display(), "Retaining cached frontend asset")
                }
            }
        }
        self.original
            .clone()
            .ok_or_else(|| eyre::eyre!("asset unavailable"))
    }

    fn variant(&mut self, file: &LocalFile, original: Asset, variant: Variant) -> Result<Asset> {
        let derived = self.derived.entry(variant).or_default();
        if derived.version.as_ref() != Some(&original.etag) && !derived.failed {
            match favicon::convert(&original.bytes, original.media_type, variant) {
                Ok(bytes) => {
                    derived.asset = Some(Asset::new(bytes, variant.media_type()));
                    derived.version = Some(original.etag);
                }
                Err(error) => {
                    derived.failed = true;
                    tracing::warn!(%error, ?variant, path = %file.path.display(), "Failed to convert favicon");
                }
            }
            #[cfg(test)]
            {
                self.conversions += 1;
            }
        }
        derived
            .asset
            .clone()
            .ok_or_else(|| eyre::eyre!("favicon unavailable"))
    }
}
