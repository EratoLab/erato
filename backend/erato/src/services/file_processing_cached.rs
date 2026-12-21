use crate::db::entity::prelude::FileUploads;
use crate::policy::engine::PolicyEngine;
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::server::api::v1beta::message_streaming::{
    FileContent, FileContentsForGeneration, remove_null_characters,
};
use crate::services::file_parsing::parse_file;
use crate::services::file_storage::{FileStorage, SharepointContext};
use crate::state::{AppState, FileCacheKey};
use eyre::{ContextCompat, OptionExt, Report, WrapErr};
use sea_orm::EntityTrait;
use sea_orm::prelude::Uuid;
use std::sync::{Arc, LazyLock};
use tracing::{Instrument, instrument};

/// Application access and lifetime accounting for the library-owned singleton.
/// Initialization is lazy and may block the first caller. The library panics on
/// invalid embedded vocabulary/regex data; cache-miss workers surface that as a
/// join error. No caller clones the tokenizer or reserves its memory again.
pub(crate) fn shared_tokenizer() -> &'static tiktoken_rs::CoreBPE {
    static TOKENIZER: LazyLock<crate::metrics::owned::Tokenizer> = LazyLock::new(|| {
        crate::metrics::owned::Tokenizer::o200k_base(
            "shared.tokenizer",
            crate::metrics::components::sync(
                crate::metrics::components::Component::TokenizerState,
                tiktoken_rs::o200k_base_singleton,
            ),
        )
    });
    &TOKENIZER
}

fn file_extension(filename: &str) -> Option<&str> {
    std::path::Path::new(filename)
        .extension()
        .and_then(|extension| extension.to_str())
        .filter(|extension| !extension.is_empty())
}

/// Only the prefix is inspected; a character crossing the boundary must still be complete.
pub(crate) fn has_text_prefix(bytes: &[u8]) -> bool {
    const PREFIX_LEN: usize = 8192;
    let prefix = &bytes[..bytes.len().min(PREFIX_LEN)];
    if prefix.contains(&0) {
        return false;
    }
    match std::str::from_utf8(prefix) {
        Ok(_) => true,
        Err(error) if error.error_len().is_none() && bytes.len() > PREFIX_LEN => {
            let start = error.valid_up_to();
            (PREFIX_LEN + 1..=bytes.len().min(start + 4))
                .any(|end| std::str::from_utf8(&bytes[start..end]).is_ok())
        }
        Err(_) => false,
    }
}

fn supported_extensionless_mime_type(filename: &str, mime_type: &str) -> bool {
    file_extension(filename).is_none()
        && crate::models::file_capability::get_file_capabilities(true, true)
            .iter()
            .any(|capability| {
                !capability.operations.is_empty() && capability.matches_mime_type(mime_type)
            })
}

/// Whether the filename claims an image. The name alone does not make the
/// file one a model takes; see [`native_image_mime_type`].
fn is_image_file(filename: &str) -> bool {
    if let Some(extension) = file_extension(filename) {
        matches!(
            extension.to_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "svg" | "tiff" | "tif" | "ico"
        )
    } else {
        false
    }
}

/// The MIME type of a file that goes to a model as native image input: PNG,
/// JPEG, GIF or WebP, told by the leading bytes. Any other file is none,
/// whatever its name or claimed MIME type says, and is handled as a file
/// without native input: as text where it reads as text, else by reference.
pub(crate) fn native_image_mime_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn is_eml_file(filename: &str) -> bool {
    file_extension(filename).is_some_and(|ext| ext.eq_ignore_ascii_case("eml"))
}

fn content_type_essence(content_type: &str) -> &str {
    content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim()
}

fn effective_text_mime_type(filename: &str, storage_mime_type: Option<&str>) -> Option<String> {
    let storage_mime_type = storage_mime_type.map(content_type_essence);

    // The `.eml` extension is authoritative: an `.eml` is always an RFC822 message, so force
    // `message/rfc822` regardless of the stored type. Trusting the stored type breaks extraction
    // when it is the file's own inner header (`multipart/alternative`/`multipart/mixed`), which
    // xberg cannot parse and which fell through to a raw, hugely-inflated token count.
    if is_eml_file(filename) {
        return Some("message/rfc822".to_string());
    }

    storage_mime_type.map(ToOwned::to_owned)
}

async fn parse_text_file_bytes(
    file_processor: &dyn crate::services::file_processor::FileProcessor,
    file_bytes: Vec<u8>,
    filename: &str,
    storage_mime_type: Option<&str>,
) -> Result<String, Report> {
    let mime_type = effective_text_mime_type(filename, storage_mime_type);
    let parsed_content = parse_file(file_processor, file_bytes, mime_type.as_deref()).await?;
    Ok(remove_null_characters(&parsed_content))
}

fn effective_detected_mime_type(filename: &str, detected_mime_type: &str) -> String {
    effective_text_mime_type(filename, Some(detected_mime_type))
        .unwrap_or_else(|| detected_mime_type.to_string())
}

