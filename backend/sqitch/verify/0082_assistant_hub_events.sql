BEGIN;

SELECT id, assistant_hub_assistant_id, version_id, action, actor_user_id, created_at FROM assistant_hub_events WHERE false;

ROLLBACK;
