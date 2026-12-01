use crate::test_app_state;
use crate::test_utils::{
    JwtTokenBuilder, TEST_USER_ISSUER, TestRequestAuthExt, create_test_server, hermetic_app_config,
};
use axum::http::StatusCode;
use erato::models::user::get_or_create_user;
use serde_json::{Value, json};
use sqlx::{Pool, Postgres, types::Uuid};

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn ownership_transfer_and_retained_access(pool: Pool<Postgres>) {
    for edit in [false, true] {
        let mut config = hermetic_app_config(None, None);
        config.assistants.enabled = true;
        config.assistants.enable_edit_sharing = edit;
        let state = test_app_state(config, pool.clone()).await;
        let owner = get_or_create_user(&state.db, TEST_USER_ISSUER, "outgoing", None)
            .await
            .unwrap();
        let recipient = get_or_create_user(&state.db, TEST_USER_ISSUER, "incoming", None)
            .await
            .unwrap();
        let server = create_test_server(state);
        let token = JwtTokenBuilder::new().subject("outgoing").build();
        let incoming = JwtTokenBuilder::new().subject("incoming").build();
        let source: Value = server
            .post("/api/v1beta/assistants")
            .json(&json!({"name":"Handoff","prompt":"Help"}))
            .with_bearer_token(&token)
            .await
            .json();
        let id = source["id"].as_str().unwrap();
        let base = format!("/api/v1beta/assistants/{id}");
        let transfer = format!("{base}/transfer-ownership");
        let choices: Vec<Value> = server
            .get(&format!("{base}/transfer-recipients?query=incom"))
            .with_bearer_token(&token)
            .await
            .json();
        assert_eq!(choices.len(), 1);
        assert_eq!(choices[0]["id"], recipient.id.to_string());
        for (target, status) in [
            (owner.id, StatusCode::BAD_REQUEST),
            (Uuid::new_v4(), StatusCode::NOT_FOUND),
        ] {
            server
                .post(&transfer)
                .json(&json!({"recipient_user_id":target}))
                .with_bearer_token(&token)
                .await
                .assert_status(status);
        }
        let grant = |subject: Uuid| json!({"resource_type":"assistant","resource_id":id,"subject_type":"user","subject_id_type":"id","subject_id":subject,"role":"viewer"});
        server
            .post("/api/v1beta/share-grants")
            .json(&grant(owner.id))
            .with_bearer_token(&token)
            .await
            .assert_status(StatusCode::CREATED);
        if edit {
            server
                .post("/api/v1beta/share-grants")
                .json(&grant(recipient.id))
                .with_bearer_token(&token)
                .await
                .assert_status(StatusCode::CREATED);
        }
        let request = json!({"recipient_user_id":recipient.id});
        let first = server
            .post(&transfer)
            .json(&request)
            .with_bearer_token(&token);
        let second = server
            .post(&transfer)
            .json(&request)
            .with_bearer_token(&token);
        let (first, second) = tokio::join!(async { first.await }, async { second.await });
        let mut statuses = [first.status_code(), second.status_code()];
        statuses.sort();
        assert_eq!(statuses, [StatusCode::NO_CONTENT, StatusCode::FORBIDDEN]);
        let roles: Vec<String> = sqlx::query_scalar(
            "SELECT role FROM share_grants WHERE resource_id=$1 AND subject_id=$2",
        )
        .bind(id)
        .bind(owner.id.to_string())
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(roles, [if edit { "editor" } else { "viewer" }]);
        for (actor, owns, relation) in [
            (&incoming, true, "owned_by_user"),
            (&token, false, "shared_with_user"),
        ] {
            let detail: Value = server.get(&base).with_bearer_token(actor).await.json();
            assert_eq!(detail["can_transfer_ownership"], owns);
            assert_eq!(detail["can_share"], owns);
            assert_eq!(detail["can_edit"], owns || edit);
            let list: Vec<Value> = server
                .get(&format!(
                    "/api/v1beta/assistants?sharing_relation={relation}"
                ))
                .with_bearer_token(actor)
                .await
                .json();
            assert!(
                list.iter()
                    .any(|a| a["id"] == id && a["can_transfer_ownership"] == owns)
            );
        }
    }
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn ownership_editor_managed_direct_sharing(pool: Pool<Postgres>) {
    let mut config = hermetic_app_config(None, None);
    config.assistants.enabled = true;
    config.assistants.allow_editors_to_manage_sharing = true;
    let state = test_app_state(config, pool).await;
    let editor = get_or_create_user(&state.db, TEST_USER_ISSUER, "editor", None)
        .await
        .unwrap();
    let disabled = [(true, false), (false, true)].map(|(edit, manage)| {
        let mut deployment = state.clone();
        deployment.config.assistants.enable_edit_sharing = edit;
        deployment.config.assistants.allow_editors_to_manage_sharing = manage;
        create_test_server(deployment)
    });
    let server = create_test_server(state);
    let owner = JwtTokenBuilder::new().subject("owner").build();
    let member = JwtTokenBuilder::new()
        .subject("editor")
        .groups(vec!["editors".into()])
        .build();
    let create = || {
        server
            .post("/api/v1beta/assistants")
            .json(&json!({"name":"Sharing","prompt":"Help"}))
            .with_bearer_token(&owner)
    };
    let other: Value = create().await.json();
    let other_grant: Value = server.post("/api/v1beta/share-grants").with_bearer_token(&owner)
        .json(&json!({"resource_type":"assistant","resource_id":other["id"],"subject_type":"user","subject_id_type":"id","subject_id":editor.id,"role":"viewer"})).await.json();
    let unrelated = format!(
        "/api/v1beta/share-grants/{}",
        other_grant["id"].as_str().unwrap()
    );
    for (kind, id_type, subject) in [
        ("user", "id", editor.id.to_string()),
        (
            "organization_group",
            "organization_group_id",
            "editors".into(),
        ),
        ("organization", "organization_id", "__organization__".into()),
    ] {
        let source: Value = create().await.json();
        let id = source["id"].as_str().unwrap();
        let url = format!("/api/v1beta/assistants/{id}");
        let list = format!("/api/v1beta/share-grants?resource_type=assistant&resource_id={id}");
        let access: Value = server.post("/api/v1beta/share-grants").with_bearer_token(&owner)
            .json(&json!({"resource_type":"assistant","resource_id":id,"subject_type":kind,"subject_id_type":id_type,"subject_id":subject,"role":"editor"})).await.json();
        for deployment in &disabled {
            deployment
                .get(&list)
                .with_bearer_token(&member)
                .await
                .assert_status(StatusCode::FORBIDDEN);
        }
        let role_url = format!(
            "/api/v1beta/share-grants/{}",
            access["id"].as_str().unwrap()
        );
        let detail: Value = server.get(&url).with_bearer_token(&member).await.json();
        assert_eq!(detail["can_share"], true);
        assert_eq!(detail["can_transfer_ownership"], false);
        server
            .get(&list)
            .with_bearer_token(&member)
            .await
            .assert_status_ok();
        server
            .delete(&unrelated)
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::FORBIDDEN);
        server
            .put(&unrelated)
            .json(&json!({"role":"editor"}))
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::FORBIDDEN);
        server
            .post(&format!("{url}/transfer-ownership"))
            .json(&json!({"recipient_user_id":editor.id}))
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::FORBIDDEN);
        server
            .post(&format!("{url}/archive"))
            .json(&json!({}))
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::NOT_FOUND);
        let direct: Value = server.post("/api/v1beta/share-grants").with_bearer_token(&member)
            .json(&json!({"resource_type":"assistant","resource_id":id,"subject_type":"organization_group","subject_id_type":"organization_group_id","subject_id":"team","role":"viewer"})).await.json();
        let direct_url = format!(
            "/api/v1beta/share-grants/{}",
            direct["id"].as_str().unwrap()
        );
        server
            .put(&direct_url)
            .json(&json!({"role":"editor"}))
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::NO_CONTENT);
        server
            .delete(&direct_url)
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::NO_CONTENT);
        server
            .put(&role_url)
            .json(&json!({"role":"viewer"}))
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::NO_CONTENT);
        let after: Value = server.get(&url).with_bearer_token(&member).await.json();
        assert_eq!(after["can_edit"], false);
        assert_eq!(after["can_share"], false);
        server
            .get(&list)
            .with_bearer_token(&member)
            .await
            .assert_status(StatusCode::FORBIDDEN);
    }
}