/// Get raw file bytes from cache or storage
#[instrument(
    skip_all,
    fields(
        file_id = %cache_key.file_id,
        file_bytes_length = tracing::field::Empty,
    )
)]
pub(crate) async fn get_file_bytes_cached<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_storage: &FileStorage,
    file_storage_path: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<Vec<u8>, Report> {
    crate::metrics::components::scope(
        crate::metrics::components::Component::FileBytes,
        get_file_bytes_cached_memory_inner(
            app_state,
            cache_key,
            file_storage,
            file_storage_path,
            sharepoint_ctx,
        ),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn get_file_bytes_cached_memory_inner<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_storage: &FileStorage,
    file_storage_path: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<Vec<u8>, Report> {
    let span = tracing::Span::current();

    let result = app_state
        .file_bytes_cache
        .try_get_with_by_ref(cache_key, async {
            tracing::debug!(
                file_id = %cache_key.file_id,
                etag = ?cache_key.etag,
                "File bytes cache miss - fetching"
            );
            let _permit = app_state
                .file_processing_semaphore
                .acquire()
                .await
                .wrap_err("File processing semaphore closed")?;

            let file_bytes = file_storage
                .read_file_to_bytes_with_context(file_storage_path, sharepoint_ctx)
                .await
                .wrap_err(format!(
                    "Failed to read file from storage: {}",
                    file_storage_path
                ))?;

            span.record("file_bytes_length", file_bytes.len());
            tracing::debug!(
                file_id = %cache_key.file_id,
                etag = ?cache_key.etag,
                bytes_len = file_bytes.len(),
                "File bytes read from storage and cached"
            );

            Ok::<_, Report>(crate::metrics::owned::Cached::with_key(
                "app_state.file_bytes_cache.values",
                file_bytes,
                cache_key,
            ))
        })
        .await
        .map_err(|arc_err| Arc::try_unwrap(arc_err).unwrap_or_else(|arc| eyre::eyre!("{}", arc)))?;

    span.record("file_bytes_length", result.len());
    Ok((*result).clone())
}

/// Get parsed text file contents from cache or fetch/parse
///
/// This function now operates in two tiers:
/// 1. Check file_contents_cache for parsed text
/// 2. If miss, check file_bytes_cache for raw bytes, then parse
/// 3. If miss, fetch from storage, cache bytes, then parse
#[instrument(
    skip_all,
    fields(
        file_id = tracing::field::Empty,
        file_storage_path = tracing::field::Empty,
        content_length = tracing::field::Empty,
        file_bytes_length = tracing::field::Empty,
    )
)]
pub async fn get_file_contents_cached<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_storage: &FileStorage,
    file_storage_path: &str,
    filename: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<FileContent, Report> {
    get_file_contents_cached_with_mime_type(
        app_state,
        cache_key,
        file_storage,
        file_storage_path,
        filename,
        sharepoint_ctx,
        None,
    )
    .await
}

async fn get_file_contents_cached_with_mime_type<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_storage: &FileStorage,
    file_storage_path: &str,
    filename: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
    detected_mime_type: Option<&str>,
) -> Result<FileContent, Report> {
    crate::metrics::components::scope(
        crate::metrics::components::Component::FileText,
        get_file_contents_cached_with_mime_type_memory_inner(
            app_state,
            cache_key,
            file_storage,
            file_storage_path,
            filename,
            sharepoint_ctx,
            detected_mime_type,
        ),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn get_file_contents_cached_with_mime_type_memory_inner<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_storage: &FileStorage,
    file_storage_path: &str,
    filename: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
    detected_mime_type: Option<&str>,
) -> Result<FileContent, Report> {
    let file_id_str = cache_key.file_id.to_string();
    let span = tracing::Span::current();
    span.record("file_id", &file_id_str);
    span.record("file_storage_path", file_storage_path);

    // First check the parsed content cache
    let result = app_state
        .file_contents_cache
        .try_get_with_by_ref(cache_key, async {
            tracing::debug!(
                file_id = %cache_key.file_id,
                etag = ?cache_key.etag,
                "Parsed content cache miss"
            );

            // Get raw bytes (might be cached at byte level)
            let file_bytes = get_file_bytes_cached(
                app_state,
                cache_key,
                file_storage,
                file_storage_path,
                sharepoint_ctx,
            )
            .await?;

            span.record("file_bytes_length", file_bytes.len());
            let mime_type = if let Some(detected_mime_type) = detected_mime_type {
                Some(effective_detected_mime_type(filename, detected_mime_type))
            } else {
                file_storage
                    .get_file_content_type_with_context(file_storage_path, sharepoint_ctx)
                    .await?
            };

            // Parse the file using the configured file processor
            let _permit = app_state
                .file_processing_semaphore
                .acquire()
                .await
                .wrap_err("File processing semaphore closed")?;
            if !crate::models::file_upload::reserve_extraction_attempt(
                &app_state.db,
                cache_key.file_id,
                &crate::frontend_environment::DeploymentVersion::from_env(),
            )
            .await?
            {
                // A skipped extraction must never populate the parsed-text cache.
                return Err(None);
            }
            let content = parse_text_file_bytes(
                app_state.file_processor.as_ref(),
                file_bytes,
                filename,
                mime_type.as_deref(),
            )
            .await?;

            tracing::debug!(
                file_id = %cache_key.file_id,
                etag = ?cache_key.etag,
                content_len = content.len(),
                "File parsed and cached"
            );

            Ok::<_, Option<Report>>(crate::metrics::owned::Cached::with_key(
                "app_state.file_contents_cache.values",
                content,
                cache_key,
            ))
        })
        .await;

    match result {
        Ok(text) => {
            span.record("content_length", text.len());
            Ok(FileContent::Text((*text).clone()))
        }
        Err(shared) => match Arc::try_unwrap(shared)
            .unwrap_or_else(|shared| shared.as_ref().as_ref().map(|error| eyre::eyre!("{error}")))
        {
            Some(error) => Err(error),
            None => Ok(FileContent::ReferenceOnly),
        },
    }
}

/// The content of a file without an extractor of its own: its text under
/// `extraction_mime` where that reads, else a reference only.
#[allow(clippy::too_many_arguments)]
async fn extracted_or_reference_only<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_id: &Uuid,
    file_storage: &FileStorage,
    file_storage_path: &str,
    filename: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
    extraction_mime: Option<&str>,
) -> FileContent {
    let Some(mime) = extraction_mime else {
        return FileContent::ReferenceOnly;
    };
    match get_file_contents_cached_with_mime_type(
        app_state,
        cache_key,
        file_storage,
        file_storage_path,
        filename,
        sharepoint_ctx,
        Some(mime),
    )
    .await
    {
        Ok(content) => content,
        Err(error) => {
            tracing::debug!(%file_id, filename, %error,
                "Extraction failed; retaining unsupported filename as a tool reference");
            FileContent::ReferenceOnly
        }
    }
}

