BEGIN;

SELECT client_message_id FROM public.messages WHERE false;
SELECT 1 / count(*) FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'messages_client_message_id_key';

ROLLBACK;
