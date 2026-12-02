BEGIN;

ALTER TABLE public.assistant_hub_assistant_versions DROP COLUMN submitted_by_user_id;

COMMIT;