async fn get_file_cached_naive<'a>(
    app_state: &AppState,
    cache_key: &FileCacheKey,
    file_id: &Uuid,
    file_storage: &FileStorage,
    file_storage_path: &str,
    filename: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<FileContentsForGeneration, Report> {
    let span = tracing::Span::current();
    let named_as_image = is_image_file(filename);
    span.record("file_type", if named_as_image { "image" } else { "text" });

    // The name claims an image; the leading bytes decide whether it is one a
    // model takes.
    let mut non_native_bytes = None;
    if named_as_image {
        let raw_bytes = get_file_bytes_cached(
            app_state,
            cache_key,
            file_storage,
            file_storage_path,
            sharepoint_ctx,
        )
        .await?;
        if let Some(mime_type) = native_image_mime_type(&raw_bytes) {
            tracing::debug!(
                file_id = %file_id,
                filename = %filename,
                bytes_len = raw_bytes.len(),
                mime_type = %mime_type,
                detection_mode = "naive",
                "Image file loaded (cached as raw bytes)"
            );
            return Ok(FileContentsForGeneration {
                id: *file_id,
                filename: filename.to_string(),
                content: FileContent::Image {
                    raw_bytes,
                    mime_type: mime_type.to_string(),
                },
            });
        }
        non_native_bytes = Some(raw_bytes);
    }

    let capabilities = crate::models::file_capability::get_file_capabilities(true, true);
    let capability =
        crate::models::file_capability::find_file_capability_by_filename(&capabilities, filename);
    // A file named as an image that is none a model takes has no extractor of
    // its own either: it is text if it reads as text, else a reference only.
    if named_as_image || file_extension(filename).is_none() || capability.operations.is_empty() {
        let mime_type = if named_as_image {
            None
        } else {
            file_storage
                .get_file_content_type_with_context(file_storage_path, sharepoint_ctx)
                .await?
                .map(|mime| content_type_essence(&mime).to_ascii_lowercase())
        };
        let supported_mime = mime_type
            .as_deref()
            .filter(|mime| supported_extensionless_mime_type(filename, mime));
        // Reuse the full-file cache: range reads currently also download the full file,
        // and are unavailable for SharePoint. Parsing then reuses these cached bytes.
        let bytes = match non_native_bytes {
            Some(bytes) => bytes,
            None => {
                get_file_bytes_cached(
                    app_state,
                    cache_key,
                    file_storage,
                    file_storage_path,
                    sharepoint_ctx,
                )
                .await?
            }
        };
        let native_image = supported_mime
            .filter(|mime| mime.starts_with("image/"))
            .and_then(|_| native_image_mime_type(&bytes));
        let content = if let Some(mime) = native_image {
            FileContent::Image {
                raw_bytes: bytes,
                mime_type: mime.to_string(),
            }
        } else {
            // An image type has no text extractor: such a file is read as
            // plain text or not at all.
            let extraction_mime = supported_mime
                .filter(|mime| !mime.starts_with("image/"))
                .or_else(|| {
                    (mime_type
                        .as_deref()
                        .is_some_and(|mime| mime.starts_with("text/"))
                        || has_text_prefix(&bytes))
                    .then_some("text/plain")
                });
            // Parsing obtains its own copy from the byte cache.
            drop(bytes);
            extracted_or_reference_only(
                app_state,
                cache_key,
                file_id,
                file_storage,
                file_storage_path,
                filename,
                sharepoint_ctx,
                extraction_mime,
            )
            .await
        };
        span.record(
            "file_type",
            match &content {
                FileContent::Image { .. } => "image",
                FileContent::Text(_) => "text",
                FileContent::ReferenceOnly => "reference_only",
            },
        );
        return Ok(FileContentsForGeneration {
            id: *file_id,
            filename: filename.to_string(),
            content,
        });
    }

    tracing::debug!(
        file_id = %file_id,
        filename = %filename,
        detection_mode = "naive",
        "Processing as text file"
    );

    let content = get_file_contents_cached(
        app_state,
        cache_key,
        file_storage,
        file_storage_path,
        filename,
        sharepoint_ctx,
    )
    .await?;

    Ok(FileContentsForGeneration {
        id: *file_id,
        filename: filename.to_string(),
        content,
    })
}

/// Use the metadata already loaded with the upload to bypass storage and type
/// detection once exhausted. The atomic reservation still handles stale snapshots.
pub(crate) async fn get_uploaded_file_cached<'a>(
    app_state: &AppState,
    file: &crate::db::entity::file_uploads::Model,
    storage: &FileStorage,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<FileContentsForGeneration, Report> {
    if crate::models::file_upload::extraction_attempts_exhausted(file) {
        let key =
            get_file_cache_key(storage, &file.id, &file.file_storage_path, sharepoint_ctx).await?;
        let content = match app_state.file_contents_cache.get(&key).await {
            Some(text) => FileContent::Text((*text).clone()),
            None => FileContent::ReferenceOnly,
        };
        return Ok(FileContentsForGeneration {
            id: file.id,
            filename: file.filename.clone(),
            content,
        });
    }
    get_file_cached(
        app_state,
        &file.id,
        storage,
        &file.file_storage_path,
        &file.filename,
        sharepoint_ctx,
    )
    .await
}

