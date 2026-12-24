DROP INDEX "works_latest";--> statement-breakpoint
DROP INDEX "works_theme_latest";--> statement-breakpoint
ALTER TABLE "catalog_identities" ADD COLUMN "release_number" integer;--> statement-breakpoint
CREATE INDEX "works_latest" ON "works" USING btree ("published_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "works_theme_latest" ON "works" USING btree ("theme","published_at" DESC NULLS LAST,"id");--> statement-breakpoint
ALTER TABLE "catalog_identities" ADD CONSTRAINT "catalog_identities_release_number_unique" UNIQUE("release_number");--> statement-breakpoint
-- The old ledger already protects (kind, public_id) and (kind, slug).
-- Its ACCESS EXCLUSIVE lock is held until the enclosing migration commits.
ALTER TABLE catalog_identities DISABLE TRIGGER permanent_names;
UPDATE catalog_identities i SET release_number = r.number
FROM releases r WHERE i.kind = 'releases' AND i.public_id = r.id AND i.slug = r.slug;
DO $body$
BEGIN
  IF EXISTS (SELECT FROM catalog_identities WHERE kind='releases' AND release_number IS NULL) THEN
    IF to_regclass('public.ndv_legacy_numbers') IS NOT NULL THEN
      UPDATE catalog_identities i SET release_number = h.number
      FROM (SELECT id,slug,MIN(number) AS number FROM public.ndv_legacy_numbers
            GROUP BY id,slug HAVING count(*)=1) h
      WHERE i.kind='releases' AND i.release_number IS NULL AND i.public_id=h.id AND i.slug=h.slug;
    END IF;
    IF EXISTS (SELECT FROM catalog_identities WHERE kind='releases' AND release_number IS NULL) THEN
      RAISE EXCEPTION 'Missing retired release numbers. Recover ndv_legacy_numbers from Git.';
    END IF;
  END IF;
END $body$;
ALTER TABLE catalog_identities ENABLE TRIGGER permanent_names;
--> statement-breakpoint
ALTER TABLE "catalog_identities" ADD CONSTRAINT "reserved_number" CHECK ((kind='works' and release_number is null) or (kind='releases' and release_number is not null and release_number>0));
--> statement-breakpoint
-- Serialize the two small identity namespaces in the same order, before row locks.
CREATE FUNCTION lock_catalog_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(25002);
  RETURN NULL;
END $$;
CREATE TRIGGER serialize_works BEFORE INSERT OR UPDATE OR DELETE ON works
FOR EACH STATEMENT EXECUTE FUNCTION lock_catalog_identity();
CREATE TRIGGER serialize_releases BEFORE INSERT OR UPDATE OR DELETE ON releases
FOR EACH STATEMENT EXECUTE FUNCTION lock_catalog_identity();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reserve_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  current_row jsonb;
  edition integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slug IS DISTINCT FROM OLD.slug
       OR (to_jsonb(NEW)->'number') IS DISTINCT FROM (to_jsonb(OLD)->'number') THEN
      RAISE EXCEPTION 'Catalog identity cannot change' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'works' THEN
    SELECT to_jsonb(w) INTO current_row FROM works w WHERE w.id = NEW.id;
  ELSE
    SELECT to_jsonb(r) INTO current_row FROM releases r WHERE r.id = NEW.id;
  END IF;
  IF current_row IS NOT NULL THEN
    IF current_row = to_jsonb(NEW) THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'Active identity has different metadata' USING ERRCODE = '23505';
  END IF;

  IF TG_TABLE_NAME = 'works' THEN
    IF NEW.id IS NULL THEN
      UPDATE work_allocator SET next_id = next_id + 1 RETURNING next_id - 1 INTO STRICT NEW.id;
    ELSE
      UPDATE work_allocator SET next_id = NEW.id + 1 WHERE next_id <= NEW.id;
    END IF;
  ELSE
    IF NEW.number IS NULL THEN
      SELECT coalesce(max(release_number), 0) + 1 INTO NEW.number FROM catalog_identities;
    END IF;
    edition := NEW.number;
  END IF;
  INSERT INTO catalog_identities(kind, public_id, slug, release_number)
    VALUES (TG_TABLE_NAME, NEW.id::text, NEW.slug, edition);
  RETURN NEW;
END $$;
DROP TRIGGER reserve_release ON releases;
CREATE TRIGGER reserve_release BEFORE INSERT OR UPDATE OF id,slug,number ON releases
FOR EACH ROW EXECUTE FUNCTION reserve_identity();
REVOKE EXECUTE ON FUNCTION reserve_identity(), immutable_record(), lock_catalog_identity() FROM PUBLIC;
