//! A submit sent again with the same `client_message_id` saves its message
//! once, starts no second answer and no second chat, and streams what the
//! original stream sent.

use super::*;
use crate::test_utils::MockLlmConfig;
use erato::config::{AppConfig, BudgetModelRate};
use erato::state::AppState;
use sea_orm::{PaginatorTrait, TransactionTrait};
use std::time::Duration;

const SUBMIT: &str = "/api/v1beta/me/messages/submitstream";
/// The header a client marks a resend with.
const RESEND: &str = "x-erato-resend";

async fn state_with_llm(
    pool: Pool<Postgres>,
    llm: Option<MockLlmConfig>,
) -> (AppState, MockServer) {
    let (config, server) = setup_mock_llm_server(llm).await;
    let state = test_app_state(config, pool).await;
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    (state, server)
}

/// A real listener, for requests that must run side by side.
async fn serve(state: &AppState) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let app: Router = router(state.clone())
        .split_for_parts()
        .0
        .with_state(state.clone());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (base_url, handle)
}

fn data_of(events: &[crate::test_utils::Event]) -> Vec<Value> {
    events
        .iter()
        .map(|event| serde_json::from_str(&event.data).unwrap())
        .collect()
}

fn data_of_text(body: &str) -> Vec<Value> {
    body.split("\n\n")
        .filter_map(|block| block.lines().find_map(|line| line.strip_prefix("data: ")))
        .filter_map(|data| serde_json::from_str(data).ok())
        .collect()
}

fn types(events: &[Value]) -> Vec<&str> {
    events
        .iter()
        .map(|event| event["message_type"].as_str().unwrap())
        .collect()
}

fn of_type<'a>(events: &'a [Value], message_type: &str) -> Vec<&'a Value> {
    events
        .iter()
        .filter(|event| event["message_type"] == message_type)
        .collect()
}

async fn submit(server: &TestServer, body: Value) -> Vec<Value> {
    let response = server
        .post(SUBMIT)
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&body)
        .await;
    response.assert_status_ok();
    data_of(&parse_sse_events(&response))
}

/// [`submit`], marked as the client's first resend.
async fn resend(server: &TestServer, body: Value) -> Vec<Value> {
    let response = server
        .post(SUBMIT)
        .with_bearer_token(TEST_JWT_TOKEN)
        .add_header(RESEND, "1")
        .json(&body)
        .await;
    response.assert_status_ok();
    data_of(&parse_sse_events(&response))
}

async fn chat_count(state: &AppState) -> u64 {
    chats::Entity::find().count(&state.db).await.unwrap()
}

async fn message_count(state: &AppState) -> u64 {
    Messages::find().count(&state.db).await.unwrap()
}

async fn messages_with_client_id(state: &AppState, client_message_id: Uuid) -> u64 {
    Messages::find()
        .filter(erato::db::entity::messages::Column::ClientMessageId.eq(client_message_id))
        .count(&state.db)
        .await
        .unwrap()
}

