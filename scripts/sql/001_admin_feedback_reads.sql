BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_feedback_reads (
    admin_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    feedback_id uuid NOT NULL REFERENCES public.user_feedbacks(id) ON DELETE CASCADE,
    read_at timestamptz NOT NULL,
    PRIMARY KEY (admin_id, feedback_id)
);

CREATE INDEX IF NOT EXISTS ix_admin_feedback_reads_feedback_id
    ON public.admin_feedback_reads (feedback_id);

ALTER TABLE public.admin_feedback_reads ENABLE ROW LEVEL SECURITY;

COMMIT;
