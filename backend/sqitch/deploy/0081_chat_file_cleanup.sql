BEGIN;

-- The triggers protect writes from old replicas too. Freeze the sources during
-- the backfill so enabling the worker never exposes a partially indexed history.
LOCK TABLE public.messages, public.assistants, public.chats,
    public.client_operation_attempts, public.scheduled_items, public.scheduled_deliveries
    IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.chat_file_uploads
    DROP CONSTRAINT chat_file_uploads_file_upload_id_fkey,
    ADD CONSTRAINT chat_file_uploads_file_upload_id_fkey
        FOREIGN KEY (file_upload_id) REFERENCES public.file_uploads(id) ON DELETE RESTRICT;
ALTER TABLE public.assistant_file_uploads
    DROP CONSTRAINT assistant_file_uploads_file_upload_id_fkey,
    ADD CONSTRAINT assistant_file_uploads_file_upload_id_fkey
        FOREIGN KEY (file_upload_id) REFERENCES public.file_uploads(id) ON DELETE RESTRICT;

CREATE TABLE public.retired_file_upload_ids (id uuid PRIMARY KEY);
-- Remember files detached by a previous chat purge. A legacy pointer-only
-- chat can later make one of these eligible without treating a pasted link
-- to a standalone upload as proof that the chat owns it.
CREATE TABLE public.chat_file_cleanup_candidates (
    file_upload_id uuid PRIMARY KEY REFERENCES public.file_uploads(id) ON DELETE CASCADE
);

-- Source deletion is handled by the same trigger that indexes source writes.
-- Only the upload side is restrictive. The chat index covers purge candidates
-- even if an old writer copied a message without copying its attachment links.
CREATE TABLE public.file_upload_references (
    source_table name NOT NULL,
    source_id uuid NOT NULL,
    chat_id uuid,
    file_upload_id uuid NOT NULL REFERENCES public.file_uploads(id) ON DELETE RESTRICT,
    PRIMARY KEY (source_table, source_id, file_upload_id)
);
CREATE INDEX file_upload_references_upload ON public.file_upload_references(file_upload_id);
CREATE INDEX file_upload_references_chat ON public.file_upload_references(chat_id)
    WHERE chat_id IS NOT NULL;
CREATE INDEX chats_retention_cutoff ON public.chats(archived_at, id)
    WHERE archived_at IS NOT NULL;

CREATE FUNCTION public.referenced_file_upload_ids(content jsonb) RETURNS SETOF uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
    WITH uuid_pattern(value) AS (
        VALUES ('[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}')
    ),
    candidates(value) AS (
        SELECT part #>> '{}'
        FROM unnest(ARRAY[
            '$.**.file_upload_id', '$.**.fileUploadId', '$.**.fileId', '$.**.file_id',
            '$.**.input_file_uploads[*]', '$.**.file_upload_ids[*]', '$.**.fileUploadIds[*]',
            '$.**.file_ids[*]', '$.**.fileIds[*]',
            '$.**.retained_file_ids[*]'
        ]::jsonpath[]) AS fields(path)
        CROSS JOIN LATERAL jsonb_path_query(content, fields.path) AS values(part)
        WHERE jsonb_typeof(part) = 'string'
        UNION ALL
        SELECT matched[1]
        FROM uuid_pattern,
            regexp_matches(content::text,
                '(?:erato-file://|/api/v1beta/files/|erato_file_id:)(' || value || ')',
                'gi') AS matches(matched)
    )
    SELECT DISTINCT candidates.value::uuid
    FROM candidates, uuid_pattern
    WHERE candidates.value ~ ('^' || uuid_pattern.value || '$')
$$;

CREATE FUNCTION public.sync_file_upload_references() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    source uuid;
    document jsonb;
    old_document jsonb;
    file_fields jsonb := '[]';
    source_chat uuid;
    field text;
    i integer;
    upload uuid;
BEGIN
    document := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    source := (document ->> TG_ARGV[0])::uuid;
    IF TG_OP = 'UPDATE' THEN
        old_document := to_jsonb(OLD);
        IF NOT EXISTS (
            SELECT FROM unnest(TG_ARGV) AS fields(key)
            WHERE (document -> key) IS DISTINCT FROM (old_document -> key)
        ) THEN
            RETURN NULL;
        END IF;
    END IF;
    IF TG_OP <> 'INSERT' THEN
        DELETE FROM public.file_upload_references
        WHERE source_table = TG_TABLE_NAME AND source_id = (to_jsonb(OLD) ->> TG_ARGV[0])::uuid;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN NULL;
    END IF;

    source_chat := (document ->> TG_ARGV[1])::uuid;
    FOR i IN 2 .. TG_NARGS - 1 LOOP
        field := TG_ARGV[i];
        file_fields := file_fields || jsonb_build_object(field, document -> field);
    END LOOP;

    FOR upload IN SELECT id FROM public.referenced_file_upload_ids(file_fields) AS f(id) ORDER BY id
    LOOP
        -- Wait for a concurrent retire operation before accepting the reference.
        -- A never-issued ID can occur in model output or old data.
        PERFORM 1 FROM public.file_uploads WHERE id = upload FOR KEY SHARE;
        IF FOUND THEN
            INSERT INTO public.file_upload_references (source_table, source_id, chat_id, file_upload_id)
            VALUES (TG_TABLE_NAME, source, source_chat, upload);
        ELSIF EXISTS (SELECT FROM public.retired_file_upload_ids WHERE id = upload) THEN
            RAISE foreign_key_violation USING MESSAGE = 'Referenced upload has been retired';
        END IF;
    END LOOP;
    RETURN NULL;
