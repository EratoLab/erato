package backend_test

import data.backend

# Test data
user_1_id := "user-1"
user_2_id := "user-2"
user_3_id := "user-3"
chat_1_id := "chat-1"
assistant_1_id := "assistant-1"
assistant_2_id := "assistant-2"
assistant_hub_version_1_id := "assistant-hub-version-1"
file_upload_1_id := "file-upload-1"
file_upload_2_id := "file-upload-2"
file_upload_3_id := "file-upload-3"
file_upload_4_id := "file-upload-4"
file_upload_5_id := "file-upload-5"
chat_provider_1_id := "mock-llm"
chat_provider_2_id := "premium-llm"
mcp_server_1_id := "public-mcp"
mcp_server_2_id := "premium-mcp"
facet_1_id := "web_search"
facet_2_id := "image_generation"

resource_attributes := {
	"chat": {
		chat_1_id: {
			"id": chat_1_id,
			"owner_id": user_1_id,
			"archived_at": null,
		},
	},
	"assistant": {
		assistant_1_id: {
			"id": assistant_1_id,
			"owner_id": user_1_id,
		},
		assistant_2_id: {
			"id": assistant_2_id,
			"owner_id": user_2_id,
		},
		assistant_hub_version_1_id: {
			"id": assistant_hub_version_1_id,
			"owner_id": user_1_id,
		},
	},
	"file_upload": {
		file_upload_1_id: {
			"id": file_upload_1_id,
			"owner_id": user_1_id,
			"linked_chat_ids": [],
			"linked_assistant_ids": [],
		},
		file_upload_2_id: {
			"id": file_upload_2_id,
			"owner_id": user_3_id,
			"linked_chat_ids": [chat_1_id],
			"linked_assistant_ids": [],
		},
		file_upload_3_id: {
			"id": file_upload_3_id,
			"owner_id": user_3_id,
			"linked_chat_ids": [],
			"linked_assistant_ids": [assistant_2_id],
		},
		file_upload_4_id: {
			"id": file_upload_4_id,
			"owner_id": user_1_id,
			"linked_chat_ids": [],
			"linked_assistant_ids": [assistant_1_id],
		},
		file_upload_5_id: {
			"id": file_upload_5_id,
			"owner_id": user_3_id,
			"linked_chat_ids": [],
			"linked_assistant_ids": [assistant_hub_version_1_id],
		},
	},
	"chat_provider": {
		chat_provider_1_id: {
			"id": chat_provider_1_id,
		},
		chat_provider_2_id: {
			"id": chat_provider_2_id,
		},
	},
	"mcp_server": {
		mcp_server_1_id: {
			"id": mcp_server_1_id,
		},
		mcp_server_2_id: {
			"id": mcp_server_2_id,
		},
	},
	"facet": {
		facet_1_id: {
			"id": facet_1_id,
		},
		facet_2_id: {
			"id": facet_2_id,
		},
	},
}

empty_config_permissions := {
	"chat_provider": [],
	"mcp_server": [],
	"facet": [],
}

group_config_permissions := {
	"chat_provider": [{
		"rule_type": "allow-for-group-members",
		"resource_ids": [chat_provider_2_id],
		"groups": ["premium"],
	}],
	"mcp_server": [{
		"rule_type": "allow-for-group-members",
		"resource_ids": [mcp_server_2_id],
		"groups": ["premium"],
	}],
	"facet": [{
		"rule_type": "allow-for-group-members",
		"resource_ids": [facet_2_id],
		"groups": ["premium"],
	}],
}

# Share grants data - assistant_1 is shared with user_2 as viewer
share_grants := [
	{
		"id": "grant-1",
		"resource_type": "assistant",
		"resource_id": assistant_1_id,
		"subject_type": "user",
		"subject_id_type": "id",
		"subject_id": user_2_id,
		"role": "viewer",
	},
]

share_grants_editor := [
	{
		"id": "grant-editor-1",
		"resource_type": "assistant",
		"resource_id": assistant_1_id,
		"subject_type": "user",
		"subject_id_type": "id",
		"subject_id": user_2_id,
		"role": "editor",
	},
]

