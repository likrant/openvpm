BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM drizzle.__drizzle_migrations
    WHERE created_at = 1798622219177
  ) THEN
    RAISE EXCEPTION '0130 compatibility migration is already registered';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM drizzle.__drizzle_migrations
    WHERE created_at IN (
      1797708889700, 1797717923191, 1797755881383, 1797796729951
    )
  ) THEN
    RAISE EXCEPTION 'Legacy fork migration history was not detected';
  END IF;
END $$;

\i /migration/0130_reconcile_legacy_fork_history.sql

INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
VALUES ('4ed0029d018e8aebab308c306ba5248d68443fef7d020dd8099fedf7b0c74644', 1798622219177);

COMMIT;
