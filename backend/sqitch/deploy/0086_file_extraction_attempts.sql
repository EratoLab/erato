BEGIN;

ALTER TABLE public.file_uploads ADD COLUMN extraction_attempts jsonb;

COMMIT;
