BEGIN;

ALTER TABLE public.file_uploads DROP COLUMN extraction_attempts;

COMMIT;