/// Get file contents (text or image) with configured type detection and unified caching.
///
/// This entry point:
/// - Uses Magika when configured, otherwise preserves the naive filename/storage MIME flow
/// - Routes images to raw bytes and other files to parsed content
/// - Returns unified FileContentsForGeneration
///
/// This function is boxed to reduce stack usage.
#[instrument(
    skip_all,
    fields(
        file_id = %file_id,
        filename = tracing::field::Empty,
        file_type = tracing::field::Empty,
    )
)]
pub fn get_file_cached<'a>(
    app_state: &'a AppState,
    file_id: &'a Uuid,
    file_storage: &'a FileStorage,
    file_storage_path: &'a str,
    filename: &'a str,
    sharepoint_ctx: Option<&'a SharepointContext<'a>>,
) -> std::pin::Pin<
    Box<dyn std::future::Future<Output = Result<FileContentsForGeneration, Report>> + Send + 'a>,
> {
    Box::pin(async move {
        let span = tracing::Span::current();
        span.record("filename", filename);

        let cache_key =
            get_file_cache_key(file_storage, file_id, file_storage_path, sharepoint_ctx).await?;

        let Some(file_type_detector) = app_state.file_type_detector.as_ref() else {
            return get_file_cached_naive(
                app_state,
                &cache_key,
                file_id,
                file_storage,
                file_storage_path,
                filename,
                sharepoint_ctx,
            )
            .await;
        };

        // Keep the explicit email compatibility override ahead of general detection.
        if is_eml_file(filename) {
            return get_file_cached_naive(
                app_state,
                &cache_key,
                file_id,
                file_storage,
                file_storage_path,
                filename,
                sharepoint_ctx,
            )
            .await;
        }

        let file_bytes = Arc::new(
            get_file_bytes_cached(
                app_state,
                &cache_key,
                file_storage,
                file_storage_path,
                sharepoint_ctx,
            )
            .await?,
        );

        let detected_file_type = match file_type_detector
            .detect(&cache_key, Arc::clone(&file_bytes))
            .await
        {
            Ok(detected_file_type) => detected_file_type,
            Err(error) => {
                tracing::warn!(
                    file_id = %file_id,
                    filename = %filename,
                    error = %error,
                    "Magika detection failed; falling back to naive file type detection"
                );
                return get_file_cached_naive(
                    app_state,
                    &cache_key,
                    file_id,
                    file_storage,
                    file_storage_path,
                    filename,
                    sharepoint_ctx,
                )
                .await;
            }
        };

        if detected_file_type.is_image() {
            let Some(mime_type) = native_image_mime_type(&file_bytes) else {
                // An image of a type no model takes has no text extractor
                // either: it is text if it reads as text, else a reference only.
                let extraction_mime = has_text_prefix(&file_bytes).then_some("text/plain");
                drop(file_bytes);
                let content = extracted_or_reference_only(
                    app_state,
                    &cache_key,
                    file_id,
                    file_storage,
                    file_storage_path,
                    filename,
                    sharepoint_ctx,
                    extraction_mime,
                )
                .await;
                span.record(
                    "file_type",
                    match &content {
                        FileContent::Text(_) => "text",
                        _ => "reference_only",
                    },
                );
                return Ok(FileContentsForGeneration {
                    id: *file_id,
                    filename: filename.to_string(),
                    content,
                });
            };
            span.record("file_type", "image");
            let raw_bytes = Arc::try_unwrap(file_bytes)
                .unwrap_or_else(|file_bytes| file_bytes.as_ref().clone());
            tracing::debug!(
                file_id = %file_id,
                filename = %filename,
                bytes_len = raw_bytes.len(),
                mime_type = %mime_type,
                detection_mode = "magika",
                "Processing Magika-detected image file"
            );

            Ok(FileContentsForGeneration {
                id: *file_id,
                filename: filename.to_string(),
                content: FileContent::Image {
                    raw_bytes,
                    mime_type: mime_type.to_string(),
                },
            })
        } else {
            span.record("file_type", "text");
            let content = get_file_contents_cached_with_mime_type(
                app_state,
                &cache_key,
                file_storage,
                file_storage_path,
                filename,
                sharepoint_ctx,
                Some(&detected_file_type.mime_type),
            )
            .await;
            let content = match content {
                Ok(content) => content,
                Err(error) => {
                    let capabilities =
                        crate::models::file_capability::get_file_capabilities(true, true);
                    let capability =
                        crate::models::file_capability::find_file_capability_by_filename(
                            &capabilities,
                            filename,
                        );
                    if capability.operations.is_empty() {
                        tracing::debug!(
                            file_id = %file_id,
                            filename,
                            error = %error,
                            "Content detector found an unextractable file; retaining it as a tool reference"
                        );
                        return Ok(FileContentsForGeneration {
                            id: *file_id,
                            filename: filename.to_string(),
                            content: FileContent::ReferenceOnly,
                        });
                    }
                    return Err(error);
                }
            };
            Ok(FileContentsForGeneration {
                id: *file_id,
                filename: filename.to_string(),
                content,
            })
        }
    })
}

pub(crate) async fn get_file_cache_key<'a>(
    file_storage: &FileStorage,
    file_id: &Uuid,
    file_storage_path: &str,
    sharepoint_ctx: Option<&SharepointContext<'a>>,
) -> Result<FileCacheKey, Report> {
    let etag = if file_storage.is_sharepoint() {
        file_storage
            .get_sharepoint_file_metadata_with_context(file_storage_path, sharepoint_ctx)
            .await?
            .etag
    } else {
        None
    };

    Ok(FileCacheKey {
        file_id: *file_id,
        etag,
    })
}

