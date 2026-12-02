BEGIN;

SELECT file_upload_id, chat_id FROM public.file_upload_references WHERE false;
SELECT provider_id, storage_path, storage_namespace, due_at FROM public.file_storage_deletions WHERE false;
SELECT leaf, retired FROM public.file_storage_keys WHERE false;
SELECT id FROM public.retired_file_upload_ids WHERE false;
SELECT file_upload_id FROM public.chat_file_cleanup_candidates WHERE false;
SELECT 1 / count(*) FROM public.referenced_file_upload_ids(
    '{"content":[{"output":{"file_upload_ids":["12345678-abcd-4000-8000-000000000000"]}}]}'
);
SELECT 1 / count(*) FROM pg_trigger WHERE tgrelid = 'public.messages'::regclass
    AND tgname = 'sync_file_upload_references' AND tgenabled <> 'D';

ROLLBACK;