END
$$;

-- Backfill via the same extractor as the write triggers. Historical dangling
-- references have no upload or bytes for this migration to protect.
INSERT INTO public.file_upload_references (source_table, source_id, chat_id, file_upload_id)
SELECT sources.source_table::name, sources.id, sources.chat_id, file_uploads.id
FROM (
    SELECT 'messages' AS source_table, id, chat_id,
        jsonb_build_object('raw_message', raw_message, 'generation_input_messages', generation_input_messages,
            'input_file_uploads', input_file_uploads, 'generation_parameters', generation_parameters,
            'generation_metadata', generation_metadata, 'input_parameters', input_parameters) AS content
    FROM public.messages
    UNION ALL
    SELECT 'assistants', id, NULL,
        jsonb_build_array(prompt, description, welcome_message, starter_prompts)
    FROM public.assistants
    UNION ALL
    SELECT 'chats', id, id, assistant_configuration
    FROM public.chats
    UNION ALL
    SELECT 'client_operation_attempts', attempt_id, chat_id,
        jsonb_build_array(request, result, validated_result)
    FROM public.client_operation_attempts
    UNION ALL
    SELECT 'scheduled_items', id, NULL, jsonb_build_array(message, origin)
    FROM public.scheduled_items
    UNION ALL
    SELECT 'scheduled_deliveries', id, NULL, jsonb_build_array(payload, origin)
    FROM public.scheduled_deliveries
) AS sources
CROSS JOIN LATERAL public.referenced_file_upload_ids(sources.content) AS refs(id)
JOIN public.file_uploads ON file_uploads.id = refs.id;

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF chat_id, raw_message, generation_input_messages,
    input_file_uploads, generation_parameters, generation_metadata, input_parameters ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'id', 'chat_id', 'raw_message', 'generation_input_messages', 'input_file_uploads',
    'generation_parameters', 'generation_metadata', 'input_parameters');

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF prompt, description, welcome_message, starter_prompts ON public.assistants
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'id', '', 'prompt', 'description', 'welcome_message', 'starter_prompts');

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF assistant_configuration ON public.chats
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'id', 'id', 'assistant_configuration');

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF chat_id, request, result, validated_result ON public.client_operation_attempts
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'attempt_id', 'chat_id', 'request', 'result', 'validated_result');

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF message, origin ON public.scheduled_items
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'id', '', 'message', 'origin');

CREATE TRIGGER sync_file_upload_references
AFTER INSERT OR DELETE OR UPDATE OF payload, origin ON public.scheduled_deliveries
FOR EACH ROW EXECUTE FUNCTION public.sync_file_upload_references(
    'id', '', 'payload', 'origin');

-- Aliases may use a different provider ID, endpoint spelling or root for the
-- same object. A common final path component is necessary to name the same
-- OpenDAL object. Protect it across providers, even for legacy configurations
-- whose physical identity we cannot reconstruct. False matches retain bytes.
CREATE FUNCTION public.file_storage_leaf(path text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
    SELECT regexp_replace(
        rtrim(btrim(path, E' \t\n\r\f\013' || U&'\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'), '/'),
        '^.*/', '')
$$;

CREATE INDEX file_uploads_storage_leaf ON public.file_uploads(
    public.file_storage_leaf(file_storage_path)
) WHERE file_storage_provider_id <> 'integrations_sharepoint';

CREATE TABLE public.file_storage_keys (
    leaf text PRIMARY KEY,
    retired boolean NOT NULL DEFAULT false
);

CREATE TABLE public.file_storage_deletions (
    provider_id text NOT NULL,
    storage_path text NOT NULL,
    -- Stable fingerprint of the target at enqueue time, without credentials.
    storage_namespace text,
    due_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    last_error text,
    PRIMARY KEY (provider_id, storage_path)
);
CREATE INDEX file_storage_deletions_due ON public.file_storage_deletions(due_at);

CREATE FUNCTION public.guard_file_upload_registration() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' AND EXISTS (SELECT FROM public.retired_file_upload_ids WHERE id = NEW.id) THEN
        RAISE foreign_key_violation USING MESSAGE = 'Upload ID has been retired';
    END IF;
    IF NEW.file_storage_provider_id <> 'integrations_sharepoint' THEN
        -- Use a row write to serialize registrations with retirement even when
        -- a registering transaction started under an older snapshot.
        INSERT INTO public.file_storage_keys AS keys (leaf)
        VALUES (public.file_storage_leaf(NEW.file_storage_path))
        ON CONFLICT (leaf) DO UPDATE SET retired = false WHERE NOT keys.retired;
        IF NOT FOUND THEN
            RAISE foreign_key_violation USING MESSAGE = 'Upload storage key has been retired';
        END IF;
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER guard_file_upload_registration
BEFORE INSERT OR UPDATE OF file_storage_provider_id, file_storage_path ON public.file_uploads
FOR EACH ROW EXECUTE FUNCTION public.guard_file_upload_registration();

COMMIT;
