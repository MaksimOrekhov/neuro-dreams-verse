CREATE TABLE "release_bookmarks" (
	"owner" uuid NOT NULL,
	"release_id" text NOT NULL,
	"kind" text GENERATED ALWAYS AS ('releases'::text) STORED,
	"rank" numeric(23, 0) NOT NULL,
	CONSTRAINT "release_bookmarks_owner_release_id_pk" PRIMARY KEY("owner","release_id"),
	CONSTRAINT "bookmark_rank" UNIQUE("owner","rank")
);
--> statement-breakpoint
CREATE TABLE "folder_members" (
	"owner" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	"work_id" bigint NOT NULL,
	"rank" numeric(23, 0) NOT NULL,
	CONSTRAINT "folder_members_owner_folder_id_work_id_pk" PRIMARY KEY("owner","folder_id","work_id"),
	CONSTRAINT "folder_member_rank" UNIQUE("owner","folder_id","rank")
);
--> statement-breakpoint
CREATE TABLE "library_folders" (
	"owner" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rank" numeric(23, 0) NOT NULL,
	CONSTRAINT "library_folders_owner_folder_id_pk" PRIMARY KEY("owner","folder_id"),
	CONSTRAINT "folder_rank" UNIQUE("owner","rank"),
	CONSTRAINT "folder_trim" CHECK (name<>'' and name=btrim(name,U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') and lower(name collate "und-x-icu") not in ('saved','recent','downloads','all saved')),
	CONSTRAINT "folder_utf16" CHECK (char_length(name)+char_length(regexp_replace(name collate "C",U&'[\0001-\FFFF]','','g'))<=32)
);
--> statement-breakpoint
CREATE TABLE "libraries" (
	"owner" uuid PRIMARY KEY NOT NULL,
	"revision" bigint NOT NULL,
	CONSTRAINT "library_revision" CHECK (revision >= 0)
);
--> statement-breakpoint
CREATE TABLE "library_versions" (
	"owner" uuid NOT NULL,
	"entity" text NOT NULL,
	"revision" bigint NOT NULL,
	CONSTRAINT "library_versions_owner_entity_pk" PRIMARY KEY("owner","entity"),
	CONSTRAINT "positive_change" CHECK (revision>0 and entity<>'')
);
--> statement-breakpoint
CREATE TABLE "library_receipts" (
	"owner" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"revision" bigint NOT NULL,
	"result" jsonb NOT NULL,
	"inverse" jsonb NOT NULL,
	"undo_of" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_receipts_owner_operation_id_pk" PRIMARY KEY("owner","operation_id"),
	CONSTRAINT "one_undo" UNIQUE("owner","undo_of"),
	CONSTRAINT "valid_receipt" CHECK (revision>=0 and fingerprint ~ '^[0-9a-f]{64}$' and jsonb_typeof(inverse)='array' and jsonb_typeof(result)='object')
);
--> statement-breakpoint
CREATE TABLE "saved_works" (
	"owner" uuid NOT NULL,
	"work_id" bigint NOT NULL,
	"kind" text GENERATED ALWAYS AS ('works'::text) STORED,
	"public_id" text GENERATED ALWAYS AS (work_id::text) STORED,
	"rank" numeric(23, 0) NOT NULL,
	CONSTRAINT "saved_works_owner_work_id_pk" PRIMARY KEY("owner","work_id"),
	CONSTRAINT "saved_rank" UNIQUE("owner","rank")
);
--> statement-breakpoint
ALTER TABLE "release_bookmarks" ADD CONSTRAINT "release_bookmarks_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_bookmarks" ADD CONSTRAINT "bookmark_identity" FOREIGN KEY ("kind","release_id") REFERENCES "public"."catalog_identities"("kind","public_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_owner_folder_id_library_folders_owner_folder_id_fk" FOREIGN KEY ("owner","folder_id") REFERENCES "public"."library_folders"("owner","folder_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_owner_work_id_saved_works_owner_work_id_fk" FOREIGN KEY ("owner","work_id") REFERENCES "public"."saved_works"("owner","work_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_folders" ADD CONSTRAINT "library_folders_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_versions" ADD CONSTRAINT "library_versions_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_receipts" ADD CONSTRAINT "library_receipts_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_receipts" ADD CONSTRAINT "original_receipt" FOREIGN KEY ("owner","undo_of") REFERENCES "public"."library_receipts"("owner","operation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_works" ADD CONSTRAINT "saved_works_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_works" ADD CONSTRAINT "saved_identity" FOREIGN KEY ("kind","public_id") REFERENCES "public"."catalog_identities"("kind","public_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookmarked_release" ON "release_bookmarks" USING btree ("release_id");--> statement-breakpoint
CREATE INDEX "member_saved" ON "folder_members" USING btree ("owner","work_id");--> statement-breakpoint
CREATE UNIQUE INDEX "folder_label" ON "library_folders" USING btree ("owner",lower("name" collate "und-x-icu"));--> statement-breakpoint
CREATE INDEX "saved_work" ON "saved_works" USING btree ("work_id");