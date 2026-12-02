//! Entra ID integration routes.
//!
//! These routes allow users to list organization users and groups
//! for sharing features.

use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::state::AppState;
use axum::extract::{Query, State};
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::{Extension, Json};
use erato_config::config::SharingUserDisplayMode;
use graph_rs_sdk::{GraphClient, GraphClientConfiguration, ODataQuery};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use utoipa::{IntoParams, ToSchema};

/// Query parameters for listing organization users
#[derive(Debug, Deserialize, ToSchema, IntoParams)]
pub struct ListUsersQuery {
    /// Filter to only show users the requesting user is "involved" with.
    /// When true, only returns users who share at least one group with the requesting user.
    #[serde(default)]
    pub is_involved: bool,

    /// Search users by display name and, in name_and_email sharing mode, by email prefix.
    /// Uses Microsoft Graph $search parameter with fuzzy, tokenized matching.
    /// When provided (even if empty), only the first page of results is returned for performance.
    /// This optimizes search field implementations where typing starts with an empty query.
    #[serde(default)]
    #[param(nullable = false)]
    pub query: Option<String>,
}

/// Query parameters for listing organization groups
#[derive(Debug, Deserialize, ToSchema, IntoParams)]
pub struct ListGroupsQuery {
    /// Filter to only show groups the requesting user is "involved" with.
    /// When true, only returns groups that the requesting user is a member of.
    #[serde(default)]
    pub is_involved: bool,

    /// Optional search query to filter groups by displayName.
    /// Uses Microsoft Graph $search parameter with fuzzy, tokenized matching.
    /// When provided (even if empty), only the first page of results is returned for performance.
    /// This optimizes search field implementations where typing starts with an empty query.
    #[serde(default)]
    #[param(nullable = false)]
    pub query: Option<String>,
}

/// An organization user
#[derive(Debug, Serialize, ToSchema, Clone)]
pub struct OrganizationUser {
    /// The unique ID of the user
    pub id: String,
    /// The display name of the user
    pub display_name: String,
    /// The job title of the user
    pub job_title: Option<String>,
    /// The email address of the user
    pub mail: Option<String>,
    /// The subject type ID to use when creating a share grant (always "organization_user_id")
    pub subject_type_id: String,
}

/// Response for the organization users endpoint
#[derive(Debug, Serialize, ToSchema)]
pub struct OrganizationUsersResponse {
    /// List of users in the organization
    pub users: Vec<OrganizationUser>,
}

/// An organization group
#[derive(Debug, Serialize, ToSchema, Clone)]
pub struct OrganizationGroup {
    /// The unique ID of the group
    pub id: String,
    /// The display name of the group
    pub display_name: String,
    /// The subject type ID to use when creating a share grant (always "organization_group_id")
    pub subject_type_id: String,
}

/// Response for the organization groups endpoint
#[derive(Debug, Serialize, ToSchema)]
pub struct OrganizationGroupsResponse {
    /// List of groups in the organization
    pub groups: Vec<OrganizationGroup>,
}

/// Helper to extract access token from the user profile.
///
/// In the current implementation, we expect the access token to be available
/// via the authentication flow that authenticated the user.
fn get_access_token(me_user: &MeProfile) -> Result<&str, StatusCode> {
    me_user.access_token.as_deref().ok_or_else(|| {
        tracing::error!("No access token available for Entra ID integration");
        StatusCode::UNAUTHORIZED
    })
}

/// Check if Entra ID integration is enabled in the config.
/// Returns true if enabled, false otherwise (no error thrown).
fn check_entra_id_enabled(app_state: &AppState) -> bool {
    app_state.config.integrations.entra_id.enabled
}

/// Create a GraphClient with the user's access token.
fn create_graph_client(access_token: &str) -> GraphClient {
    GraphClient::from(
        GraphClientConfiguration::new()
            .access_token(access_token)
            .connection_verbose(true),
    )
}