share_grants_hub_version := [
	{
		"id": "grant-hub-version-1",
		"resource_type": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"subject_type": "user",
		"subject_id_type": "id",
		"subject_id": user_2_id,
		"role": "viewer",
	},
]

assistant_hub_versions_submitted := [{
	"id": "assistant-hub-version-record-1",
	"assistant_hub_assistant_id": "assistant-hub-assistant-1",
	"assistant_id": assistant_hub_version_1_id,
	"status": "submitted",
	"is_published": false,
	"is_current_published_version": false,
}]

assistant_hub_versions_review_accepted_unpublished := [{
	"id": "assistant-hub-version-record-1",
	"assistant_hub_assistant_id": "assistant-hub-assistant-1",
	"assistant_id": assistant_hub_version_1_id,
	"status": "review_accepted",
	"is_published": false,
	"is_current_published_version": false,
}]

assistant_hub_versions_review_accepted_published_not_current := [{
	"id": "assistant-hub-version-record-1",
	"assistant_hub_assistant_id": "assistant-hub-assistant-1",
	"assistant_id": assistant_hub_version_1_id,
	"status": "review_accepted",
	"is_published": true,
	"is_current_published_version": false,
}]

assistant_hub_versions_review_accepted_current_published := [{
	"id": "assistant-hub-version-record-1",
	"assistant_hub_assistant_id": "assistant-hub-assistant-1",
	"assistant_id": assistant_hub_version_1_id,
	"status": "review_accepted",
	"is_published": true,
	"is_current_published_version": true,
}]

assistant_hub_versions_review_declined := [{
	"id": "assistant-hub-version-record-1",
	"assistant_hub_assistant_id": "assistant-hub-assistant-1",
	"assistant_id": assistant_hub_version_1_id,
	"status": "review_declined",
	"is_published": false,
	"is_current_published_version": false,
}]

share_links := [
	{
		"id": "share-link-1",
		"resource_type": "chat",
		"resource_id": chat_1_id,
		"enabled": true,
	},
]

chat_sharing_enabled_config := {
	"chat_sharing": {
		"enabled": true,
	},
}

chat_sharing_disabled_config := {
	"chat_sharing": {
		"enabled": false,
	},
}

# Organization group IDs for testing
org_group_1_id := "org-group-1"
org_group_2_id := "org-group-2"

# Share grants data with organization_group - assistant_2 is shared with org-group-1
share_grants_with_org_group := [
	{
		"id": "grant-2",
		"resource_type": "assistant",
		"resource_id": assistant_2_id,
		"subject_type": "organization_group",
		"subject_id_type": "organization_group_id",
		"subject_id": org_group_1_id,
		"role": "viewer",
	},
]

# Share grants data with the whole organization - assistant_2 is shared with
# every logged-in user in the organization.
share_grants_with_organization := [
	{
		"id": "grant-organization-1",
		"resource_type": "assistant",
		"resource_id": assistant_2_id,
		"subject_type": "organization",
		"subject_id_type": "organization_id",
		"subject_id": "__organization__",
		"role": "viewer",
	},
]

# A user can read their own chat.
test_user_can_read_own_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# A user cannot read another user's chat.
test_user_cannot_read_other_users_chat if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as []
		with data.config as chat_sharing_enabled_config
}

# A share link must NOT grant generic chat read. Shared reads go only through the
# dedicated share-links messages route, which authorizes via the share link itself
# and serves the active thread only.
test_share_link_does_not_grant_generic_chat_read if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

test_user_cannot_read_shared_chat_when_feature_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_disabled_config
}

test_user_cannot_read_shared_chat_when_share_link_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as [{
			"id": "share-link-1",
			"resource_type": "chat",
			"resource_id": chat_1_id,
			"enabled": false,
		}]
		with data.config as chat_sharing_enabled_config
}

test_owner_can_share_own_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "share",
	} with data.resource_attributes as resource_attributes
}

