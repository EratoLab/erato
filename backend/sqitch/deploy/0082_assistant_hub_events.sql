BEGIN;

CREATE TABLE assistant_hub_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assistant_hub_assistant_id uuid NOT NULL REFERENCES assistant_hub_assistants(id) ON DELETE CASCADE,
    version_id uuid REFERENCES assistant_hub_assistant_versions(id),
    action text NOT NULL CHECK (action IN ('submitted', 'version_submitted', 'accepted', 'rejected', 'withdrawn', 'published', 'unpublished', 'made_current', 'featured', 'unfeatured')),
    -- Keep attribution after the actor's account is deleted.
    actor_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((version_id IS NULL) = (action IN ('featured', 'unfeatured')))
);
CREATE INDEX assistant_hub_events_history_idx
    ON assistant_hub_events (assistant_hub_assistant_id, created_at DESC, id DESC);

COMMIT;
