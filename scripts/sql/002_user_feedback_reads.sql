BEGIN;

CREATE TABLE IF NOT EXISTS public.user_feedback_reads (
    feedback_id uuid PRIMARY KEY REFERENCES public.user_feedbacks(id) ON DELETE CASCADE,
    reviewed_at timestamptz NOT NULL,
    read_at timestamptz NOT NULL
);

ALTER TABLE public.user_feedback_reads ENABLE ROW LEVEL SECURITY;

COMMIT;