test_user_can_shared_read_chat_with_active_share_link if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "shared_read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

test_user_cannot_shared_read_chat_without_share_link if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "shared_read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as []
		with data.config as chat_sharing_enabled_config
}

test_user_cannot_shared_read_chat_when_feature_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "shared_read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_disabled_config
}

test_user_cannot_shared_read_chat_when_share_link_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "shared_read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as [{
			"id": "share-link-1",
			"resource_type": "chat",
			"resource_id": chat_1_id,
			"enabled": false,
		}]
		with data.config as chat_sharing_enabled_config
}

test_user_cannot_shared_read_archived_chat if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "shared_read",
	} with data.resource_attributes as {"chat": {chat_1_id: {
		"id": chat_1_id,
		"owner_id": user_1_id,
		"archived_at": "2026-07-24T00:00:00Z",
	}}}
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

# `shared_read` never grants more than the shared view: the owner-only actions
# on the same chat stay denied for a share-link viewer.
test_shared_read_viewer_cannot_update_chat if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

test_shared_read_viewer_cannot_submit_message if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "submit_message",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

test_user_can_read_linked_file_via_shared_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_2_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as share_links
		with data.config as chat_sharing_enabled_config
}

test_user_cannot_read_linked_file_via_shared_chat_when_share_link_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_2_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_links as [{
			"id": "share-link-1",
			"resource_type": "chat",
			"resource_id": chat_1_id,
			"enabled": false,
		}]
		with data.config as chat_sharing_enabled_config
}

# A logged-in user can create a chat.
test_logged_in_user_can_create_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat_singleton",
		"resource_id": "__singleton__",
		"action": "create",
	}
}

# A not-logged-in user cannot create a chat.
test_anonymous_user_cannot_create_chat if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": "__not_logged_in__",
		"resource_kind": "chat_singleton",
		"resource_id": "__singleton__",
		"action": "create",
	}
}

# A logged-in user can read the organization-managed desktop sidecar configuration.
test_logged_in_user_can_read_desktop_sidecar_configuration if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "desktop_sidecar_configuration_singleton",
		"resource_id": "__singleton__",
		"action": "read",
	}
}

# A not-logged-in user cannot read the desktop sidecar configuration.
test_anonymous_user_cannot_read_desktop_sidecar_configuration if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": "__not_logged_in__",
		"resource_kind": "desktop_sidecar_configuration_singleton",
		"resource_id": "__singleton__",
		"action": "read",
	}
}

# A user can submit a message to their own chat.
test_user_can_submit_message_to_own_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "submit_message",
	} with data.resource_attributes as resource_attributes
}

# A user cannot submit a message to another user's chat.
test_user_cannot_submit_message_to_other_users_chat if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "chat",
		"resource_id": chat_1_id,
		"action": "submit_message",
	} with data.resource_attributes as resource_attributes
}

# --- Assistant Ownership Tests ---

# An owner can read their own assistant.
test_owner_can_read_own_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# An owner can update their own assistant.
test_owner_can_update_own_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
}

# An owner can share their own assistant.
test_owner_can_share_own_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "share",
	} with data.resource_attributes as resource_attributes
}

# A user cannot read another user's assistant without sharing.
test_user_cannot_read_other_users_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as []
}

# A user cannot update another user's assistant.
test_user_cannot_update_other_users_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# A user cannot share another user's assistant.
test_user_cannot_share_other_users_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "share",
	} with data.resource_attributes as resource_attributes
}

# --- Assistant Sharing Tests ---

# A viewer (via share_grant) can read the shared assistant.
test_viewer_can_read_shared_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# A viewer cannot update the shared assistant.
test_viewer_cannot_update_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# A viewer cannot share the shared assistant.
test_viewer_cannot_share_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "share",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# An editor can update an ordinary assistant when edit sharing is enabled.
test_editor_can_read_and_update_shared_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_editor
		with data.config as {"assistants": {"enable_edit_sharing": true}}
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_editor
		with data.config as {"assistants": {"enable_edit_sharing": true}}
}

