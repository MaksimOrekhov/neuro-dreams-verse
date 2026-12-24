CREATE TABLE "media_binding" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"storage_id" uuid NOT NULL,
	"revision_id" bigint NOT NULL,
	CONSTRAINT "media_singleton" CHECK (singleton)
);
--> statement-breakpoint
ALTER TABLE "media_binding" ADD CONSTRAINT "media_binding_revision_id_catalog_imports_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."catalog_imports"("revision_id") ON DELETE no action ON UPDATE no action;