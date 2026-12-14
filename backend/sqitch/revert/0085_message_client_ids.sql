BEGIN;

DROP INDEX public.messages_client_message_id_key;
ALTER TABLE public.messages DROP COLUMN client_message_id;

COMMIT;