# Disabling edit sharing removes editor update access, while viewer behavior
# remains covered by the tests above.
test_editor_cannot_update_shared_assistant_when_disabled if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_editor
		with data.config as {"assistants": {"enable_edit_sharing": false}}
}

# Assistant Hub version assistants remain immutable even when edit sharing is
# enabled.
test_editor_cannot_update_assistant_hub_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as [{
			"id": "grant-hub-editor-1",
			"resource_type": "assistant",
			"resource_id": assistant_hub_version_1_id,
			"subject_type": "user",
			"subject_id_type": "id",
			"subject_id": user_2_id,
			"role": "editor",
		}]
		with data.assistant_hub_versions as assistant_hub_versions_review_accepted_current_published
		with data.config as {"assistants": {"enable_edit_sharing": true}}
}

# --- Assistant Hub Review / Publication Workflow Tests ---

# The creator can read a submitted immutable hub-version assistant they own.
test_assistant_hub_creator_can_read_submitted_version if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_submitted
}

# A submitted version already has audience share grants, but viewers cannot read it before review.
test_assistant_hub_viewer_cannot_read_submitted_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_submitted
}

# Review acceptance alone is insufficient; rollout can be deferred via unpublished state.
test_assistant_hub_viewer_cannot_read_accepted_unpublished_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_review_accepted_unpublished
}

# Publishing without marking the version current is also insufficient.
test_assistant_hub_viewer_cannot_read_published_non_current_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_review_accepted_published_not_current
}

# A declined version remains inaccessible to audience viewers.
test_assistant_hub_viewer_cannot_read_declined_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_review_declined
}

# Audience viewers can read only after the version is accepted, published, and current.
test_assistant_hub_viewer_can_read_current_published_version if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_hub_version_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_review_accepted_current_published
}

# Linked files follow the same hub-version visibility gate for viewers.
test_assistant_hub_viewer_cannot_read_file_for_submitted_version if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_5_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_submitted
}

test_assistant_hub_viewer_can_read_file_for_current_published_version if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_5_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_hub_version
		with data.assistant_hub_versions as assistant_hub_versions_review_accepted_current_published
}

# --- File Upload Ownership Tests ---

# An owner can read their own file upload.
test_owner_can_read_own_file_upload if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# A non-owner cannot read another user's file upload.
test_user_cannot_read_other_users_file_upload if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# A user can update their own file upload.
test_owner_can_update_own_file_upload if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
}

# A user cannot update another user's file upload.
test_user_cannot_update_other_users_file_upload if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_1_id,
		"action": "update",
	} with data.resource_attributes as resource_attributes
}

# A user can read a file upload if they can read one of its linked chats.
test_user_can_read_file_upload_via_linked_chat if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_2_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# A user can read a file upload if they own one of its linked assistants.
test_assistant_owner_can_read_file_upload_via_linked_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_3_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
}

# A viewer (via assistant user share_grant) can read a linked file upload.
test_assistant_viewer_can_read_file_upload_via_user_share_grant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_4_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# A user in a shared organization_group can read a linked file upload.
test_user_in_org_group_can_read_file_upload_via_org_group_share_grant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_3_id,
		"action": "read",
		"organization_group_ids": [org_group_1_id],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_org_group
}

# A user without access to the linked assistant cannot read the linked file upload.
test_user_cannot_read_file_upload_via_unshared_linked_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "file_upload",
		"resource_id": file_upload_4_id,
		"action": "read",
		"organization_group_ids": [org_group_2_id],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# A user without a share grant cannot read the assistant.
test_user_without_grant_cannot_read_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "assistant",
		"resource_id": assistant_1_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants
}

# --- Assistant Creation Tests ---

# A logged-in user can create an assistant.
test_logged_in_user_can_create_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "assistant_singleton",
		"resource_id": "__singleton__",
		"action": "create",
	}
}

# A not-logged-in user cannot create an assistant.
test_anonymous_user_cannot_create_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": "__not_logged_in__",
		"resource_kind": "assistant_singleton",
		"resource_id": "__singleton__",
		"action": "create",
	}
}

