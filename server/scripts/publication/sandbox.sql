-- Applied only inside a newly created disposable fixture after storage binding.
CREATE TABLE rehearsal (
 id uuid PRIMARY KEY,
 storage_id uuid NOT NULL,
 candidate jsonb NOT NULL,
 review text NOT NULL,
 summary jsonb NOT NULL,
 staged text[] NOT NULL DEFAULT '{}',
 inspected text,
 approval text,
 result jsonb,
 withdrawal jsonb,
 cancelled boolean NOT NULL DEFAULT false,
 expires timestamptz NOT NULL DEFAULT now()+interval '2 hours',
 CHECK (result IS NULL OR approval=review AND inspected=review),
 CHECK (withdrawal IS NULL OR result IS NOT NULL)
);
REVOKE ALL ON rehearsal FROM PUBLIC;
