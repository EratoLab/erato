BEGIN;

DROP TRIGGER guard_file_upload_registration ON public.file_uploads;
DROP FUNCTION public.guard_file_upload_registration();
DROP TABLE public.file_storage_deletions;
DROP TABLE public.file_storage_keys;
DROP INDEX public.file_uploads_storage_leaf;
DROP FUNCTION public.file_storage_leaf(text);

DROP TRIGGER sync_file_upload_references ON public.scheduled_deliveries;
DROP TRIGGER sync_file_upload_references ON public.scheduled_items;
DROP TRIGGER sync_file_upload_references ON public.client_operation_attempts;
DROP TRIGGER sync_file_upload_references ON public.chats;
DROP TRIGGER sync_file_upload_references ON public.assistants;
DROP TRIGGER sync_file_upload_references ON public.messages;
DROP FUNCTION public.sync_file_upload_references();
DROP FUNCTION public.referenced_file_upload_ids(jsonb);
DROP TABLE public.file_upload_references;
DROP INDEX public.chats_retention_cutoff;
DROP TABLE public.chat_file_cleanup_candidates;
DROP TABLE public.retired_file_upload_ids;

ALTER TABLE public.assistant_file_uploads
    DROP CONSTRAINT assistant_file_uploads_file_upload_id_fkey,
    ADD CONSTRAINT assistant_file_uploads_file_upload_id_fkey
        FOREIGN KEY (file_upload_id) REFERENCES public.file_uploads(id) ON DELETE CASCADE;
ALTER TABLE public.chat_file_uploads
    DROP CONSTRAINT chat_file_uploads_file_upload_id_fkey,
    ADD CONSTRAINT chat_file_uploads_file_upload_id_fkey
        FOREIGN KEY (file_upload_id) REFERENCES public.file_uploads(id) ON DELETE CASCADE;

COMMIT;