# --- Share Grant Tests ---

# A logged-in user can create a share grant (ownership validated in model layer).
test_logged_in_user_can_create_share_grant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "share_grant",
		"resource_id": "grant-123",
		"action": "create",
	}
}

# A not-logged-in user cannot create a share grant.
test_anonymous_user_cannot_create_share_grant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": "__not_logged_in__",
		"resource_kind": "share_grant",
		"resource_id": "grant-123",
		"action": "create",
	}
}

# A logged-in user can read share grants (ownership validated in model layer).
test_logged_in_user_can_read_share_grant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "share_grant",
		"resource_id": "grant-123",
		"action": "read",
	}
}

# A logged-in user can delete share grants (ownership validated in model layer).
test_logged_in_user_can_delete_share_grant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "share_grant",
		"resource_id": "grant-123",
		"action": "delete",
	}
}

# --- Organization Group Sharing Tests ---

# A user in an organization_group can read an assistant shared with that group.
test_user_in_org_group_can_read_shared_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "read",
		"organization_group_ids": [org_group_1_id, org_group_2_id],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_org_group
}

# Any logged-in user can read an assistant shared with the whole organization.
test_logged_in_user_can_read_organization_shared_assistant if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_2_id,
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_organization
}

# An anonymous subject cannot use an organization-wide share grant.
test_anonymous_user_cannot_read_organization_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": "__not_logged_in__",
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "read",
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_organization
}

# A user NOT in the organization_group cannot read the assistant shared with that group.
test_user_not_in_org_group_cannot_read_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "read",
		"organization_group_ids": [org_group_2_id],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_org_group
}

# A user with no organization_group_ids cannot read the assistant shared with a group.
test_user_with_no_org_groups_cannot_read_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "read",
		"organization_group_ids": [],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_org_group
}

# A user in an organization_group cannot update an assistant shared with that group (read-only).
test_user_in_org_group_cannot_update_shared_assistant if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_3_id,
		"resource_kind": "assistant",
		"resource_id": assistant_2_id,
		"action": "update",
		"organization_group_ids": [org_group_1_id],
	} with data.resource_attributes as resource_attributes
		with data.share_grants as share_grants_with_org_group
}

# --- Config Resource Permission Tests ---

test_chat_provider_read_allowed_without_rules if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat_provider",
		"resource_id": chat_provider_1_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as empty_config_permissions
}

test_mcp_server_read_allowed_without_rules if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "mcp_server",
		"resource_id": mcp_server_1_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as empty_config_permissions
}

test_facet_read_allowed_without_rules if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "facet",
		"resource_id": facet_1_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as empty_config_permissions
}

test_chat_provider_read_allowed_for_matching_group_rule if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat_provider",
		"resource_id": chat_provider_2_id,
		"action": "read",
		"groups": ["premium"],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

test_chat_provider_read_denied_without_matching_group_rule if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "chat_provider",
		"resource_id": chat_provider_2_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

test_mcp_server_read_allowed_for_matching_group_rule if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "mcp_server",
		"resource_id": mcp_server_2_id,
		"action": "read",
		"groups": ["premium"],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

test_mcp_server_read_denied_without_matching_group_rule if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "mcp_server",
		"resource_id": mcp_server_2_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