/// Get token count from cache or calculate
#[instrument(
    skip_all,
    fields(
        content_length = tracing::field::Empty,
        token_count = tracing::field::Empty,
    )
)]
pub async fn get_token_count_cached(app_state: &AppState, content: &str) -> Result<usize, Report> {
    let span = tracing::Span::current();
    let content_len = content.len();
    span.record("content_length", content_len);

    // Use try_get_with_by_ref to ensure concurrent requests for the same content
    // are deduplicated into a single tokenization operation
    let token_count = app_state
        .token_count_cache
        .try_get_with_by_ref(content, async move {
            tracing::debug!(
                content_len = content_len,
                "Token count cache miss - calculating"
            );
            let _permit = app_state
                .file_processing_semaphore
                .acquire()
                .await
                .wrap_err("File processing semaphore closed")?;

            // Calculate token count
            let content_owned = content.to_string();
            let input_payload = crate::metrics::memory::tokenizer_input_capacity(
                content_owned.len(),
                content_owned.capacity(),
            );
            let token_count = tokio::task::spawn_blocking(crate::metrics::components::blocking(
                crate::metrics::components::Component::TokenizerWork,
                move || {
                    let _input_payload = input_payload;
                    shared_tokenizer()
                        .encode_with_special_tokens(&content_owned)
                        .len()
                },
            ))
            .instrument(tracing::trace_span!("tokenize_content"))
            .await
            .wrap_err("Tokenization task panicked")?;

            tracing::debug!(
                content_len = content_len,
                token_count = token_count,
                "Token count calculated and cached"
            );

            Ok::<_, Report>(crate::metrics::owned::Cached::with_string_key(
                "app_state.token_count_cache.values",
                token_count,
                content,
            ))
        })
        .await
        .map_err(|arc_err| {
            // Try to unwrap the Arc, or create a new error with the same message
            Arc::try_unwrap(arc_err).unwrap_or_else(|arc| eyre::eyre!("{}", arc))
        })?;

    span.record("token_count", *token_count);
    Ok(*token_count)
}

/// Process a single file and return its contents (with caching).
///
/// Now uses the unified get_file_cached function.
/// This function is boxed to reduce stack usage.
#[instrument(
    skip_all,
    fields(
        file_id = tracing::field::Empty,
        filename = tracing::field::Empty,
        file_storage_provider_id = tracing::field::Empty,
        file_type = tracing::field::Empty,
        error = tracing::field::Empty,
    )
)]
pub fn process_single_file_cached<'a>(
    app_state: &'a AppState,
    _policy: &'a PolicyEngine,
    me_user: &'a MeProfile,
    file_id: &'a Uuid,
    sharepoint_ctx: Option<&'a SharepointContext<'a>>,
) -> std::pin::Pin<
    Box<
        dyn std::future::Future<Output = Result<Option<FileContentsForGeneration>, Report>>
            + Send
            + 'a,
    >,
> {
    Box::pin(async move {
        let file_id_str = file_id.to_string();
        let span = tracing::Span::current();
        span.record("file_id", &file_id_str);

        // NOTE: Intentionally skipping authorization checks for token estimation.
        // TODO: Re-introduce authorization once per-file ownership is implemented.
        let _ = me_user; // Keep parameter for API compatibility and future auth checks.
        let file_upload = FileUploads::find_by_id(*file_id)
            .one(&app_state.db)
            .await
            .wrap_err(format!("Failed to query file upload with ID {}", file_id))?
            .wrap_err(format!("File upload not found for ID {}", file_id))?;

        span.record("filename", &file_upload.filename);
        span.record(
            "file_storage_provider_id",
            &file_upload.file_storage_provider_id,
        );

        // Get the file storage provider
        let file_storage = app_state
            .file_storage_providers
            .get(&file_upload.file_storage_provider_id)
            .ok_or_eyre(format!(
                "File storage provider not found: {}",
                file_upload.file_storage_provider_id
            ))?;

        // Use unified caching function
        match get_uploaded_file_cached(app_state, &file_upload, file_storage, sharepoint_ctx).await
        {
            Ok(file_contents) => {
                let file_type = match &file_contents.content {
                    FileContent::Text(t) => {
                        span.record("file_type", "text");
                        format!("text ({} chars)", t.len())
                    }
                    FileContent::Image {
                        raw_bytes,
                        mime_type,
                    } => {
                        span.record("file_type", "image");
                        format!("image ({} bytes, {})", raw_bytes.len(), mime_type)
                    }
                    FileContent::ReferenceOnly => {
                        span.record("file_type", "reference_only");
                        "reference-only file".to_string()
                    }
                };

                tracing::debug!(
                    file_id = %file_id,
                    filename = %file_upload.filename,
                    file_type = %file_type,
                    "Successfully processed file"
                );

                Ok(Some(file_contents))
            }
            Err(err) => {
                tracing::warn!(
                    file_id = %file_id,
                    filename = %file_upload.filename,
                    error = %err,
                    "Failed to process file - returning None"
                );
                span.record("error", true);

                // On error, return None instead of placeholder
                // Caller decides how to handle missing files
                Ok(None)
            }
        }
    })
}

/// Process multiple files in parallel with caching.
///
/// This function is boxed to reduce stack usage, as it has a deep async call chain.
#[instrument(
    skip_all,
    fields(
        num_files = tracing::field::Empty,
        successful_files = tracing::field::Empty,
        failed_files = tracing::field::Empty,
        had_error = tracing::field::Empty,
    )
)]
pub fn process_files_parallel_cached<'a>(
    app_state: &'a AppState,
    policy: &'a PolicyEngine,
    me_user: &'a MeProfile,
    file_ids: &'a [Uuid],
    sharepoint_ctx: Option<SharepointContext<'a>>,
) -> std::pin::Pin<
    Box<
        dyn std::future::Future<Output = Result<Vec<FileContentsForGeneration>, Report>>
            + Send
            + 'a,
    >,