pub(super) async fn ensure_selectable_user(me: &MeProfile, id: &str) -> Result<(), StatusCode> {
    let response = create_graph_client(get_access_token(me)?)
        .user(id)
        .get_user()
        .select(&["id"])
        .send()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    if !response.status().is_success() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let user = response
        .json::<GroupMemberItem>()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    if user.id != id {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(())
}

/// Fetch all groups the current user belongs to using transitive_member_of.
/// Returns a Vec of group IDs.
async fn fetch_user_groups(client: &GraphClient) -> Result<Vec<String>, StatusCode> {
    let response_deque = client
        .me()
        .transitive_member_of()
        .as_group()
        .select(&["id"])
        .paging()
        .json::<GroupsResponse>()
        .await
        .map_err(|e| {
            tracing::error!("Failed to fetch user's groups from Graph API: {:?}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let mut group_ids = Vec::new();
    for response in response_deque {
        let groups_response = response.into_body().map_err(|e| {
            tracing::error!("Failed to parse groups response: {:?}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

        for group_item in &groups_response.value {
            group_ids.push(group_item.id.clone());
        }
    }

    Ok(group_ids)
}

/// Fetch all user IDs that are members of the given groups.
/// Returns a HashSet of user IDs.
async fn fetch_users_in_groups(
    client: &GraphClient,
    group_ids: &[String],
) -> Result<std::collections::HashSet<String>, StatusCode> {
    use std::collections::HashSet;

    let mut user_ids = HashSet::new();

    for group_id in group_ids {
        // Fetch members of this group
        // Note: Some groups may not exist or be inaccessible (e.g., deleted groups, special directory objects)
        // We skip these groups with a warning instead of failing the entire request
        let response_deque = match client
            .groups()
            .id(group_id)
            .list_members()
            .select(&["id"])
            .paging()
            .json::<GroupMembersResponse>()
            .await
        {
            Ok(deque) => deque,
            Err(e) => {
                tracing::warn!(
                    "Skipping group {} - unable to fetch members (group may not exist or be inaccessible): {:?}",
                    group_id,
                    e
                );
                continue;
            }
        };

        for response in response_deque {
            let members_response = match response.into_body() {
                Ok(resp) => resp,
                Err(e) => {
                    tracing::warn!(
                        "Skipping group {} - failed to parse members response: {:?}",
                        group_id,
                        e
                    );
                    continue;
                }
            };

            for member_item in &members_response.value {
                user_ids.insert(member_item.id.clone());
            }
        }
    }

    Ok(user_ids)
}

/// Helper struct for deserializing users from MS Graph API.
#[derive(Debug, serde::Deserialize)]
struct UsersResponse {
    value: Vec<UserItem>,
}

#[derive(Debug, serde::Deserialize)]
struct UserItem {
    id: String,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    #[serde(rename = "jobTitle")]
    job_title: Option<String>,
    mail: Option<String>,
}

impl UsersResponse {
    fn eligible_users(
        self,
        current_user_id: Option<&str>,
        involved_ids: Option<&HashSet<String>>,
    ) -> impl Iterator<Item = OrganizationUser> {
        self.value
            .into_iter()
            .filter(move |user| {
                Some(user.id.as_str()) != current_user_id
                    && involved_ids.is_none_or(|ids| ids.contains(&user.id))
            })
            .map(|user| OrganizationUser {
                id: user.id,
                display_name: user.display_name.unwrap_or_default(),
                job_title: user.job_title,
                mail: user.mail,
                subject_type_id: "organization_user_id".to_string(),
            })
    }
}

/// Helper struct for deserializing groups from MS Graph API.
#[derive(Debug, serde::Deserialize)]
struct GroupsResponse {
    value: Vec<GroupItem>,
}

#[derive(Debug, serde::Deserialize)]
struct GroupItem {
    id: String,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
}

/// Helper struct for deserializing group members from MS Graph API.
#[derive(Debug, serde::Deserialize)]
struct GroupMembersResponse {
    value: Vec<GroupMemberItem>,
}

#[derive(Debug, serde::Deserialize)]
struct GroupMemberItem {
    id: String,
}

// The combined picker sends the same query to both directory endpoints.
fn validate_directory_query(query: &str, mode: SharingUserDisplayMode) -> Result<(), StatusCode> {
    let max_bytes = if mode == SharingUserDisplayMode::NameAndEmail && query.contains('@') {
        254 // Maximum email address length in octets.
    } else {
        100
    };
    if query.len() > max_bytes {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(())
}

// Graph tokenizes displayName and uses prefix matching for mail. A single OR
// returns each directory object once. The SDK URL-encodes the whole expression.
fn directory_search_expression(query: &str, mode: SharingUserDisplayMode) -> String {
    let escaped = query.replace('\\', "\\\\").replace('"', "\\\"");
    let name = format!(r#""displayName:{escaped}""#);
    match mode {
        SharingUserDisplayMode::Name => name,
        SharingUserDisplayMode::NameAndEmail => format!(r#"{name} OR "mail:{escaped}""#),
    }
}

/// List all users in the organization.
///
/// If the Entra ID integration is not enabled, returns an empty list.
/// If enabled, fetches users from the MS Graph API.
/// When is_involved=true, only returns users who share at least one group with the requesting user.
/// When query parameter is provided (even if empty), returns only the first page for performance.
/// Non-empty queries use $search for fuzzy matching.
#[utoipa::path(
    get,
    path = "/me/organization/users",
    tag = "entra_id",
    params(
        ListUsersQuery
    ),
    responses(
        (status = OK, body = OrganizationUsersResponse, description = "List of organization users"),
        (status = UNAUTHORIZED, description = "No access token available"),
        (status = INTERNAL_SERVER_ERROR, description = "Failed to retrieve users")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn list_organization_users(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Query(query): Query<ListUsersQuery>,
) -> Result<Json<OrganizationUsersResponse>, StatusCode> {
    // If Entra ID is not enabled, return empty list
    if !check_entra_id_enabled(&app_state) {
        tracing::warn!("Entra ID integration is not enabled, returning empty users list");
        return Ok(Json(OrganizationUsersResponse { users: Vec::new() }));
    }

    let access_token = get_access_token(&me_user)?;
    let client = create_graph_client(access_token);

    // If is_involved filter is enabled, first fetch the user's groups using transitive_member_of,
    // then fetch all users in those groups
    let involved_user_ids = if query.is_involved {
        let user_group_ids = fetch_user_groups(&client).await?;
        if user_group_ids.is_empty() {
            // User is not in any groups, return empty list
            tracing::info!("User is not in any groups, returning empty users list");
            return Ok(Json(OrganizationUsersResponse { users: Vec::new() }));
        }
        Some(fetch_users_in_groups(&client, &user_group_ids).await?)
    } else {
        None
    };

    // Use the graph-rs-sdk's built-in pagination support
    // This automatically handles all @odata.nextLink pages
    // When search query is provided, only fetch the first page for performance
    let mut users = Vec::new();

    if let Some(ref search_query) = query.query {
        // Validate and sanitize query
        let trimmed = search_query.trim();
        validate_directory_query(trimmed, app_state.config.frontend.sharing.user_display_mode)?;

        // When query parameter is provided (even if empty), only fetch first page for performance
        // This is useful for search field implementations where typing starts with an empty query
        let users_response = if trimmed.is_empty() {
            // Empty query - fetch first page without search
            tracing::info!("Fetching first page of users (empty query)");
            client
                .users()
                .list_user()
                .select(&["id", "displayName", "jobTitle", "mail"])
                .top("999")
                .send()
                .await
                .map_err(|e| {
                    tracing::error!("Failed to fetch users from Graph API: {:?}", e);
                    StatusCode::INTERNAL_SERVER_ERROR
                })?
                .json::<UsersResponse>()
                .await
                .map_err(|e| {
                    tracing::error!("Failed to parse users response: {:?}", e);
                    StatusCode::INTERNAL_SERVER_ERROR
                })?
        } else {
            // Non-empty query - use $search and fetch only first page
            tracing::info!("Searching users with query: {}", trimmed);
            client
                .users()
                .list_user()
                .select(&["id", "displayName", "jobTitle", "mail"])
                .header(
                    HeaderName::from_static("consistencylevel"),
                    HeaderValue::from_static("eventual"),
                ) // Required for $search
                .search(directory_search_expression(
                    trimmed,
                    app_state.config.frontend.sharing.user_display_mode,
                ))
                // See https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0&tabs=http#optional-query-parameters
                // > The default and maximum page sizes are 100 and 999 user objects respectively
                .top("999")
                .send()
                .await
                .map_err(|e| {
                    tracing::error!("Failed to search users from Graph API: {:?}", e);
                    StatusCode::INTERNAL_SERVER_ERROR
                })?
                .json::<UsersResponse>()
                .await
                .map_err(|e| {
                    tracing::error!("Failed to parse users search response: {:?}", e);
                    StatusCode::INTERNAL_SERVER_ERROR
                })?
        };

        users.extend(users_response.eligible_users(
            me_user.profile.organization_user_id.as_deref(),
            involved_user_ids.as_ref(),
        ));

        // Early return with results
        tracing::info!("Found {} users (first page only)", users.len());
        return Ok(Json(OrganizationUsersResponse { users }));
    }

    // Without a query parameter, fetch all pages.
    let response_deque = client
        .users()
        .list_user()
        .select(&["id", "displayName", "jobTitle", "mail"])
        .paging()
        .json::<UsersResponse>()
        .await
        .map_err(|e| {
            tracing::error!("Failed to fetch users from Graph API: {:?}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    // Collect all users from all pages
    for response in response_deque {
        let users_response = response.into_body().map_err(|e| {
            tracing::error!("Failed to parse users response: {:?}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

        users.extend(users_response.eligible_users(
            me_user.profile.organization_user_id.as_deref(),
            involved_user_ids.as_ref(),
        ));
    }

    if query.is_involved {
        tracing::info!(
            "Filtered to {} users (sharing groups with requesting user) from organization",
            users.len()
        );
    } else {
        tracing::info!("Fetched {} users from organization", users.len());
    }

    Ok(Json(OrganizationUsersResponse { users }))
}

/// List all groups in the organization.
///
/// If the Entra ID integration is not enabled, returns an empty list.
/// If enabled, fetches groups from the MS Graph API.
/// When is_involved=true, only returns groups the user is a member of.
/// When query parameter is provided (even if empty), returns only the first page for performance.
/// Non-empty queries use $search for fuzzy matching.
#[utoipa::path(
    get,
    path = "/me/organization/groups",
    tag = "entra_id",
    params(
        ListGroupsQuery
    ),
    responses(
        (status = OK, body = OrganizationGroupsResponse, description = "List of organization groups"),
        (status = UNAUTHORIZED, description = "No access token available"),
        (status = INTERNAL_SERVER_ERROR, description = "Failed to retrieve groups")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn list_organization_groups(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Query(query): Query<ListGroupsQuery>,
) -> Result<Json<OrganizationGroupsResponse>, StatusCode> {
    // If Entra ID is not enabled, return empty list
    if !check_entra_id_enabled(&app_state) {
        tracing::warn!("Entra ID integration is not enabled, returning empty groups list");
        return Ok(Json(OrganizationGroupsResponse { groups: Vec::new() }));
    }

    let access_token = get_access_token(&me_user)?;
    let client = create_graph_client(access_token);

    // Use the graph-rs-sdk's built-in pagination support
    // This automatically handles all @odata.nextLink pages
    // When query parameter is provided (even if empty), only fetch the first page for performance
    let mut groups = Vec::new();

    if let Some(ref q) = query.query {
        // Validate query length
        let trimmed = q.trim();
        validate_directory_query(trimmed, app_state.config.frontend.sharing.user_display_mode)?;

        // When query parameter is provided (even if empty), only fetch first page for performance
        // This is useful for search field implementations where typing starts with an empty query
        let groups_response = if trimmed.is_empty() {
            // Empty query - fetch first page without search
            if query.is_involved {
                tracing::info!("Fetching first page of user's groups (empty query)");
                client
                    .me()
                    .transitive_member_of()
                    .as_group()
                    .select(&["id", "displayName"])
                    .top("999")
                    .send()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to fetch user's groups from Graph API: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
                    .json::<GroupsResponse>()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to parse groups response: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
            } else {
                tracing::info!("Fetching first page of organization groups (empty query)");
                client
                    .groups()
                    .list_group()
                    .select(&["id", "displayName"])
                    .top("999")
                    .send()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to fetch groups from Graph API: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
                    .json::<GroupsResponse>()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to parse groups response: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
            }
        } else {
            // Non-empty query - use $search and fetch only first page
            if query.is_involved {
                tracing::info!("Searching user's groups with query: {}", trimmed);
                client
                    .me()
                    .transitive_member_of()
                    .as_group()
                    .select(&["id", "displayName"])
                    .header(
                        HeaderName::from_static("consistencylevel"),
                        HeaderValue::from_static("eventual"),
                    ) // Required for $search
                    .search(directory_search_expression(
                        trimmed,
                        SharingUserDisplayMode::Name,
                    ))
                    // See https://learn.microsoft.com/en-us/graph/api/group-list?view=graph-rest-1.0&tabs=http#optional-query-parameters
                    // > The default and maximum page sizes are 100 and 999 group objects respectively
                    .top("999")
                    .send()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to search user's groups from Graph API: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
                    .json::<GroupsResponse>()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to parse groups search response: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
            } else {
                tracing::info!("Searching organization groups with query: {}", trimmed);
                client
                    .groups()
                    .list_group()
                    .select(&["id", "displayName"])
                    .header(
                        HeaderName::from_static("consistencylevel"),
                        HeaderValue::from_static("eventual"),
                    ) // Required for $search
                    .search(directory_search_expression(
                        trimmed,
                        SharingUserDisplayMode::Name,
                    ))
                    // See https://learn.microsoft.com/en-us/graph/api/group-list?view=graph-rest-1.0&tabs=http#optional-query-parameters
                    // > The default and maximum page sizes are 100 and 999 group objects respectively
                    .top("999")
                    .send()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to search groups from Graph API: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
                    .json::<GroupsResponse>()
                    .await
                    .map_err(|e| {
                        tracing::error!("Failed to parse groups search response: {:?}", e);
                        StatusCode::INTERNAL_SERVER_ERROR
                    })?
            }
        };

        for group_item in &groups_response.value {
            groups.push(OrganizationGroup {
                id: group_item.id.clone(),
                display_name: group_item.display_name.clone().unwrap_or_default(),
                subject_type_id: "organization_group_id".to_string(),
            });
        }

        // Early return with results
        tracing::info!("Found {} groups (first page only)", groups.len());
        return Ok(Json(OrganizationGroupsResponse { groups }));
    }

    // No search query - use existing pagination to fetch all pages
    let response_deque = if query.is_involved {
        // When is_involved=true, use me().transitive_member_of() to get only groups the user belongs to
        client
            .me()
            .transitive_member_of()
            .as_group()
            .select(&["id", "displayName"])
            .paging()
            .json::<GroupsResponse>()
            .await
            .map_err(|e| {
                tracing::error!("Failed to fetch user's groups from Graph API: {:?}", e);
                StatusCode::INTERNAL_SERVER_ERROR
            })?
    } else {
        // When is_involved=false, fetch all groups in the organization
        client
            .groups()
            .list_group()
            .select(&["id", "displayName"])
            .paging()
            .json::<GroupsResponse>()
            .await
            .map_err(|e| {
                tracing::error!("Failed to fetch groups from Graph API: {:?}", e);
                StatusCode::INTERNAL_SERVER_ERROR
            })?
    };

    // Collect all groups from all pages
    for response in response_deque {
        let groups_response = response.into_body().map_err(|e| {
            tracing::error!("Failed to parse groups response: {:?}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

        for group_item in &groups_response.value {
            groups.push(OrganizationGroup {
                id: group_item.id.clone(),
                display_name: group_item.display_name.clone().unwrap_or_default(),
                subject_type_id: "organization_group_id".to_string(),
            });
        }
    }

    if query.is_involved {
        tracing::info!(
            "Fetched {} groups (user is member of) from organization",
            groups.len()
        );
    } else {
        tracing::info!("Fetched {} groups from organization", groups.len());
    }

    Ok(Json(OrganizationGroupsResponse { groups }))
}

#[cfg(test)]
mod user_search_tests {
    use super::*;

    #[test]
    fn email_search_accepts_addresses_beyond_the_name_search_limit() {
        let address = format!("{}@{}.example.com", "x".repeat(64), "y".repeat(60));
        assert!(validate_directory_query(&address, SharingUserDisplayMode::NameAndEmail).is_ok());
        assert!(validate_directory_query(&address, SharingUserDisplayMode::Name).is_err());
        assert!(
            validate_directory_query(
                &format!("x@{}", "y".repeat(253)),
                SharingUserDisplayMode::NameAndEmail
            )
            .is_err()
        );
    }

    #[test]
    fn only_eligible_directory_matches_are_returned() {
        let response: UsersResponse = serde_json::from_value(serde_json::json!({"value": [
            {"id":"current"}, {"id":"colleague", "mail":"john.doe@example.com"}, {"id":"outsider"}
        ]}))
        .unwrap();
        let members = HashSet::from(["current".to_string(), "colleague".to_string()]);
        let users: Vec<_> = response
            .eligible_users(Some("current"), Some(&members))
            .collect();
        assert_eq!(users.len(), 1);
        assert_eq!(users[0].id, "colleague");
        assert_eq!(users[0].mail.as_deref(), Some("john.doe@example.com"));
    }

    #[test]
    fn searches_name_and_optionally_mail_as_quoted_literals() {
        assert_eq!(
            directory_search_expression("John Doe", SharingUserDisplayMode::Name),
            r#""displayName:John Doe""#
        );
        for term in ["John.Doe+team@example.com", "John.Doe+", "O'Brien"] {
            assert_eq!(
                directory_search_expression(term, SharingUserDisplayMode::NameAndEmail),
                format!(r#""displayName:{term}" OR "mail:{term}""#)
            );
        }
        assert_eq!(
            directory_search_expression(r#"A\"B"#, SharingUserDisplayMode::Name),
            r#""displayName:A\\\"B""#
        );
    }
}
