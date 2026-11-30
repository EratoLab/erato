BEGIN;

ALTER TABLE public.chats ADD COLUMN reasoning_efforts jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMIT;
