//! Compression of the server's responses.
//!
//! Customers run Erato behind proxies we do not control, so the server itself
//! compresses its responses instead of relying on whatever sits in front.

use axum::body::HttpBody as Body;
use axum::http::{HeaderMap, HeaderValue, Response, StatusCode, header};
use tower::ServiceBuilder;
use tower::layer::util::{Identity, Stack};
use tower::util::MapResponseLayer;
use tower_http::compression::predicate::{Predicate, SizeAbove};
use tower_http::compression::{CompressionBody, CompressionLayer};

/// Smaller responses gain less from compression than the encoding costs.
const MIN_COMPRESSED_SIZE_BYTES: u16 = 1024;

type FinishEncoded<B> = fn(Response<CompressionBody<B>>) -> Response<CompressionBody<B>>;
pub type CompressionLayers<P, B> =
    ServiceBuilder<Stack<CompressionLayer<P>, Stack<MapResponseLayer<FinishEncoded<B>>, Identity>>>;

/// Compresses the responses `predicate` picks and labels the encoded ones.
pub fn compression_layer<P, B>(predicate: P) -> CompressionLayers<P, B>
where
    P: Predicate,
    B: Body,
{
    ServiceBuilder::new()
        .map_response(finish_encoded_response as FinishEncoded<B>)
        .layer(CompressionLayer::new().compress_when(predicate))
}

fn is_complete_and_large<B: Body>(response: &Response<B>) -> bool {
    response.status() == StatusCode::OK
        && SizeAbove::new(MIN_COMPRESSED_SIZE_BYTES).should_compress(response)
}

fn is_json(essence: &str) -> bool {
    essence == "application/json" || essence.ends_with("+json")
}

/// Which responses the server compresses on the fly: complete responses of
/// text-like content without a precompressed copy (HTML, compiled translation
/// catalogs, theme and kit files, bundles built without copies).
#[derive(Clone, Copy, Debug, Default)]
pub struct CompressibleResponse;

impl Predicate for CompressibleResponse {
    fn should_compress<B>(&self, response: &Response<B>) -> bool
    where
        B: Body,
    {
        is_compressible_content_type(response.headers()) && is_complete_and_large(response)
    }
}

/// Which API responses the server compresses: complete JSON bodies, such as a
/// chat history of several megabytes. Tagged responses and downloads keep
/// their bytes: their clients compare them with the tag and Content-Length.
#[derive(Clone, Copy, Debug, Default)]
pub struct CompressibleApiResponse;

impl Predicate for CompressibleApiResponse {
    fn should_compress<B>(&self, response: &Response<B>) -> bool
    where
        B: Body,
    {
        let headers = response.headers();
        content_type_essence(headers).is_some_and(|essence| is_json(&essence))
            && !headers.contains_key(header::ETAG)
            && !headers.contains_key(header::CONTENT_DISPOSITION)
            && is_complete_and_large(response)
    }
}

fn content_type_essence(headers: &HeaderMap) -> Option<String> {
    let content_type = headers.get(header::CONTENT_TYPE)?.to_str().ok()?;
    Some(
        content_type
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase(),
    )
}

fn is_compressible_content_type(headers: &HeaderMap) -> bool {
    let Some(essence) = content_type_essence(headers) else {
        return false;
    };
    if essence == "text/event-stream" {
        return false;
    }
    is_json(&essence)
        || essence.starts_with("text/")
        || essence.ends_with("+xml")
        || matches!(
            essence.as_str(),
            "application/javascript"
                | "application/xml"
                | "application/wasm"
                | "image/x-icon"
                | "image/vnd.microsoft.icon"
                | "font/ttf"
                | "font/otf"
        )
}

/// Runs after compression. An encoded response is a different representation
/// than the file on disk: its entity tag becomes weak (so a byte-range request
/// never pairs it with uncompressed bytes), and caches must key it by
/// Accept-Encoding (precompressed copies are not marked by the compression
/// layer, which leaves encoded responses alone).
pub fn finish_encoded_response<B>(mut response: Response<B>) -> Response<B> {
    if !response.headers().contains_key(header::CONTENT_ENCODING) {
        return response;
    }
    let headers = response.headers_mut();
    // Ranges are only served from the uncompressed file.
    headers.remove(header::ACCEPT_RANGES);
    if let Some(etag) = headers.get(header::ETAG).cloned()
        && !etag.as_bytes().starts_with(b"W/")
        && let Ok(weak) = HeaderValue::from_bytes(&[b"W/".as_slice(), etag.as_bytes()].concat())
    {
        headers.insert(header::ETAG, weak);
    }
    ensure_vary_accept_encoding(headers);
    response
}

pub fn ensure_vary_accept_encoding(headers: &mut HeaderMap) {
    let already_varies = headers.get_all(header::VARY).iter().any(|value| {
        value.to_str().is_ok_and(|value| {
            value.split(',').any(|name| {
                name.trim().eq_ignore_ascii_case("accept-encoding") || name.trim() == "*"
            })
        })
    });
    if !already_varies {
        headers.append(header::VARY, HeaderValue::from_static("accept-encoding"));
    }
}
