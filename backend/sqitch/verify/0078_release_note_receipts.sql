BEGIN;
SELECT 1 / count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'release_note_receipts';
ROLLBACK;
