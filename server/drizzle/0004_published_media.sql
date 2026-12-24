CREATE TABLE "published_media" (
	"work_id" bigint NOT NULL,
	"role" "asset_role" NOT NULL,
	"version" integer NOT NULL,
	"revision_id" bigint NOT NULL,
	CONSTRAINT "published_media_work_id_role_pk" PRIMARY KEY("work_id","role")
);
--> statement-breakpoint
ALTER TABLE "published_media" ADD CONSTRAINT "published_media_revision_id_catalog_imports_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."catalog_imports"("revision_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "published_media" ADD CONSTRAINT "published_media_work_id_role_version_asset_versions_work_id_role_version_fk" FOREIGN KEY ("work_id","role","version") REFERENCES "public"."asset_versions"("work_id","role","version") ON DELETE no action ON UPDATE no action;