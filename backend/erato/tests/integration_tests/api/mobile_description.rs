use axum::http::StatusCode;
use erato::config::MobileIntuneConfig;
use serde_json::{Value, json};
use sqlx::{Pool, Postgres};

use crate::test_app_state;
use crate::test_utils::{create_test_server, hermetic_app_config};

const MOBILE_DESCRIPTION: &str = "/api/v1beta/mobile/description";

/// # Test Categories
/// - `uses-db`
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_mobile_description_publishes_intune_without_sign_in(pool: Pool<Postgres>) {
    let mut config = hermetic_app_config(None, None);
    config.mobile.intune = Some(MobileIntuneConfig {
        client_id: Some("6C3B2A10-1F2E-4D5C-8B7A-0123456789AB".into()),
        tenant_id: Some("a1b2c3d4-e5f6-4a5b-9c8d-7e6f5a4b3c2d".into()),
    });

    let server = create_test_server(test_app_state(config, pool).await);
    let response = server.get(MOBILE_DESCRIPTION).await;
    response.assert_status(StatusCode::OK);
    response.assert_header("content-type", "application/json");
    response.assert_header("cache-control", "public, max-age=300");
    assert_eq!(
        response.json::<Value>(),
        json!({ "intune": {
            "client_id": "6c3b2a10-1f2e-4d5c-8b7a-0123456789ab",
            "authority": "https://login.microsoftonline.com/a1b2c3d4-e5f6-4a5b-9c8d-7e6f5a4b3c2d"
        } })
    );
}

/// # Test Categories
/// - `uses-db`
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_mobile_description_without_intune_is_null(pool: Pool<Postgres>) {
    let server = create_test_server(test_app_state(hermetic_app_config(None, None), pool).await);
    let response = server.get(MOBILE_DESCRIPTION).await;
    response.assert_status(StatusCode::OK);
    response.assert_header("content-type", "application/json");
    response.assert_header("cache-control", "public, max-age=300");
    assert_eq!(response.json::<Value>(), json!({ "intune": null }));
}
