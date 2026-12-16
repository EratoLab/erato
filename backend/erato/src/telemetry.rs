use crate::config::{AppConfig, LoggingFormat};
use eyre::Result;
use opentelemetry::KeyValue;
use opentelemetry::trace::TracerProvider as _;
use opentelemetry_otlp::WithExportConfig;
use opentelemetry_sdk::{Resource, trace::SdkTracerProvider};
use opentelemetry_semantic_conventions::resource::SERVICE_NAME;
use std::collections::HashMap;
use std::str::FromStr;
use tracing_subscriber::filter::Directive;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, Registry};

mod log_redaction;
use log_redaction::RedactingFormatter;

/// Returns the map of custom tracing groups.
///
/// These groups allow enabling logs for a collection of modules using a single key.
/// For example, enabling `erato_system::langfuse` will enable logs for all modules
/// associated with the Langfuse integration.
fn get_tracing_groups() -> HashMap<&'static str, Vec<&'static str>> {
    let mut groups = HashMap::new();
    // "langfuse" group covers the service and relevant actors
    groups.insert(
        "erato_system::langfuse",
        vec![
            "erato::services::langfuse",
            "erato::actors::langfuse_worker",
        ],
    );
    groups
}

/// Expands a filter string by replacing group names with their constituent modules.
///
/// This function checks `get_tracing_groups()` to see if any part of the filter string
/// matches a defined group. If it does, it appends the list of modules in that group
/// to the filter, preserving the log level specified for the group.
///
/// # Example
/// If `erato_system::langfuse` is a group containing `erato::services::langfuse`,
/// a filter string `info,erato_system::langfuse=debug` will be expanded to:
/// `info,erato_system::langfuse=debug,erato::services::langfuse=debug`
fn expand_env_filter(filter_str: String) -> String {
    let groups = get_tracing_groups();
    let mut new_filter_parts = Vec::new();

    for part in filter_str.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }

        // Try to parse target=level or just target/level
        // We assume the part before '=' is the target if '=' exists
        let (target, level_suffix) = if let Some((t, l)) = part.split_once('=') {
            (t, Some(format!("={}", l)))
        } else {
            // It could be just a level (info) or a target (my_module)
            // If it's a known group name, treat it as target.
            if groups.contains_key(part) {
                (part, None)
            } else {
                // Just pass it through
                new_filter_parts.push(part.to_string());
                continue;
            }
        };

        if let Some(modules) = groups.get(target) {
            // It's a group!
            // Add the group itself (so explicit target logging works)
            new_filter_parts.push(format!(
                "{}{}",
                target,
                level_suffix.clone().unwrap_or_default()
            ));

            // Add all member modules
            for module in modules {
                new_filter_parts.push(format!(
                    "{}{}",
                    module,
                    level_suffix.clone().unwrap_or_default()
                ));
            }
        } else {
            new_filter_parts.push(part.to_string());
        }
    }

    new_filter_parts.join(",")
}

/// Keeps the MCP SDK's own logs at `info` unless the filter names `rmcp`
/// itself. At `debug` the SDK logs every message it receives, with its
/// parameters: a URL elicitation's URL, which may carry a one-time token,
/// tool arguments and results. `RUST_LOG=debug` alone must not export those
/// to stdout or the OpenTelemetry collector; naming `rmcp` (such as
/// `rmcp=debug`) is a deliberate choice to see them.
pub(crate) fn quiet_mcp_request_logs(filter: String) -> String {
    let names_rmcp = filter.split(',').any(|part| {
        let target = part.trim().split('=').next().unwrap_or_default();
        target == "rmcp" || target.starts_with("rmcp::")
    });
    if names_rmcp {
        filter
    } else if filter.trim().is_empty() {
        "rmcp=info".to_string()
    } else {
        format!("{filter},rmcp=info")
    }
}

/// Whether an event or span may be recorded at all. The MCP SDK's below
/// INFO never are, whatever `RUST_LOG` says, span directives such as
/// `[serve_inner]=debug` included: at DEBUG the SDK logs every message it
/// receives with its parameters (a URL elicitation's URL, which may hold a
/// one-time token, tool arguments and results).
fn outside_mcp_sdk_detail(metadata: &tracing::Metadata<'_>) -> bool {
    let target = metadata.target();
    let sdk = target == "rmcp" || target.starts_with("rmcp::");
    !(sdk && *metadata.level() > tracing::Level::INFO)
}

