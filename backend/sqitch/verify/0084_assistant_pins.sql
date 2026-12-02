BEGIN;

SELECT user_id, assistant_id, hub_assistant_id, created_at FROM public.assistant_pins WHERE false;

ROLLBACK;
