CREATE TABLE "catalog_imports" (
	"revision_id" bigint PRIMARY KEY NOT NULL,
	"source_version" integer NOT NULL,
	"digest" text NOT NULL,
	"state_hash" text NOT NULL,
	"work_order" bigint[] NOT NULL,
	"release_order" text[] NOT NULL,
	"result" text NOT NULL,
	"changes" integer NOT NULL,
	"media_status" text NOT NULL,
	CONSTRAINT "import_receipt" CHECK (source_version>0 and digest ~ '^[0-9a-f]{64}$' and state_hash ~ '^[0-9a-f]{64}$' and result='applied' and changes>0 and media_status='source_verified')
);
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "public_key" text;--> statement-breakpoint
ALTER TABLE "catalog_imports" ADD CONSTRAINT "catalog_imports_revision_id_catalog_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."catalog_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_versions" ADD CONSTRAINT "public_webp" CHECK (public_key ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.]webp$');
--> statement-breakpoint
CREATE TRIGGER immutable_import BEFORE UPDATE OR DELETE ON catalog_imports
FOR EACH ROW EXECUTE FUNCTION immutable_record();
