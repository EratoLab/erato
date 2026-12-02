BEGIN;

ALTER TABLE public.assistant_hub_assistant_versions ADD COLUMN submitted_by_user_id uuid REFERENCES public.users(id);

COMMIT;