async fn wait_until<F, Fut>(what: &str, mut condition: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    tokio::time::timeout(Duration::from_secs(10), async {
        while !condition().await {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting until {what}"));
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_after_the_answer_replays_the_opening_and_starts_nothing(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let server = app_server(state.clone());
    let client_message_id = Uuid::new_v4();
    let body = json!({"user_message": "Hello", "client_message_id": client_message_id});

    let original = submit(&server, body.clone()).await;
    let original_types = types(&original);
    let saved_at = original_types
        .iter()
        .position(|kind| *kind == "user_message_saved")
        .unwrap();
    // Announced only once the message is saved, right before it.
    assert_eq!(
        original_types[saved_at - 1],
        "chat_created",
        "{original_types:?}"
    );
    assert!(original_types.contains(&"assistant_message_completed"));
    let chat_id = original[saved_at - 1]["chat_id"].clone();
    let saved = of_type(&original, "user_message_saved")[0].clone();
    assert_eq!(
        saved["message"]["client_message_id"],
        json!(client_message_id)
    );

    let repeat = resend(&server, body.clone()).await;
    assert_eq!(
        types(&repeat),
        ["chat_created", "user_message_saved", "stream_end"]
    );
    // A known id is a repeat with or without the header: the user sent the
    // same message again.
    assert_eq!(submit(&server, body).await, repeat);
    assert_eq!(repeat[0]["chat_id"], chat_id);
    assert_eq!(repeat[1]["message_id"], saved["message_id"]);
    assert_eq!(repeat[1]["message"]["id"], saved["message"]["id"]);
    assert_eq!(repeat[1]["message"]["content"], saved["message"]["content"]);
    assert_eq!(
        repeat[1]["message"]["client_message_id"],
        json!(client_message_id)
    );

    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(message_count(&state).await, 2);
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);

    // The messages list carries the id too.
    let listed: Value = server
        .get(&format!(
            "/api/v1beta/chats/{}/messages",
            chat_id.as_str().unwrap()
        ))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    let listed = listed["messages"].as_array().unwrap();
    let user = listed.iter().find(|m| m["role"] == "user").unwrap();
    let assistant = listed.iter().find(|m| m["role"] == "assistant").unwrap();
    assert_eq!(user["client_message_id"], json!(client_message_id));
    assert!(assistant.get("client_message_id").is_none());
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_in_an_existing_chat_does_not_announce_a_chat(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let server = app_server(state.clone());
    let first = submit(&server, json!({"user_message": "Hello"})).await;
    let assistant_id = of_type(&first, "assistant_message_completed")[0]["message_id"].clone();

    let client_message_id = Uuid::new_v4();
    let body = json!({
        "user_message": "And then?",
        "previous_message_id": assistant_id,
        "client_message_id": client_message_id,
    });
    let original = submit(&server, body.clone()).await;
    assert!(!types(&original).contains(&"chat_created"));
    let repeat = resend(&server, body).await;
    assert_eq!(types(&repeat), ["user_message_saved", "stream_end"]);
    assert_eq!(
        repeat[0]["message_id"],
        of_type(&original, "user_message_saved")[0]["message_id"]
    );
    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(message_count(&state).await, 4);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_while_the_answer_runs_follows_it_to_the_end(pool: Pool<Postgres>) {
    let chunks: Vec<String> = (0..12).map(|i| format!("part{i} ")).collect();
    let (state, _llm) = state_with_llm(
        pool,
        Some(MockLlmConfig {
            chunks: chunks.clone(),
            delay_ms: 150,
            ..Default::default()
        }),
    )
    .await;
    let (base_url, web_server) = serve(&state).await;
    let client = reqwest::Client::new();
    let client_message_id = Uuid::new_v4();
    let body = json!({"user_message": "Tell me slowly", "client_message_id": client_message_id});

    let original = client
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN)
        .json(&body)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    wait_until("the message is saved", || async {
        messages_with_client_id(&state, client_message_id).await == 1
    })
    .await;
    // The answer has started but not finished.
    wait_until("the answer starts", || async {
        message_count(&state).await == 2
    })
    .await;

    let repeat = client
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN)
        .header(RESEND, "1")
        .json(&body)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .text()
        .await
        .unwrap();
    let original = original.text().await.unwrap();
    let (original, repeat) = (data_of_text(&original), data_of_text(&repeat));

    let repeat_types = types(&repeat);
    assert_eq!(&repeat_types[..2], ["chat_created", "user_message_saved"]);
    assert_eq!(of_type(&repeat, "chat_created").len(), 1);
    assert_eq!(of_type(&repeat, "user_message_saved").len(), 1);
    assert_eq!(of_type(&repeat, "assistant_message_started").len(), 1);
    assert_eq!(repeat_types.last(), Some(&"stream_end"));
    assert_eq!(of_type(&repeat, "stream_end").len(), 1);
    let completed = of_type(&repeat, "assistant_message_completed");
    assert_eq!(completed.len(), 1);
    assert_eq!(
        completed[0]["message_id"],
        of_type(&original, "assistant_message_completed")[0]["message_id"]
    );
    let repeated_text: String = of_type(&repeat, "text_delta")
        .iter()
        .map(|delta| delta["new_text"].as_str().unwrap())
        .collect();
    assert_eq!(repeated_text, chunks.concat());
    assert_eq!(
        repeat[0]["chat_id"],
        of_type(&original, "chat_created")[0]["chat_id"]
    );

    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(message_count(&state).await, 2);
    web_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_is_not_refused_by_the_budget(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool.clone(), None).await;
    let client_message_id = Uuid::new_v4();
    let body = json!({"user_message": "Hello", "client_message_id": client_message_id});
    submit(&app_server(state.clone()), body.clone()).await;

    // The same database, now with the user's budget spent. Cloned through
    // AppConfig so it reads the same whether the state holds the config
    // itself or a shared handle that derefs to it.
    let mut config = AppConfig::clone(&state.config);
    config.budget.enabled = true;
    config.budget.enforce_limit = true;
    config.budget.budget_period_days = 30;
    config.budget.max_budget = Some(0.0);
    let rates = BudgetModelRate {
        cost_input_tokens_per_1m: 1.0,
        cost_cached_input_tokens_per_1m: Some(1.0),
        cost_output_tokens_per_1m: 1.0,
    };
    for provider in ["mock-llm", "Mock/v1", "gpt-3.5-turbo"] {
        config
            .budget
            .model_rates
            .insert(provider.into(), rates.clone());
    }
    let refusing = app_server(test_app_state(config, pool).await);

    let fresh = refusing
        .post(SUBMIT)
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message": "Hello", "client_message_id": Uuid::new_v4()}))
        .await;
    fresh.assert_status(http::StatusCode::FORBIDDEN);

    let repeat = resend(&refusing, body).await;
    assert_eq!(
        types(&repeat),
        ["chat_created", "user_message_saved", "stream_end"]
    );
    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(message_count(&state).await, 2);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn another_users_id_is_neither_revealed_nor_reused(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let server = app_server(state.clone());
    let client_message_id = Uuid::new_v4();
    submit(
        &server,
        json!({"user_message": "My secret plan", "client_message_id": client_message_id}),
    )
    .await;

    get_or_create_user(&state.db, TEST_USER_ISSUER, "client-id-other-user", None)
        .await
        .unwrap();
    let other = JwtTokenBuilder::new()
        .issuer(TEST_USER_ISSUER)
        .subject("client-id-other-user")
        .build();
    let taken = server
        .post(SUBMIT)
        .with_bearer_token(&other)
        .json(&json!({"user_message": "Mine", "client_message_id": client_message_id}))
        .await;
    let unknown_chat = server
        .post(SUBMIT)
        .with_bearer_token(&other)
        .json(&json!({"user_message": "Mine", "existing_chat_id": Uuid::new_v4()}))
        .await;
    taken.assert_status(http::StatusCode::NOT_FOUND);
    unknown_chat.assert_status(http::StatusCode::NOT_FOUND);
    assert_eq!(taken.as_bytes(), unknown_chat.as_bytes());
    assert!(!taken.text().contains("secret"));

    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(message_count(&state).await, 2);
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_request_that_loses_the_save_deletes_its_chat_and_replays_the_winner(
    pool: Pool<Postgres>,
) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let server = app_server(state.clone());
    let first = submit(&server, json!({"user_message": "Hello"})).await;
    let chat_id: Uuid =
        serde_json::from_value(of_type(&first, "chat_created")[0]["chat_id"].clone()).unwrap();
    let user_id = erato::db::entity::users::Entity::find()
        .one(&state.db)
        .await
        .unwrap()
        .unwrap()
        .id;

    // The winner: a message saved under the id but not committed yet, so the
    // loser's lookup misses it and its insert waits on it.
    let client_message_id = Uuid::new_v4();
    let winner = state.db.begin().await.unwrap();
    let winner_row = erato::db::entity::messages::ActiveModel {
        chat_id: ActiveValue::Set(chat_id),
        raw_message: ActiveValue::Set(json!({
            "role": "user",
            "content": [{"content_type": "text", "text": "Hello again"}],
            "name": user_id.to_string(),
        })),
        is_message_in_active_thread: ActiveValue::Set(false),
        client_message_id: ActiveValue::Set(Some(client_message_id)),
        ..Default::default()
    }
    .insert(&winner)
    .await
    .unwrap();

    let (base_url, web_server) = serve(&state).await;
    let loser = reqwest::Client::new()
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN)
        .header(RESEND, "1")
        .json(&json!({"user_message": "Hello again", "client_message_id": client_message_id}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    // The loser created a chat of its own before saving.
    assert_eq!(chat_count(&state).await, 2);
    tokio::time::sleep(Duration::from_millis(300)).await;
    winner.commit().await.unwrap();

    let events = data_of_text(&loser.text().await.unwrap());
    assert_eq!(
        types(&events),
        ["chat_created", "user_message_saved", "stream_end"],
        "{events:?}"
    );
    assert_eq!(events[0]["chat_id"], json!(chat_id));
    assert_eq!(events[1]["message_id"], json!(winner_row.id));

    wait_until("the loser's chat is deleted", || async {
        chat_count(&state).await == 1
    })
    .await;
    assert!(
        chats::Entity::find_by_id(chat_id)
            .one(&state.db)
            .await
            .unwrap()
            .is_some()
    );
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);
    // The first turn and the winner's row; the loser wrote nothing.
    assert_eq!(message_count(&state).await, 3);
    web_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn two_submits_with_one_id_save_one_message_and_one_chat(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let (base_url, web_server) = serve(&state).await;
    let client = reqwest::Client::new();
    let client_message_id = Uuid::new_v4();
    let body = json!({"user_message": "Hello", "client_message_id": client_message_id});
    let (client, body, base_url) = (&client, &body, &base_url);
    let send = |attempt: Option<&'static str>| async move {
        let request = client
            .post(format!("{base_url}{SUBMIT}"))
            .bearer_auth(TEST_JWT_TOKEN);
        match attempt {
            Some(attempt) => request.header(RESEND, attempt),
            None => request,
        }
        .json(&body)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .text()
        .await
        .unwrap()
    };
    // The first attempt and its resend, at once.
    let (a, b) = tokio::join!(send(None), send(Some("1")));
    let (a, b) = (data_of_text(&a), data_of_text(&b));

    wait_until("only one chat is left", || async {
        chat_count(&state).await == 1
    })
    .await;
    let chat = chats::Entity::find().one(&state.db).await.unwrap().unwrap();
    let message = Messages::find()
        .filter(erato::db::entity::messages::Column::ClientMessageId.eq(client_message_id))
        .one(&state.db)
        .await
        .unwrap()
        .unwrap();
    for events in [&a, &b] {
        // A first attempt that loses announced its own chat before learning
        // so; the chat it announces last is the one that holds the message.
        let created = of_type(events, "chat_created");
        assert!(!created.is_empty(), "{events:?}");
        assert_eq!(created.last().unwrap()["chat_id"], json!(chat.id));
        let saved = of_type(events, "user_message_saved");
        assert_eq!(saved.len(), 1, "{events:?}");
        assert_eq!(saved[0]["message_id"], json!(message.id));
        assert_eq!(types(events).last(), Some(&"stream_end"));
    }
    assert_eq!(of_type(&b, "chat_created").len(), 1, "{b:?}");
    // One user message, one answer.
    assert_eq!(message_count(&state).await, 2);
    web_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_request_without_an_id_is_unchanged(pool: Pool<Postgres>) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let server = app_server(state.clone());
    let body = json!({"user_message": "Hello"});
    let first = submit(&server, body.clone()).await;
    assert_eq!(&types(&first)[..2], ["chat_created", "user_message_saved"]);
    assert!(
        of_type(&first, "user_message_saved")[0]["message"]
            .get("client_message_id")
            .is_none()
    );
    let second = submit(&server, body).await;
    assert_eq!(&types(&second)[..2], ["chat_created", "user_message_saved"]);
    assert_ne!(first[0]["chat_id"], second[0]["chat_id"]);
    assert_eq!(chat_count(&state).await, 2);
    assert_eq!(message_count(&state).await, 4);
}

/// A message saved under `client_message_id` but not committed, so that a
/// submit with that id passes its lookup and then waits at its insert.
async fn hold_the_save(
    state: &AppState,
    chat_id: Uuid,
    client_message_id: Uuid,
) -> sea_orm::DatabaseTransaction {
    let txn = state.db.begin().await.unwrap();
    erato::db::entity::messages::ActiveModel {
        chat_id: ActiveValue::Set(chat_id),
        raw_message: ActiveValue::Set(json!({
            "role": "user",
            "content": [{"content_type": "text", "text": "Blocker"}],
        })),
        is_message_in_active_thread: ActiveValue::Set(false),
        client_message_id: ActiveValue::Set(Some(client_message_id)),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    txn
}

/// Sends a new-chat submit whose save is held, and returns the events it
/// streamed while the save was held, then all of its events once the hold is
/// rolled back and its own save goes through.
async fn events_around_a_held_save(
    pool: Pool<Postgres>,
    marked_resend: bool,
) -> (Vec<Value>, Vec<Value>, AppState) {
    let (state, _llm) = state_with_llm(pool, None).await;
    let first = submit(&app_server(state.clone()), json!({"user_message": "Hello"})).await;
    let chat_id: Uuid =
        serde_json::from_value(of_type(&first, "chat_created")[0]["chat_id"].clone()).unwrap();
    let client_message_id = Uuid::new_v4();
    let hold = hold_the_save(&state, chat_id, client_message_id).await;

    let (base_url, web_server) = serve(&state).await;
    let request = reqwest::Client::new()
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN);
    let request = if marked_resend {
        request.header(RESEND, "1")
    } else {
        request
    };
    let mut response = request
        .json(&json!({"user_message": "Hello again", "client_message_id": client_message_id}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    let mut body = String::new();
    let _ = tokio::time::timeout(Duration::from_millis(1500), async {
        while let Some(chunk) = response.chunk().await.unwrap() {
            body.push_str(&String::from_utf8_lossy(&chunk));
        }
    })
    .await;
    let while_held = data_of_text(&body);
    // Nothing under the id is visible yet.
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 0);

    hold.rollback().await.unwrap();
    while let Some(chunk) = response.chunk().await.unwrap() {
        body.push_str(&String::from_utf8_lossy(&chunk));
    }
    let all = data_of_text(&body);
    let saved = of_type(&all, "user_message_saved");
    assert_eq!(saved.len(), 1, "{all:?}");
    assert_eq!(
        saved[0]["message"]["client_message_id"],
        json!(client_message_id)
    );
    assert!(
        types(&all).contains(&"assistant_message_completed"),
        "{all:?}"
    );
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);
    assert_eq!(chat_count(&state).await, 2);
    web_server.abort();
    (while_held, all, state)
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_first_attempt_with_an_id_announces_its_chat_before_the_save(pool: Pool<Postgres>) {
    let (while_held, all, _state) = events_around_a_held_save(pool, false).await;
    assert_eq!(types(&while_held), ["chat_created"], "{while_held:?}");
    assert_eq!(&types(&all)[..2], ["chat_created", "user_message_saved"]);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_resend_announces_its_chat_only_after_the_save(pool: Pool<Postgres>) {
    let (while_held, all, _state) = events_around_a_held_save(pool, true).await;
    assert!(while_held.is_empty(), "{while_held:?}");
    assert_eq!(&types(&all)[..2], ["chat_created", "user_message_saved"]);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_held_lease_refuses_a_first_attempt_at_once_and_a_resend_after_a_wait(
    pool: Pool<Postgres>,
) {
    let (mut config, _llm) = setup_mock_llm_server(Some(MockLlmConfig {
        chunks: (0..40).map(|i| format!("part{i} ")).collect(),
        delay_ms: 150,
        ..Default::default()
    }))
    .await;
    // The compare-and-set lease, which refuses rather than replaces.
    config.client_tools.durable_operations_enabled = true;
    let state = test_app_state(config, pool).await;
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state.clone());
    let first = submit(&server, json!({"user_message": "Hello"})).await;
    let assistant_id = of_type(&first, "assistant_message_completed")[0]["message_id"].clone();

    // A turn that holds the chat's lease for about six seconds.
    let (base_url, web_server) = serve(&state).await;
    let running = reqwest::Client::new()
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN)
        .json(&json!({"user_message": "Go on", "previous_message_id": assistant_id}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    wait_until("the second answer starts", || async {
        message_count(&state).await == 4
    })
    .await;

    let body = |user_message: &str| {
        json!({
            "user_message": user_message,
            "previous_message_id": assistant_id,
            "client_message_id": Uuid::new_v4(),
        })
    };
    let started = std::time::Instant::now();
    let first_attempt = server
        .post(SUBMIT)
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&body("A first attempt"))
        .await;
    let first_attempt_took = started.elapsed();
    first_attempt.assert_status(http::StatusCode::CONFLICT);
    assert_eq!(first_attempt.json::<Value>()["code"], "generation_running");
    assert!(
        first_attempt_took < Duration::from_secs(1),
        "{first_attempt_took:?}"
    );

    let started = std::time::Instant::now();
    let marked = server
        .post(SUBMIT)
        .with_bearer_token(TEST_JWT_TOKEN)
        .add_header(RESEND, "2")
        .json(&body("A resend"))
        .await;
    let marked_took = started.elapsed();
    marked.assert_status(http::StatusCode::CONFLICT);
    assert_eq!(marked.json::<Value>()["code"], "generation_running");
    assert!(
        marked_took >= Duration::from_millis(1900),
        "{marked_took:?}"
    );

    running.text().await.unwrap();
    assert_eq!(message_count(&state).await, 4);
    web_server.abort();
}

/// The answer to the message `client_message_id` names, as the chat's active
/// thread ends with it.
async fn active_answer(state: &AppState, client_message_id: Uuid) -> Option<Value> {
    let message =
        erato::models::message::find_message_by_client_message_id(&state.db, client_message_id)
            .await
            .unwrap()
            .unwrap();
    let tip = erato::models::message::get_active_thread_tip(&state.db, &message.chat_id)
        .await
        .unwrap()
        .unwrap();
    (tip.previous_message_id == Some(message.id)).then(|| {
        json!({
            "id": tip.id,
            "was_aborted": tip
                .generation_metadata
                .as_ref()
                .and_then(|metadata| metadata.get("was_aborted"))
                .cloned()
                .unwrap_or(Value::Null),
        })
    })
}

/// Sends `body` on a real connection, stops its answer once it has started,
/// and reads that stream to its end: a Stop that reached the server while the
/// client could not tell its send arrived. Returns the chat's id.
async fn send_and_stop(
    state: &AppState,
    base_url: &str,
    body: &Value,
    client_message_id: Uuid,
) -> Uuid {
    let client = reqwest::Client::new();
    let original = client
        .post(format!("{base_url}{SUBMIT}"))
        .bearer_auth(TEST_JWT_TOKEN)
        .json(body)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    wait_until("the answer starts", || async {
        messages_with_client_id(state, client_message_id).await == 1
            && active_answer(state, client_message_id).await.is_some()
    })
    .await;
    let chat_id =
        erato::models::message::find_message_by_client_message_id(&state.db, client_message_id)
            .await
            .unwrap()
            .unwrap()
            .chat_id;
    client
        .post(format!("{base_url}/api/v1beta/me/messages/abortstream"))
        .bearer_auth(TEST_JWT_TOKEN)
        .json(&json!({ "chat_id": chat_id }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    original.text().await.unwrap();
    wait_until("the stopped answer is settled", || async {
        active_answer(state, client_message_id)
            .await
            .is_some_and(|answer| answer["was_aborted"] == json!(true))
    })
    .await;
    chat_id
}

async fn slow_answers(pool: Pool<Postgres>) -> (AppState, MockServer) {
    state_with_llm(
        pool,
        Some(MockLlmConfig {
            chunks: (0..8).map(|i| format!("part{i} ")).collect(),
            delay_ms: 150,
            ..Default::default()
        }),
    )
    .await
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_of_a_message_whose_answer_was_stopped_starts_its_answer(pool: Pool<Postgres>) {
    let (state, _llm) = slow_answers(pool).await;
    let server = app_server(state.clone());
    let first = submit(&server, json!({"user_message": "Hello"})).await;
    let assistant_id = of_type(&first, "assistant_message_completed")[0]["message_id"].clone();
    let (base_url, web_server) = serve(&state).await;

    let client_message_id = Uuid::new_v4();
    let body = json!({
        "user_message": "And then?",
        "previous_message_id": assistant_id,
        "client_message_id": client_message_id,
    });
    send_and_stop(&state, &base_url, &body, client_message_id).await;
    let stopped = active_answer(&state, client_message_id).await.unwrap();

    // Sent again unchanged: the same message, now with an answer.
    let repeat = resend(&server, body.clone()).await;
    let repeat_types = types(&repeat);
    assert_eq!(repeat_types[0], "user_message_saved", "{repeat_types:?}");
    assert!(!repeat_types.contains(&"chat_created"));
    assert_eq!(of_type(&repeat, "assistant_message_started").len(), 1);
    assert_eq!(of_type(&repeat, "assistant_message_completed").len(), 1);
    assert_eq!(repeat_types.last(), Some(&"stream_end"));

    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);
    let answer = active_answer(&state, client_message_id).await.unwrap();
    assert_ne!(answer["id"], stopped["id"]);
    assert_eq!(answer["was_aborted"], Value::Null);
    assert_eq!(
        of_type(&repeat, "assistant_message_completed")[0]["message_id"],
        answer["id"]
    );
    assert_eq!(chat_count(&state).await, 1);

    // Answered, a further repeat only replays it.
    let replay = resend(&server, body).await;
    assert_eq!(types(&replay), ["user_message_saved", "stream_end"]);
    web_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_repeat_opening_a_new_chat_whose_answer_was_stopped_answers_in_that_chat(
    pool: Pool<Postgres>,
) {
    let (state, _llm) = slow_answers(pool).await;
    let server = app_server(state.clone());
    let (base_url, web_server) = serve(&state).await;
    let client_message_id = Uuid::new_v4();
    let body = json!({"user_message": "Hello", "client_message_id": client_message_id});
    let chat_id = send_and_stop(&state, &base_url, &body, client_message_id).await;

    let repeat = resend(&server, body).await;
    assert_eq!(
        &types(&repeat)[..2],
        ["chat_created", "user_message_saved"],
        "{repeat:?}"
    );
    assert_eq!(repeat[0]["chat_id"], json!(chat_id));
    assert_eq!(of_type(&repeat, "assistant_message_completed").len(), 1);
    assert_eq!(chat_count(&state).await, 1);
    assert_eq!(messages_with_client_id(&state, client_message_id).await, 1);
    let answer = active_answer(&state, client_message_id).await.unwrap();
    assert_eq!(answer["was_aborted"], Value::Null);
    web_server.abort();
}