test_facet_read_allowed_for_matching_group_rule if {
	backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "facet",
		"resource_id": facet_2_id,
		"action": "read",
		"groups": ["premium"],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

test_facet_read_denied_without_matching_group_rule if {
	not backend.allow with input as {
		"subject_kind": "user",
		"subject_id": user_1_id,
		"resource_kind": "facet",
		"resource_id": facet_2_id,
		"action": "read",
		"groups": [],
	} with data.resource_attributes as resource_attributes
		with data.config_permissions as group_config_permissions
}

# The production input must completely replace legacy resource snapshots.
test_input_facts_override_legacy_resource_ownership if {
	not backend.allow with input as {
		"subject_kind": "user", "subject_id": user_1_id,
		"resource_kind": "chat", "resource_id": chat_1_id, "action": "read",
		"facts": {"resource_attributes": {"chat": {}}},
	}
		with data.resource_attributes as resource_attributes
}

test_batch_organization_editor_grant_is_resource_scoped if {
	not backend.allow with input as {
		"subject_kind": "user", "subject_id": user_3_id,
		"resource_kind": "assistant", "resource_id": assistant_2_id, "action": "update",
		"facts": {
			"resource_attributes": resource_attributes,
			"assistant_hub_versions": [],
			"share_grants": [{
				"resource_type": "assistant", "resource_id": assistant_1_id,
				"subject_type": "organization", "subject_id_type": "organization_id",
				"subject_id": "__organization__", "role": "editor",
			}],
		},
	}
		with data.config as {"assistants": {"enable_edit_sharing": true}}
}

test_batch_group_editor_grant_is_resource_scoped if {
	not backend.allow with input as {
		"subject_kind": "user", "subject_id": user_3_id,
		"resource_kind": "assistant", "resource_id": assistant_2_id, "action": "update",
		"organization_group_ids": ["group"],
		"facts": {
			"resource_attributes": resource_attributes,
			"assistant_hub_versions": [],
			"share_grants": [{
				"resource_type": "assistant", "resource_id": assistant_1_id,
				"subject_type": "organization_group", "subject_id_type": "organization_group_id",
				"subject_id": "group", "role": "editor",
			}],
		},
	}
		with data.config as {"assistants": {"enable_edit_sharing": true}}
}

test_logged_in_user_can_search_sharepoint if {
	backend.allow with input as {"subject_kind": "user", "subject_id": user_1_id, "resource_kind": "sharepoint_search_singleton", "resource_id": "__singleton__", "action": "read"}
}

test_anonymous_user_cannot_search_sharepoint if {
	not backend.allow with input as {"subject_kind": "user", "subject_id": "__not_logged_in__", "resource_kind": "sharepoint_search_singleton", "resource_id": "__singleton__", "action": "read"}
}

test_sharepoint_search_does_not_authorize_writes if {
	not backend.allow with input as {"subject_kind": "user", "subject_id": user_1_id, "resource_kind": "sharepoint_search_singleton", "resource_id": "__singleton__", "action": "update"}
}

test_direct_share_requires_effective_editor_and_both_flags if {
	request := {"subject_kind": "user", "subject_id": user_2_id, "resource_kind": "assistant", "resource_id": assistant_1_id, "action": "share", "organization_group_ids": ["team"]}
	targets := [
		{"subject_type": "user", "subject_id_type": "id", "subject_id": user_2_id},
		{"subject_type": "organization_group", "subject_id_type": "organization_group_id", "subject_id": "team"},
		{"subject_type": "organization", "subject_id_type": "organization_id", "subject_id": "__organization__"},
	]
	every target in targets {
		grant := object.union(target, {"resource_type": "assistant", "resource_id": assistant_1_id, "role": "editor"})
		backend.allow with input as request
			with data.resource_attributes as resource_attributes
			with data.share_grants as [grant]
			with data.config as {"assistants": {"enable_edit_sharing": true, "allow_editors_to_manage_sharing": true}}
		not backend.allow with input as request
			with data.resource_attributes as resource_attributes
			with data.share_grants as [grant]
			with data.config as {"assistants": {"enable_edit_sharing": false, "allow_editors_to_manage_sharing": true}}
		not backend.allow with input as request
			with data.resource_attributes as resource_attributes
			with data.share_grants as [grant]
			with data.config as {"assistants": {"enable_edit_sharing": true, "allow_editors_to_manage_sharing": false}}
		viewer := object.union(grant, {"role": "viewer"})
		not backend.allow with input as request
			with data.resource_attributes as resource_attributes
			with data.share_grants as [viewer]
			with data.config as {"assistants": {"enable_edit_sharing": true, "allow_editors_to_manage_sharing": true}}
	}
}