> {
    Box::pin(async move {
        let span = tracing::Span::current();
        span.record("num_files", file_ids.len());
        tracing::debug!(num_files = file_ids.len(), "Processing files in parallel");

        // Process all files in parallel
        let futures = file_ids.iter().map(|file_id| {
            let sharepoint_ctx_ref = sharepoint_ctx.as_ref();
            let pipeline_semaphore = app_state.file_processing_pipeline_semaphore.clone();

            async move {
                let _pipeline_permit = pipeline_semaphore
                    .acquire_owned()
                    .await
                    .wrap_err("File processing pipeline semaphore closed")?;

                process_single_file_cached(app_state, policy, me_user, file_id, sharepoint_ctx_ref)
                    .await
            }
        });

        let results: Vec<Result<Option<FileContentsForGeneration>, Report>> =
            futures::future::join_all(futures).await;

        // Collect all results (including files that had parsing errors)
        let mut converted_files = vec![];

        for result in results {
            match result {
                Ok(Some(file_contents)) => converted_files.push(file_contents),
                Ok(None) => {
                    // This should not happen anymore, but keep for safety
                    tracing::warn!("Unexpected None result from file processing");
                }
                Err(err) => {
                    span.record("successful_files", converted_files.len());
                    span.record("had_error", true);
                    tracing::error!(error = %err, "Error processing file");
                    return Err(err);
                }
            }
        }

        span.record("successful_files", converted_files.len());

        tracing::debug!(
            num_files = file_ids.len(),
            processed = converted_files.len(),
            "Completed parallel file processing"
        );

        Ok(converted_files)
    })
}

#[cfg(test)]
mod tests {
    use super::{effective_detected_mime_type, effective_text_mime_type, parse_text_file_bytes};
    use crate::services::file_processor::XbergProcessor;

    static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../sqitch/deploy");

