BEGIN;

SELECT extraction_attempts FROM public.file_uploads WHERE false;

ROLLBACK;
