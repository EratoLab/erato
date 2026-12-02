BEGIN;

SELECT submitted_by_user_id FROM public.assistant_hub_assistant_versions WHERE false;

ROLLBACK;
