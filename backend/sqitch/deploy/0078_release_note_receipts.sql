BEGIN;
CREATE UNIQUE INDEX release_note_receipts ON public.scheduled_deliveries (user_id, dedupe_key) WHERE kind = 'release_note';
COMMIT;
