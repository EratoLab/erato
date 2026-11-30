BEGIN;

ALTER TABLE public.chats DROP COLUMN reasoning_efforts;

COMMIT;
