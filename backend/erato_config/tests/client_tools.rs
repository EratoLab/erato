use erato_config::config::{ClientToolConfig, ClientToolsConfig, FacetsConfig};

#[test]
fn optional_client_tool_configuration_keeps_registration_and_facet_scope() {
    let schema = config::Config::builder()
        .add_source(config::File::from_str(
            r#"
[client_tools.tools.local_read]
name = "read_local_test_data"
namespace = "test_device"
description = "Read synthetic test data."
parameters = '{"type":"object"}'
requires_client_registration = true

[facets.facets.local_test]
display_name = "Local test data"
tool_call_allowlist = ["test_device/*"]
"#,
            config::FileFormat::Toml,
        ))
        .build()
        .unwrap();
    let client_tools: ClientToolsConfig = schema.get("client_tools").unwrap();
    let facets: FacetsConfig = schema.get("facets").unwrap();
    assert_eq!(client_tools.tools.len(), 1);
    for tool in client_tools.tools.values() {
        assert!(tool.requires_client_registration);
        assert_eq!(tool.namespace_or_default(), "test_device");
        let schema: serde_json::Value = serde_json::from_str(&tool.parameters).unwrap();
        assert_eq!(schema["type"], "object");
    }
    assert_eq!(
        facets.facets["local_test"].tool_call_allowlist,
        vec!["test_device/*"]
    );
    assert!(facets.tool_call_allowlist.is_empty());
}

#[test]
fn existing_client_tool_configuration_does_not_require_new_client_headers() {
    let tool: ClientToolConfig = serde_json::from_value(serde_json::json!({
        "name": "fetch_availability", "description": "Calendar read", "parameters": "{}"
    }))
    .unwrap();
    assert!(!tool.requires_client_registration);
}

#[test]
fn tools_without_durable_serialize_as_before() {
    let tool: ClientToolConfig = serde_json::from_value(serde_json::json!({
        "name": "fetch_availability", "description": "Calendar read", "parameters": "{}"
    }))
    .unwrap();
    assert!(tool.durable.is_none());
    assert!(
        serde_json::to_value(&tool)
            .unwrap()
            .get("durable")
            .is_none()
    );
    let durable: ClientToolConfig = serde_json::from_value(serde_json::json!({
        "name": "fetch_availability", "description": "Calendar read", "parameters": "{}",
        "durable": {"host_context": "outlook_mailbox"}
    }))
    .unwrap();
    let value = serde_json::to_value(&durable).unwrap();
    assert_eq!(value["durable"]["host_context"], "outlook_mailbox");
    assert_eq!(value["durable"]["attempt_expiry_secs"], 3600);
    assert_eq!(value["durable"]["claim_lease_secs"], 120);
}

fn migrate_client_tool(settings: &str) -> erato_config::config::AppConfig {
    let source = format!(
        r#"
[chat_provider]
provider_kind = "openai"
model_name = "gpt-4o"

[client_tools.tools.read]
name = "get_x"
namespace = "desktop"
description = "Reads x."
parameters = '{{"type":"object"}}'
{settings}
"#
    );
    let config: erato_config::config::AppConfig = config::Config::builder()
        .add_source(config::File::from_str(&source, config::FileFormat::Toml))
        .set_override("database_url", "postgres://localhost/test")
        .and_then(|builder| builder.set_override("environment", "test"))
        .and_then(|builder| builder.set_override("http_host", "127.0.0.1"))
        .and_then(|builder| builder.set_override("http_port", 3130))
        .and_then(|builder| builder.set_override("cleanup_enabled", false))
        .and_then(|builder| builder.set_override("cleanup_archived_max_age_days", 30))
        .and_then(|builder| {
            builder.set_override(
                "file_storage_providers",
                std::collections::HashMap::<String, String>::new(),
            )
        })
        .unwrap()
        .build()
        .unwrap()
        .try_deserialize()
        .unwrap();
    config.migrate()
}

#[test]
fn a_client_tool_title_is_optional() {
    assert_eq!(
        migrate_client_tool("").client_tools.tools["read"].title,
        None
    );
    assert_eq!(
        migrate_client_tool("title = 'Get x'").client_tools.tools["read"]
            .title
            .as_deref(),
        Some("Get x")
    );
}

#[test]
#[should_panic(expected = "Client tool 'desktop/get_x': title must not be blank")]
fn a_blank_client_tool_title_is_rejected() {
    migrate_client_tool("title = '   '");
}

#[test]
#[should_panic(expected = "Client tool 'desktop/get_x': title must not be blank")]
fn a_client_tool_title_with_a_control_character_is_rejected() {
    migrate_client_tool("title = \"Get\\nx\"");
}

#[test]
#[should_panic(expected = "Client tool 'desktop/get_x': title must not be blank")]
fn a_client_tool_title_with_a_bidi_control_is_rejected() {
    migrate_client_tool("title = \"Get\\u202Ex\"");
}

#[test]
#[should_panic(expected = "Client tool 'desktop/get_x': title must not be blank")]
fn a_client_tool_title_over_128_bytes_is_rejected() {
    migrate_client_tool(&format!("title = '{}'", "a".repeat(129)));
}

#[test]
fn a_client_tool_reads_only_when_its_config_says_so() {
    assert!(!migrate_client_tool("").client_tools.tools["read"].read_only);
    assert!(migrate_client_tool("read_only = true").client_tools.tools["read"].read_only);
}

#[test]
fn a_writing_client_tool_cannot_be_read_only() {
    for settings in [
        "read_only = true\ncalled_by = 'server'\nrequires_client_registration = true",
        "read_only = true\n[client_tools.tools.read.submission]",
        "read_only = true\nclient_actions = ['word.apply_document_plan']",
        "read_only = true\napproval = 'every_call'",
        "read_only = true\napproval = 'none'",
        "read_only = true\n[client_tools.tools.read.label]\naction = 'update'\nobject_kind = 'document'",
    ] {
        let result = std::panic::catch_unwind(|| migrate_client_tool(settings));
        let message = result
            .err()
            .and_then(|panic| panic.downcast::<String>().ok())
            .unwrap_or_else(|| panic!("{settings} loaded"));
        assert!(
            message.contains("Client tool 'desktop/get_x': read_only is not allowed"),
            "{settings}: {message}"
        );
    }
}

#[test]
fn a_client_tool_keeps_its_page_data_as_configured() {
    assert_eq!(
        migrate_client_tool("").client_tools.tools["read"].page_data,
        None
    );
    let tool = &migrate_client_tool(r#"page_data = '{"defaults":{"stayMinutes":60}}'"#)
        .client_tools
        .tools["read"];
    let data: serde_json::Value = serde_json::from_str(tool.page_data.as_deref().unwrap()).unwrap();
    assert_eq!(data["defaults"]["stayMinutes"], 60);
}

#[test]
fn page_data_that_is_no_json_object_or_too_large_is_rejected() {
    let large = format!(r#"page_data = '{{"text":"{}"}}'"#, "x".repeat(64 * 1024));
    for (settings, expected) in [
        ("page_data = '[1, 2]'", "page_data must be a JSON object"),
        ("page_data = '{'", "has unparseable JSON page_data"),
        (large.as_str(), "page_data is larger than 65536 bytes"),
    ] {
        let result = std::panic::catch_unwind(|| migrate_client_tool(settings));
        let message = result
            .err()
            .and_then(|panic| panic.downcast::<String>().ok())
            .unwrap_or_else(|| panic!("{settings} loaded"));
        assert!(
            message.contains(&format!("Client tool 'desktop/get_x' {expected}")),
            "{message}"
        );
    }
}
