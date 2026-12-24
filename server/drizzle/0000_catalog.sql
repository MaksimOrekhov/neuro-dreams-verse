CREATE TYPE "public"."asset_role" AS ENUM('thumb', 'preview', 'download');--> statement-breakpoint
CREATE TABLE "work_allocator" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"next_id" bigint NOT NULL,
	CONSTRAINT "allocator_singleton" CHECK (singleton and next_id>=0)
);
--> statement-breakpoint
CREATE TABLE "home_collections" (
	"position" integer PRIMARY KEY NOT NULL,
	"release_id" text NOT NULL,
	CONSTRAINT "home_collections_release_id_unique" UNIQUE("release_id"),
	CONSTRAINT "home_position" CHECK (position>=0)
);
--> statement-breakpoint
CREATE TABLE "home_featured" (
	"position" integer PRIMARY KEY NOT NULL,
	"work_id" bigint NOT NULL,
	"release_id" text NOT NULL,
	CONSTRAINT "home_featured_work_id_unique" UNIQUE("work_id"),
	CONSTRAINT "featured_position" CHECK (position>=0)
);
--> statement-breakpoint
CREATE TABLE "media_files" (
	"object_key" text PRIMARY KEY NOT NULL,
	"sha256" text NOT NULL,
	"content_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" bigint NOT NULL,
	CONSTRAINT "media_files_sha256_unique" UNIQUE("sha256"),
	CONSTRAINT "file_metadata" CHECK (width>0 and height>0 and bytes between 1 and 9007199254740991 and sha256 ~ '^[0-9a-f]{64}$' and content_type='image/webp' and object_key ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.]webp$')
);
--> statement-breakpoint
CREATE TABLE "catalog_identities" (
	"kind" text NOT NULL,
	"public_id" text NOT NULL,
	"slug" text NOT NULL,
	CONSTRAINT "catalog_identities_kind_public_id_pk" PRIMARY KEY("kind","public_id"),
	CONSTRAINT "reserved_slug" UNIQUE("kind","slug"),
	CONSTRAINT "identity_kind" CHECK (kind in ('works','releases'))
);
--> statement-breakpoint
CREATE TABLE "release_members" (
	"release_id" text NOT NULL,
	"work_id" bigint NOT NULL,
	"theme" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "release_members_release_id_work_id_pk" PRIMARY KEY("release_id","work_id"),
	CONSTRAINT "member_rank" UNIQUE("release_id","position"),
	CONSTRAINT "member_position" CHECK (position>=0)
);
--> statement-breakpoint
CREATE TABLE "work_palette" (
	"work_id" bigint NOT NULL,
	"tone" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "work_palette_work_id_position_pk" PRIMARY KEY("work_id","position"),
	CONSTRAINT "tone_lookup" UNIQUE("tone","work_id"),
	CONSTRAINT "tone_value" CHECK (position>=0 and btrim(tone)<>'')
);
--> statement-breakpoint
CREATE TABLE "releases" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"theme" text NOT NULL,
	"published_at" date NOT NULL,
	"number" integer NOT NULL,
	"description" text NOT NULL,
	"cover" bigint NOT NULL,
	CONSTRAINT "releases_slug_unique" UNIQUE("slug"),
	CONSTRAINT "releases_number_unique" UNIQUE("number"),
	CONSTRAINT "release_theme" UNIQUE("id","theme"),
	CONSTRAINT "release_metadata" CHECK (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$' and id <> 'All' and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and btrim(title)<>'' and btrim(description)<>'' and number > 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_revisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "catalog_revisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latest_count" integer NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "latest_positive" CHECK (latest_count>0)
);
--> statement-breakpoint
CREATE TABLE "release_swatches" (
	"release_id" text NOT NULL,
	"color" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "release_swatches_release_id_position_pk" PRIMARY KEY("release_id","position"),
	CONSTRAINT "distinct_swatch" UNIQUE("release_id","color"),
	CONSTRAINT "swatch_value" CHECK (position>=0 and color ~ '^#[0-9A-Fa-f]{6}$')
);
--> statement-breakpoint
CREATE TABLE "work_tags" (
	"work_id" bigint NOT NULL,
	"tag" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "work_tags_work_id_position_pk" PRIMARY KEY("work_id","position"),
	CONSTRAINT "tag_lookup" UNIQUE("tag","work_id"),
	CONSTRAINT "tag_value" CHECK (position>=0 and btrim(tag)<>'')
);
--> statement-breakpoint
CREATE TABLE "themes" (
	"id" text PRIMARY KEY NOT NULL,
	CONSTRAINT "theme_key" CHECK ("themes"."id" ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$')
);
--> statement-breakpoint
CREATE TABLE "asset_versions" (
	"work_id" bigint NOT NULL,
	"role" "asset_role" NOT NULL,
	"version" integer NOT NULL,
	"object_key" text NOT NULL,
	CONSTRAINT "asset_versions_work_id_role_version_pk" PRIMARY KEY("work_id","role","version"),
	CONSTRAINT "variant_version" CHECK (version>0)
);
--> statement-breakpoint
CREATE TABLE "works" (
	"id" bigint PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"theme" text NOT NULL,
	"published_at" date NOT NULL,
	"alt" text NOT NULL,
	"tint" text NOT NULL,
	"hair" text NOT NULL,
	"light" text NOT NULL,
	"character_id" text,
	"portrait_x" smallint NOT NULL,
	"portrait_y" smallint NOT NULL,
	"landscape_x" smallint NOT NULL,
	"landscape_y" smallint NOT NULL,
	CONSTRAINT "works_slug_unique" UNIQUE("slug"),
	CONSTRAINT "work_theme" UNIQUE("id","theme"),
	CONSTRAINT "work_metadata" CHECK (id between 0 and 9007199254740991 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and btrim(title)<>'' and btrim(alt)<>'' and tint ~ '^#[0-9A-Fa-f]{6}$' and btrim(hair)<>'' and btrim(light)<>'' and character_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'),
	CONSTRAINT "focus_percent" CHECK (portrait_x between 0 and 100 and portrait_y between 0 and 100 and landscape_x between 0 and 100 and landscape_y between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "home_collections" ADD CONSTRAINT "home_collections_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_featured" ADD CONSTRAINT "home_featured_release_id_work_id_release_members_release_id_work_id_fk" FOREIGN KEY ("release_id","work_id") REFERENCES "public"."release_members"("release_id","work_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_members" ADD CONSTRAINT "release_members_release_id_theme_releases_id_theme_fk" FOREIGN KEY ("release_id","theme") REFERENCES "public"."releases"("id","theme") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_members" ADD CONSTRAINT "release_members_work_id_theme_works_id_theme_fk" FOREIGN KEY ("work_id","theme") REFERENCES "public"."works"("id","theme") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_palette" ADD CONSTRAINT "work_palette_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_theme_themes_id_fk" FOREIGN KEY ("theme") REFERENCES "public"."themes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_swatches" ADD CONSTRAINT "release_swatches_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_tags" ADD CONSTRAINT "work_tags_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_versions" ADD CONSTRAINT "asset_versions_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_versions" ADD CONSTRAINT "asset_versions_object_key_media_files_object_key_fk" FOREIGN KEY ("object_key") REFERENCES "public"."media_files"("object_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "works" ADD CONSTRAINT "works_theme_themes_id_fk" FOREIGN KEY ("theme") REFERENCES "public"."themes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "members_work" ON "release_members" USING btree ("work_id","release_id");--> statement-breakpoint
CREATE INDEX "releases_theme" ON "releases" USING btree ("theme","published_at" DESC NULLS LAST,"number");--> statement-breakpoint
CREATE UNIQUE INDEX "active_revision" ON "catalog_revisions" USING btree ("active") WHERE active;--> statement-breakpoint
CREATE INDEX "file_usage" ON "asset_versions" USING btree ("object_key");--> statement-breakpoint
CREATE INDEX "works_latest" ON "works" USING btree ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "works_theme_latest" ON "works" USING btree ("theme","published_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "works_traits" ON "works" USING btree ("hair","light");