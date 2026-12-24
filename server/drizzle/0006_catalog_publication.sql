CREATE TABLE "catalog_publication" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"generation" uuid DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" bigint NOT NULL,
	"storage_id" uuid NOT NULL,
	"manifest" jsonb NOT NULL,
	CONSTRAINT "catalog_publication_singleton" CHECK (singleton)
);
--> statement-breakpoint
ALTER TABLE "catalog_publication" ADD CONSTRAINT "catalog_publication_revision_id_catalog_imports_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."catalog_imports"("revision_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Never patch the public projection. Revoke it in the writer's transaction.
CREATE TRIGGER immutable_publication BEFORE UPDATE ON catalog_publication
FOR EACH ROW EXECUTE FUNCTION immutable_record();
--> statement-breakpoint
CREATE FUNCTION invalidate_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.catalog_publication;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION invalidate_publication() FROM PUBLIC;
--> statement-breakpoint
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'themes','works','releases','release_members','work_tags','work_palette',
    'release_swatches','home_collections','home_featured','media_files','asset_versions',
    'catalog_identities','work_allocator','catalog_revisions','catalog_imports',
    'published_media','media_binding'
  ] LOOP
    EXECUTE format('CREATE TRIGGER invalidate_publication AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.invalidate_publication()',relation_name);
  END LOOP;
END $$;