/// The hard per-layer filter of [`outside_mcp_sdk_detail`], set on every
/// output layer beside its `RUST_LOG` filter.
pub(crate) fn without_mcp_sdk_detail()
-> tracing_subscriber::filter::FilterFn<fn(&tracing::Metadata<'_>) -> bool> {
    tracing_subscriber::filter::filter_fn(
        outside_mcp_sdk_detail as fn(&tracing::Metadata<'_>) -> bool,
    )
}

/// Guard struct that shuts down the OpenTelemetry tracer provider when dropped.
/// This ensures that all spans are exported before the application exits.
pub struct TelemetryGuard;

impl Drop for TelemetryGuard {
    fn drop(&mut self) {
        // opentelemetry::global::shutdown_tracer_provider();
        // NOTE: As of opentelemetry 0.22+, global::shutdown_tracer_provider is removed.
        // opentelemetry_otlp installs a global provider, which should be flushed on shutdown.
        // For now, we rely on process termination or manual flushing if we had the provider handle.
    }
}

/// Initializes the telemetry subsystem.
///
/// This sets up:
/// 1.  **Environment Filter**: Reads `RUST_LOG` and expands any custom tracing groups.
/// 2.  **Stdout Layer**: Configures standard logging to stdout with formatting.
/// 3.  **OpenTelemetry Layer**: Configures OTLP export (if enabled in config) to send traces to a collector.
/// 4.  **Tokio Console Layer**: Adds tokio-console support (if the feature is enabled).
///
/// Returns a `TelemetryGuard` that must be kept alive for the duration of the application
/// to ensure proper shutdown of the tracer provider.
pub fn init_telemetry(config: &AppConfig) -> Result<TelemetryGuard> {
    // 1. Setup Environment Filter
    let rust_log = std::env::var("RUST_LOG").unwrap_or_else(|_| "info".to_string());
    let expanded_filter = quiet_mcp_request_logs(expand_env_filter(rust_log));

    // When tokio-console is enabled, we need to enable tokio and runtime tracing
    #[cfg(feature = "tokio-console")]
    let expanded_filter = format!("{},tokio=trace,runtime=trace", expanded_filter);

    let env_filter = EnvFilter::new(expanded_filter.clone());

    // 2. Setup Stdout Layer
    let fmt_layer = match config.logging.format {
        LoggingFormat::Plain => tracing_subscriber::fmt::layer()
            .event_format(RedactingFormatter::new(
                tracing_subscriber::fmt::format()
                    .with_target(true)
                    .with_thread_ids(true)
                    .with_line_number(true)
                    .with_file(true)
                    .compact(),
                false,
            ))
            // Formatter failures must not trigger a fallback containing raw event fields.
            .log_internal_errors(false)
            .with_filter(env_filter)
            .with_filter(without_mcp_sdk_detail())
            .boxed(),
        LoggingFormat::Json => tracing_subscriber::fmt::layer()
            .json()
            .event_format(RedactingFormatter::new(
                tracing_subscriber::fmt::format()
                    .json()
                    .with_target(true)
                    .with_thread_ids(true)
                    .with_line_number(true)
                    .with_file(true),
                true,
            ))
            // Formatter failures must not trigger a fallback containing raw event fields.
            .log_internal_errors(false)
            .with_filter(env_filter)
            .with_filter(without_mcp_sdk_detail())
            .boxed(),
    };

    // 3. Setup OTEL Layer (if enabled)
    let otel_layer = if config.integrations.otel.enabled {
        let resource = Resource::builder()
            .with_attributes(vec![KeyValue::new(
                SERVICE_NAME,
                config.integrations.otel.service_name.clone(),
            )])
            .build();

        let exporter = match config.integrations.otel.protocol.as_str() {
            "grpc" => opentelemetry_otlp::SpanExporter::builder()
                .with_tonic()
                .with_endpoint(&config.integrations.otel.endpoint)
                .build()?,
            _ => {
                // Default to http
                opentelemetry_otlp::SpanExporter::builder()
                    .with_http()
                    .with_endpoint(&config.integrations.otel.endpoint)
                    .build()?
            }
        };

        let tracer_provider = SdkTracerProvider::builder()
            .with_batch_exporter(exporter)
            .with_resource(resource)
            .build();

        let tracer = tracer_provider.tracer("erato-backend");
        let otel_env_filter = EnvFilter::new(expanded_filter)
            .add_directive(Directive::from_str("otel::tracing=trace")?);
        Some(
            tracing_opentelemetry::layer()
                .with_tracer(tracer)
                .with_filter(otel_env_filter)
                .with_filter(without_mcp_sdk_detail()),
        )
    } else {
        None
    };

    // 4. Setup Langfuse OTEL Layer (Experimental)
    // Disabled for now

    // Capture explicitly marked spans independently of the application log filter.
    // This avoids recording arbitrary dependency spans or request contents.
    let registry = Registry::default();
    #[cfg(feature = "profiling-dial9")]
    let registry = registry.with(
        dial9_utils::tracing_layer::Dial9TracingLayer::new().with_filter(
            tracing_subscriber::filter::filter_fn(|metadata| {
                metadata.is_span() && metadata.fields().field("dial9").is_some()
            }),
        ),
    );

    // 5. Init Registry with optional Tokio Console Layer
    #[cfg(feature = "tokio-console")]
    {
        let console_layer = console_subscriber::spawn();
        registry
            .with(fmt_layer)
            .with(otel_layer)
            .with(console_layer)
            .init();
    }

    #[cfg(not(feature = "tokio-console"))]
    {
        registry.with(fmt_layer).with(otel_layer).init();
    }

    Ok(TelemetryGuard)
}

#[cfg(test)]
mod mcp_request_log_tests {
    use super::quiet_mcp_request_logs;

    #[test]
    fn the_mcp_sdk_stays_at_info_unless_named() {
        assert_eq!(quiet_mcp_request_logs("info".into()), "info,rmcp=info");
        assert_eq!(quiet_mcp_request_logs("debug".into()), "debug,rmcp=info");
        assert_eq!(
            quiet_mcp_request_logs("info,erato=trace".into()),
            "info,erato=trace,rmcp=info"
        );
        assert_eq!(quiet_mcp_request_logs(String::new()), "rmcp=info");
        // Named on purpose: left as written.
        assert_eq!(quiet_mcp_request_logs("rmcp=debug".into()), "rmcp=debug");
        assert_eq!(
            quiet_mcp_request_logs("info, rmcp::service=trace".into()),
            "info, rmcp::service=trace"
        );
        // A target that only starts with the letters is not the SDK.
        assert_eq!(
            quiet_mcp_request_logs("rmcpx=debug".into()),
            "rmcpx=debug,rmcp=info"
        );
    }
}

#[cfg(test)]
mod mcp_sdk_detail_tests {
    use super::without_mcp_sdk_detail;
    use std::sync::{Arc, Mutex};
    use tracing_subscriber::{EnvFilter, Layer, Registry, layer::SubscriberExt};

    #[derive(Clone, Default)]
    struct Captured(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Captured {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// What a layer with `directives`, and the hard filter or not, records
    /// of an SDK request log inside the SDK's span and a chat's span.
    fn logged(directives: &str, hard: bool) -> String {
        let captured = Captured::default();
        let writer = captured.clone();
        let layer = tracing_subscriber::fmt::layer()
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .with_filter(EnvFilter::new(directives));
        let emit = || {
            let sdk = tracing::info_span!(target: "rmcp::service", "serve_inner");
            let _sdk = sdk.enter();
            let chat = tracing::info_span!("generation", chat_id = 7);
            let _chat = chat.enter();
            tracing::debug!(
                target: "rmcp::service",
                "received request url=http://x/view/TOKENk3J9xQ2mZ8vR4tY7wP1nB6cH"
            );
            tracing::trace!(target: "rmcp::transport", "event data TOKENk3J9xQ2mZ8vR4tY7wP1nB6cH");
            tracing::info!(target: "rmcp::service", "service ready");
            tracing::debug!(target: "erato::services::mcp_elicitation", "erato detail");
        };
        if hard {
            let subscriber = Registry::default().with(layer.with_filter(without_mcp_sdk_detail()));
            tracing::subscriber::with_default(subscriber, emit);
        } else {
            let subscriber = Registry::default().with(layer);
            tracing::subscriber::with_default(subscriber, emit);
        }
        String::from_utf8(captured.0.lock().unwrap().clone()).unwrap()
    }

    #[test]
    fn no_directive_brings_back_the_sdk_s_request_logs() {
        for directives in [
            "[serve_inner]=debug",
            "[{chat_id}]=debug",
            "[serve_inner]=trace,[generation]=trace",
            "rmcp=trace",
            "debug,rmcp::service=trace",
            "trace",
        ] {
            // Without the hard filter, each of these logs the request.
            assert!(
                logged(directives, false).contains("TOKENk3J9xQ2mZ8vR4tY7wP1nB6cH"),
                "control {directives}"
            );
            let logs = logged(directives, true);
            assert!(
                !logs.contains("TOKENk3J9xQ2mZ8vR4tY7wP1nB6cH"),
                "{directives}: {logs}"
            );
        }
        // The SDK's INFO and Erato's own detail still come through.
        let logs = logged("debug", true);
        assert!(logs.contains("service ready"), "{logs}");
        assert!(logs.contains("erato detail"), "{logs}");
    }
}
