BEGIN;
CREATE TABLE public.worker_instances (
    incarnation uuid PRIMARY KEY,
    name text NOT NULL,
    heartbeat timestamptz NOT NULL
);
COMMIT;
