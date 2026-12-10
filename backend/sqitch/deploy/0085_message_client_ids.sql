BEGIN;

-- The id a client gave the message it submitted, so a re-send of the same
-- submit after a network failure finds the saved message instead of saving it
-- again. Only user messages written through the submit endpoint carry one.
ALTER TABLE public.messages ADD COLUMN client_message_id uuid;

CREATE UNIQUE INDEX messages_client_message_id_key
    ON public.messages USING btree (client_message_id);

COMMIT;
