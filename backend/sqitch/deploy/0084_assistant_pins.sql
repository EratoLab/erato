BEGIN;

CREATE TABLE public.assistant_pins (
    user_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
    assistant_id uuid REFERENCES public.assistants ON DELETE CASCADE,
    hub_assistant_id uuid REFERENCES public.assistant_hub_assistants ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(assistant_id, hub_assistant_id) = 1),
    UNIQUE (user_id, assistant_id),
    UNIQUE (user_id, hub_assistant_id)
);

COMMIT;
