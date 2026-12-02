use super::starting_assistant::{
    AUDIENCE_GROUP_ID, REVIEWER_GROUP_ID, create_source_assistant, publish_hub_version,
    starting_assistant_app_config,
};
use crate::{
    test_app_state,
    test_utils::{JwtTokenBuilder, TEST_USER_ISSUER, TestRequestAuthExt, create_test_server},
};
use axum::http::StatusCode;
use axum_test::TestServer;
use serde_json::{Value, json};
use sqlx::{Pool, Postgres};

const PINS: &str = "/api/v1beta/me/assistant-pins";

async fn set(server: &TestServer, token: &str, id: &str, pinned: bool) -> StatusCode {
    server
        .put(PINS)
        .with_bearer_token(token)
        .json(&json!({"assistant_id":id,"pinned":pinned}))
        .await
        .status_code()
}

async fn read(server: &TestServer, token: &str) -> Vec<Value> {
    let response = server.get(PINS).with_bearer_token(token).await;
    response.assert_status_ok();
    response.json::<Value>()["assistants"]
        .as_array()
        .unwrap()
        .clone()
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn personal_pins_follow_publication_and_access(pool: Pool<Postgres>) {
    let mut config = starting_assistant_app_config();
    config.frontend.pinned_assistants_limit = 1;
    let app = test_app_state(config, pool.clone()).await;
    let server = create_test_server(app.clone());
    let owner = erato::models::user::get_or_create_user(
        &app.db,
        TEST_USER_ISSUER,
        "owner",
        Some("owner@example.com"),
    )
    .await
    .unwrap();
    let token = |name: &str, group: &str| {
        JwtTokenBuilder::new()
            .subject(name)
            .email(format!("{name}@example.com"))
            .groups(vec![group.into()])
            .build()
    };
    let owner_token = token("owner", "owners");
    let reviewer = token("reviewer", REVIEWER_GROUP_ID);
    let viewer = token("viewer", AUDIENCE_GROUP_ID);
    let source = create_source_assistant(&app, &owner.id.to_string(), "Assistant")
        .await
        .id
        .to_string();
    let other = create_source_assistant(&app, &owner.id.to_string(), "Other")
        .await
        .id
        .to_string();
    let v1 = publish_hub_version(
        &server,
        &owner_token,
        &reviewer,
        &source,
        "1.0.0",
        AUDIENCE_GROUP_ID,
    )
    .await;
    let live = v1["assistant_id"].as_str().unwrap();
    assert_eq!(
        set(&server, &viewer, &source, true).await,
        StatusCode::NOT_FOUND
    );
    for _ in 0..2 {
        assert_eq!(
            set(&server, &viewer, live, true).await,
            StatusCode::NO_CONTENT
        );
    }
    assert!(read(&server, &owner_token).await.is_empty());
    assert_eq!(
        set(&server, &owner_token, live, true).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        set(&server, &owner_token, live, false).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(read(&server, &viewer).await.len(), 1);

    let (a, b) = tokio::join!(
        set(&server, &owner_token, &source, true),
        set(&server, &owner_token, &other, true)
    );
    assert!(matches!(
        (a, b),
        (StatusCode::NO_CONTENT, StatusCode::CONFLICT)
            | (StatusCode::CONFLICT, StatusCode::NO_CONTENT)
    ));
    assert_eq!(read(&server, &owner_token).await.len(), 1);

    let viewer_user = erato::models::user::get_or_create_user(
        &app.db,
        TEST_USER_ISSUER,
        "viewer",
        Some("viewer@example.com"),
    )
    .await
    .unwrap();
    sqlx::query("INSERT INTO chats (owner_user_id, assistant_configuration) VALUES ($1, $2)")
        .bind(viewer_user.id.to_string())
        .bind(json!({"assistant_id":live}))
        .execute(&pool)
        .await
        .unwrap();
    let v2 = publish_hub_version(
        &server,
        &owner_token,
        &reviewer,
        &source,
        "2.0.0",
        AUDIENCE_GROUP_ID,
    )
    .await;
    assert_ne!(v1["assistant_id"], v2["assistant_id"]);
    assert_eq!(read(&server, &viewer).await[0]["id"], v2["assistant_id"]);
    let frequent = server
        .get("/api/v1beta/me/frequent_assistants?limit=1")
        .with_bearer_token(&viewer)
        .await;
    frequent.assert_status_ok();
    assert_eq!(
        frequent.json::<Value>()["assistants"][0]["id"],
        v2["assistant_id"]
    );
    let listing = server
        .get("/api/v1beta/assistants?sharing_relation=shared_with_user&include_published=true")
        .with_bearer_token(&viewer)
        .await;
    listing.assert_status_ok();
    let entries: Vec<Value> = listing.json();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["id"], v2["assistant_id"]);
    assert_eq!(entries[0]["can_edit"], false);
    sqlx::query("DELETE FROM share_grants WHERE resource_type = 'assistant' AND resource_id = $1")
        .bind(v2["assistant_id"].as_str().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    assert!(read(&server, &viewer).await.is_empty());
    let private = create_source_assistant(&app, &viewer_user.id.to_string(), "Personal")
        .await
        .id
        .to_string();
    assert_eq!(
        set(&server, &viewer, &private, true).await,
        StatusCode::NO_CONTENT
    );
}
