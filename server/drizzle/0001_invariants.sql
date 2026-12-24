-- Insert a release and its members in either order with respect to its cover.
ALTER TABLE releases ADD CONSTRAINT cover_membership
  FOREIGN KEY (id, cover) REFERENCES release_members(release_id, work_id)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
INSERT INTO work_allocator(next_id) VALUES (0);
--> statement-breakpoint
CREATE FUNCTION reserve_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slug IS DISTINCT FROM OLD.slug THEN
      RAISE EXCEPTION 'Catalog identity cannot change' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'works' THEN
    IF NEW.id IS NULL THEN
      UPDATE work_allocator SET next_id = next_id + 1 RETURNING next_id - 1 INTO STRICT NEW.id;
    ELSE
      UPDATE work_allocator SET next_id = greatest(next_id, NEW.id + 1);
    END IF;
  END IF;
  INSERT INTO catalog_identities(kind, public_id, slug) VALUES (TG_TABLE_NAME, NEW.id::text, NEW.slug);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reserve_work BEFORE INSERT OR UPDATE OF id,slug ON works
FOR EACH ROW EXECUTE FUNCTION reserve_identity();
--> statement-breakpoint
CREATE TRIGGER reserve_release BEFORE INSERT OR UPDATE OF id,slug ON releases
FOR EACH ROW EXECUTE FUNCTION reserve_identity();
--> statement-breakpoint
CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% records are immutable', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER permanent_names BEFORE UPDATE OR DELETE ON catalog_identities
FOR EACH ROW EXECUTE FUNCTION immutable_record();
--> statement-breakpoint
CREATE TRIGGER immutable_bytes BEFORE UPDATE ON media_files
FOR EACH ROW EXECUTE FUNCTION immutable_record();
--> statement-breakpoint
CREATE TRIGGER immutable_version BEFORE UPDATE OR DELETE ON asset_versions
FOR EACH ROW EXECUTE FUNCTION immutable_record();
