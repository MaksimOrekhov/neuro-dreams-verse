CREATE TABLE "desktop_identities" (
	"owner" text,
	"kind" text NOT NULL,
	"public_id" text NOT NULL,
	"slug" text NOT NULL,
	CONSTRAINT "desktop_identities_kind_public_id_pk" PRIMARY KEY("kind","public_id"),
	CONSTRAINT "desktop_identities_kind_slug_unique" UNIQUE("kind","slug"),
	CONSTRAINT "desktop_owner" CHECK (("desktop_identities"."kind"='works') = ("desktop_identities"."owner" IS NOT NULL)),
	CONSTRAINT "desktop_kind" CHECK ("desktop_identities"."kind" in ('works','releases'))
);
--> statement-breakpoint
CREATE TABLE "desktop_media" (
	"sha256" text PRIMARY KEY NOT NULL,
	"format" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	CONSTRAINT "desktop_integrity" CHECK (encode(sha256("desktop_media"."bytes"),'hex') = "desktop_media"."sha256"),
	CONSTRAINT "desktop_hash" CHECK ("desktop_media"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "desktop_format" CHECK ("desktop_media"."format" in ('png','webp'))
);
--> statement-breakpoint
CREATE TABLE "desktop_publication" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"revision" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	CONSTRAINT "desktop_singleton" CHECK ("desktop_publication"."singleton"),
	CONSTRAINT "desktop_revision" CHECK ("desktop_publication"."revision">0 AND "desktop_publication"."snapshot"->>'revision' = "desktop_publication"."revision"::text)
);

--> statement-breakpoint
-- Retain retired names without changing the Mobile ledger or triggering a
-- Mobile cache invalidation for each new Desktop edition.
CREATE TRIGGER desktop_permanent_names BEFORE UPDATE OR DELETE ON desktop_identities
FOR EACH ROW EXECUTE FUNCTION immutable_record();
--> statement-breakpoint
CREATE FUNCTION distinct_orientation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(25002);
  IF TG_TABLE_NAME = 'catalog_identities' THEN
    IF EXISTS (SELECT FROM desktop_identities WHERE kind=NEW.kind AND
               (public_id=NEW.public_id OR slug=NEW.slug)) THEN
      RAISE EXCEPTION 'Reserved Desktop identity' USING ERRCODE='23505';
    END IF;
  ELSIF EXISTS (SELECT FROM catalog_identities WHERE kind=NEW.kind AND
               (public_id=NEW.public_id OR slug=NEW.slug)) THEN
    RAISE EXCEPTION 'Reserved Mobile identity' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION distinct_orientation() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER distinct_orientation BEFORE INSERT ON catalog_identities
FOR EACH ROW EXECUTE FUNCTION distinct_orientation();
--> statement-breakpoint
CREATE TRIGGER distinct_orientation BEFORE INSERT ON desktop_identities
FOR EACH ROW EXECUTE FUNCTION distinct_orientation();