    /// # Test Categories
    /// - `uses-db`
    #[sqlx::test(migrator = "MIGRATOR")]
    async fn extraction_budget_skips_failed_files_and_preserves_cached_success(pool: sqlx::PgPool) {
        use super::*;
        use crate::config::AppConfig;
        use crate::frontend_environment::DeploymentVersion;
        use crate::models::file_upload::reserve_extraction_attempt;
        use sqlx::ConnectOptions;
        use std::sync::atomic::{AtomicUsize, Ordering};

        #[derive(Default)]
        struct Parser(AtomicUsize);

        #[async_trait::async_trait]
        impl crate::services::file_processor::FileProcessor for Parser {
            async fn parse_file(&self, _: Vec<u8>, _: Option<&str>) -> Result<String, Report> {
                if self.0.fetch_add(1, Ordering::SeqCst) < 3 {
                    eyre::bail!("test parser failure");
                }
                Ok("parsed".into())
            }
        }

        let config: AppConfig = AppConfig::config_schema_builder(None, false)
            .unwrap()
            .set_override(
                "database_url",
                pool.connect_options().to_url_lossy().to_string(),
            )
            .unwrap()
            .set_override(
                "file_storage_providers",
                std::collections::HashMap::<String, String>::new(),
            )
            .unwrap()
            .build()
            .unwrap()
            .try_deserialize()
            .unwrap();
        let mut state = AppState::new(config).await.unwrap();
        let parser = Arc::new(Parser::default());
        state.file_processor = parser.clone();
        state.file_type_detector = None;
        let storage = FileStorage::in_memory_azblob();
        let path = "budget.pdf";
        let mut writer = storage
            .upload_file_writer(path, Some("application/pdf"))
            .await
            .unwrap();
        writer.write("test bytes").await.unwrap();
        writer.close().await.unwrap();

        let insert = "INSERT INTO file_uploads (filename, file_storage_provider_id, file_storage_path, owner_user_id)
                      VALUES ('budget.pdf', 'test', 'budget.pdf', 'test') RETURNING id";
        let id: Uuid = sqlx::query_scalar(insert).fetch_one(&pool).await.unwrap();
        let load = |id| FileUploads::find_by_id(id).one(&state.db);
        let file = load(id).await.unwrap().unwrap();
        for _ in 0..3 {
            assert!(
                get_uploaded_file_cached(&state, &file, &storage, None)
                    .await
                    .is_err()
            );
        }
        // Both a stale snapshot and a freshly loaded row must skip the parser.
        let exhausted = load(id).await.unwrap().unwrap();
        for snapshot in [&file, &exhausted] {
            let contents = get_uploaded_file_cached(&state, snapshot, &storage, None)
                .await
                .unwrap();
            assert!(matches!(contents.content, FileContent::ReferenceOnly));
        }

        let id: Uuid = sqlx::query_scalar(insert).fetch_one(&pool).await.unwrap();
        let version = DeploymentVersion::from_env();
        for _ in 0..2 {
            assert!(
                reserve_extraction_attempt(&state.db, id, &version)
                    .await
                    .unwrap()
            );
        }
        for _ in 0..2 {
            let file = load(id).await.unwrap().unwrap();
            let contents = get_uploaded_file_cached(&state, &file, &storage, None)
                .await
                .unwrap();
            assert!(matches!(contents.content, FileContent::Text(text) if text == "parsed"));
        }
        assert_eq!(parser.0.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn extensionless_documents_extract_with_explicit_mime() {
        let cases = [
            (
                "html",
                " Text/HTML ; charset=utf-8 ",
                b"<p>HTML marker</p>".to_vec(),
                "HTML marker",
            ),
            (
                "json",
                "application/json",
                br#"{"value":"JSON marker"}"#.to_vec(),
                "JSON marker",
            ),
            (
                "pdf",
                "application/pdf",
                include_bytes!(
                    "../../tests/integration_tests/test_files/sample-report-compressed.pdf"
                )
                .to_vec(),
                "Multi-Page Report",
            ),
            (
                "document",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                include_bytes!("../../../../e2e-tests/test-files/minimal_libreoffice.docx")
                    .to_vec(),
                "Foo bar",
            ),
        ];
        for (filename, mime, bytes, expected) in cases {
            let mime = super::content_type_essence(mime).to_ascii_lowercase();
            assert!(super::supported_extensionless_mime_type(filename, &mime));
            let text = parse_text_file_bytes(&XbergProcessor, bytes, filename, Some(&mime))
                .await
                .unwrap();
            assert!(text.contains(expected), "{filename}: {text}");
            if filename == "html" {
                assert!(!text.contains("<p>"));
            }
        }
        assert!(
            parse_text_file_bytes(
                &XbergProcessor,
                b"%PDF-1.7\nInvalid PDF with ASCII prefix".to_vec(),
                "pdf",
                Some("application/pdf")
            )
            .await
            .is_err()
        );
    }

    #[test]
    fn text_prefix_handles_boundaries_and_binary_data() {
        use super::has_text_prefix;
        for bytes in [b"".as_slice(), b"a", "Grüße".as_bytes()] {
            assert!(has_text_prefix(bytes));
        }
        for bytes in [b"a\0b".as_slice(), b"a\xff", b"a\xe2\x82"] {
            assert!(!has_text_prefix(bytes));
        }
        for character in ["é", "€", "🦀"] {
            for offset in 1..character.len() {
                let mut bytes = vec![b'a'; 8192 - offset];
                bytes.extend_from_slice(character.as_bytes());
                assert!(has_text_prefix(&bytes));
                bytes.pop();
                assert!(!has_text_prefix(&bytes));
            }
        }
        let mut bytes = vec![b'a'; 8192];
        bytes.extend_from_slice(b"\0\xff");
        assert!(has_text_prefix(&bytes), "only the prefix is inspected");
        let mut bytes = vec![b'a'; 8191];
        bytes.extend_from_slice(b"\xe2x\x82");
        assert!(!has_text_prefix(&bytes));
    }

    const SVG: &[u8] = br##"<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60">
  <title>Quarterly totals</title>
  <rect x="10" y="20" width="30" height="30" fill="#4477aa"/>
  <text x="10" y="15">Q1</text>
</svg>
"##;

    #[test]
    fn only_png_jpeg_gif_and_webp_signatures_are_native_images() {
        use super::native_image_mime_type;
        let native: [(&[u8], &str); 5] = [
            (b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "image/png"),
            (b"\xff\xd8\xff\xe0\0\x10JFIF\0", "image/jpeg"),
            (b"GIF87a\x01\0\x01\0", "image/gif"),
            (b"GIF89a\x01\0\x01\0", "image/gif"),
            (b"RIFF\x1a\0\0\0WEBPVP8L", "image/webp"),
        ];
        for (bytes, mime_type) in native {
            assert_eq!(native_image_mime_type(bytes), Some(mime_type), "{bytes:?}");
        }
        let other: [(&str, &[u8]); 12] = [
            ("svg", SVG),
            (
                "svg without declaration",
                b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            ),
            ("bmp", b"BM\x46\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0"),
            ("tiff, little endian", b"II*\0\x08\0\0\0\0\0\0\0"),
            ("tiff, big endian", b"MM\0*\0\0\0\x08\0\0\0\0"),
            ("ico", b"\0\0\x01\0\x01\0\x10\x10\0\0\x01\0"),
            ("empty", b""),
            ("text under an image name", b"not an image"),
            ("cut-off png signature", b"\x89PNG"),
            ("cut-off jpeg signature", b"\xff\xd8"),
            ("gif of an unknown version", b"GIF90a\x01\0\x01\0"),
            ("riff that is no webp", b"RIFF\x24\0\0\0WAVEfmt "),
        ];
        for (name, bytes) in other {
            assert_eq!(native_image_mime_type(bytes), None, "{name}");
        }
    }

    /// What a file named or typed as an image, but none a model takes, is
    /// read as: an SVG is its source text, a raster of another format is none.
    #[tokio::test]
    async fn non_native_images_are_text_or_nothing() {
        use super::has_text_prefix;
        assert!(has_text_prefix(SVG));
        let text = parse_text_file_bytes(
            &XbergProcessor,
            SVG.to_vec(),
            "chart.svg",
            Some("text/plain"),
        )
        .await
        .unwrap();
        assert_eq!(text, std::str::from_utf8(SVG).unwrap().trim_end());
        // An empty file reads as empty text.
        assert_eq!(
            parse_text_file_bytes(&XbergProcessor, Vec::new(), "empty.png", Some("text/plain"))
                .await
                .unwrap(),
            ""
        );
        assert!(has_text_prefix(b"not an image"));
        for bytes in [
            b"BM\x46\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0".as_slice(),
            b"II*\0\x08\0\0\0\0\0\0\0",
            b"MM\0*\0\0\0\x08\0\0\0\0",
            b"\0\0\x01\0\x01\0\x10\x10\0\0\x01\0",
        ] {
            assert!(!has_text_prefix(bytes));
        }
    }

    #[test]
    fn extensionless_names_use_supported_mime_capabilities() {
        use super::{is_eml_file, is_image_file, supported_extensionless_mime_type};
        for name in ["png", "pdf", "eml", "report", ".hidden", "report."] {
            assert!(!is_image_file(name));
            assert!(!is_eml_file(name));
            for mime in [
                "application/pdf",
                "image/png",
                "text/html",
                "application/json",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ] {
                assert!(supported_extensionless_mime_type(name, mime));
            }
            assert!(!supported_extensionless_mime_type(
                name,
                "application/octet-stream"
            ));
            assert!(!supported_extensionless_mime_type(
                name,
                "application/unknown"
            ));
        }
        assert!(!supported_extensionless_mime_type(
            "report.ldt",
            "application/pdf"
        ));
        assert!(is_image_file("photo.PNG"));
        assert!(is_eml_file("message.EML"));
    }

    #[test]
    fn shared_tokenizer_preserves_both_encoding_modes_across_threads() {
        // A fresh instance is an independent baseline, not another production owner.
        let baseline = tiktoken_rs::o200k_base().unwrap();
        let inputs = [
            "",
            "Hello, world!",
            "<|endoftext|> and <|fim_suffix|>",
            "Grüße aus Berlin. 東京 العربية 🦀",
            r#"{"name":"lookup","parameters":{"type":"object","properties":{"q":{"type":"string"}}}}"#,
            r#"{"results":[{"title":"Synthetic response","content":"Repeated tool output"}]}"#,
        ];
        let expected: Vec<_> = inputs
            .iter()
            .map(|text| {
                (
                    baseline.encode_ordinary(text),
                    baseline.encode_with_special_tokens(text),
                )
            })
            .collect();
        assert_ne!(expected[2].0.len(), expected[2].1.len());
        std::thread::scope(|scope| {
            for worker in 0..16 {
                let expected = &expected;
                scope.spawn(move || {
                    let shared = super::shared_tokenizer();
                    assert!(std::ptr::eq(shared, tiktoken_rs::o200k_base_singleton()));
                    for (text, (ordinary, special)) in inputs.iter().zip(expected) {
                        assert_eq!(shared.encode_ordinary(text), *ordinary);
                        assert_eq!(shared.encode_with_special_tokens(text), *special);
                        assert_eq!(crate::services::file_context::tokens(text), ordinary.len());
                        let distinct = format!("{worker}: {text}");
                        assert_eq!(
                            crate::services::file_context::tokens(&distinct),
                            shared.encode_ordinary(&distinct).len()
                        );
                    }
                });
            }
        });
    }

    #[test]
    fn effective_text_mime_type_forces_eml_to_message_rfc822() {
        assert_eq!(
            effective_text_mime_type("message.eml", Some("text/plain; charset=utf-8")).as_deref(),
            Some("message/rfc822")
        );
        assert_eq!(
            effective_text_mime_type("message.EML", Some("application/octet-stream")).as_deref(),
            Some("message/rfc822")
        );
        assert_eq!(
            effective_text_mime_type("message.eml", None).as_deref(),
            Some("message/rfc822")
        );
    }

    #[test]
    fn effective_text_mime_type_preserves_specific_eml_storage_type() {
        assert_eq!(
            effective_text_mime_type("message.eml", Some("message/rfc822")).as_deref(),
            Some("message/rfc822")
        );
    }

    #[test]
    fn effective_text_mime_type_treats_eml_text_html_as_email() {
        assert_eq!(
            effective_text_mime_type("message.eml", Some("text/html")).as_deref(),
            Some("message/rfc822")
        );
    }

    #[test]
    fn effective_text_mime_type_forces_eml_with_multipart_storage_type() {
        // Regression: a real `.eml` is often persisted under its own inner header
        // (`multipart/alternative`/`multipart/mixed`). xberg cannot parse those and the raw
        // content used to be counted, inflating a ~6k-token newsletter to hundreds of thousands.
        assert_eq!(
            effective_text_mime_type("digest.eml", Some("multipart/alternative")).as_deref(),
            Some("message/rfc822")
        );
        assert_eq!(
            effective_text_mime_type("thread.eml", Some("multipart/mixed; boundary=abc"))
                .as_deref(),
            Some("message/rfc822")
        );
    }

    #[test]
    fn effective_text_mime_type_preserves_non_eml_storage_type() {
        assert_eq!(
            effective_text_mime_type("notes.txt", Some("text/plain; charset=utf-8")).as_deref(),
            Some("text/plain")
        );
        assert_eq!(effective_text_mime_type("notes.txt", None), None);
    }

    #[test]
    fn detected_mime_type_keeps_eml_compatibility_override() {
        assert_eq!(
            effective_detected_mime_type("message.eml", "text/plain"),
            "message/rfc822"
        );
        assert_eq!(
            effective_detected_mime_type("report.pdf", "application/pdf"),
            "application/pdf"
        );
    }

    #[tokio::test]
    async fn parse_text_file_bytes_treats_eml_with_missing_storage_type_as_email() {
        let eml_bytes = br#"From: Sender <sender@example.com>
To: Recipient <recipient@example.com>
Subject: Persisted EML MIME fallback
Date: Mon, 18 May 2026 03:32:14 +0000
MIME-Version: 1.0
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: 7bit

<html><body><p>Persisted EML body token.</p></body></html>
"#
        .to_vec();

        let extracted = parse_text_file_bytes(&XbergProcessor, eml_bytes, "digest.eml", None)
            .await
            .expect("expected .eml to parse through the email extractor");

        assert!(extracted.contains("Persisted EML MIME fallback"));
        assert!(extracted.contains("sender@example.com"));
        assert!(extracted.contains("Persisted EML body token."));
        assert!(
            !extracted.contains("Content-Transfer-Encoding"),
            "raw MIME headers leaked into extracted content:\n{extracted}"
        );
        assert!(
            !extracted.contains("<html>"),
            "raw HTML leaked into extracted content:\n{extracted}"
        );
    }
}
