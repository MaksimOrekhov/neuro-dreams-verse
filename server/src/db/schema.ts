import { sql } from 'drizzle-orm'
import {
  pgTable,
  jsonb,
  uuid,
  pgEnum,
  integer,
  bigint,
  text,
  date,
  smallint,
  timestamp,
  boolean,
  unique,
  primaryKey,
  foreignKey,
  check,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

const id = (name: string) => bigint(name, { mode: 'number' })
const position = () => integer('position').notNull()
const created = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
const color = '^#[0-9A-Fa-f]{6}$'
const slugPattern = '^[a-z0-9]+(-[a-z0-9]+)*$'
const keyPattern = '^[A-Za-z0-9][A-Za-z0-9_-]*$'

export const themes = pgTable('themes', { id: text().primaryKey() }, (t) => [
  check('theme_key', sql`${t.id} ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'`),
])
const metadata = () => ({
  slug: text().unique().notNull(),
  title: text().notNull(),
  theme: text()
    .notNull()
    .references(() => themes.id),
  publishedAt: date('published_at').notNull(),
})

export const works = pgTable(
  'works',
  {
    id: id('id').primaryKey(),
    ...metadata(),
    alt: text().notNull(),
    tint: text().notNull(),
    hair: text().notNull(),
    light: text().notNull(),
    characterId: text('character_id'),
    portraitX: smallint('portrait_x').notNull(),
    portraitY: smallint('portrait_y').notNull(),
    landscapeX: smallint('landscape_x').notNull(),
    landscapeY: smallint('landscape_y').notNull(),
  },
  (t) => [
    unique('work_theme').on(t.id, t.theme),
    check(
      'work_metadata',
      sql`id between 0 and 9007199254740991 and slug ~ '${sql.raw(slugPattern)}' and btrim(title)<>'' and btrim(alt)<>'' and tint ~ '${sql.raw(color)}' and btrim(hair)<>'' and btrim(light)<>'' and character_id ~ '${sql.raw(keyPattern)}'`,
    ),
    check(
      'focus_percent',
      sql`portrait_x between 0 and 100 and portrait_y between 0 and 100 and landscape_x between 0 and 100 and landscape_y between 0 and 100`,
    ),
    index('works_latest').on(t.publishedAt.desc(), t.id.asc()),
    index('works_theme_latest').on(t.theme, t.publishedAt.desc(), t.id.asc()),
    index('works_traits').on(t.hair, t.light),
  ],
)

export const releases = pgTable(
  'releases',
  {
    id: text().primaryKey(),
    ...metadata(),
    number: integer().unique().notNull(),
    description: text().notNull(),
    cover: id('cover').notNull(),
  },
  (t) => [
    unique('release_theme').on(t.id, t.theme),
    check(
      'release_metadata',
      sql`id ~ '${sql.raw(keyPattern)}' and id <> 'All' and slug ~ '${sql.raw(slugPattern)}' and btrim(title)<>'' and btrim(description)<>'' and number > 0`,
    ),
    index('releases_theme').on(t.theme, t.publishedAt.desc(), t.number),
  ],
)
const workId = () =>
  id('work_id')
    .notNull()
    .references(() => works.id, { onDelete: 'cascade' })
const releaseId = () =>
  text('release_id')
    .notNull()
    .references(() => releases.id, { onDelete: 'cascade' })
export const members = pgTable(
  'release_members',
  {
    releaseId: text('release_id').notNull(),
    workId: id('work_id').notNull(),
    theme: text().notNull(),
    position: position(),
  },
  (t) => [
    primaryKey({ columns: [t.releaseId, t.workId] }),
    unique('member_rank').on(t.releaseId, t.position),
    check('member_position', sql`position>=0`),
    foreignKey({
      columns: [t.releaseId, t.theme],
      foreignColumns: [releases.id, releases.theme],
    }).onDelete('cascade'),
    foreignKey({ columns: [t.workId, t.theme], foreignColumns: [works.id, works.theme] }),
    index('members_work').on(t.workId, t.releaseId),
  ],
)
export const tags = pgTable(
  'work_tags',
  { workId: workId(), tag: text().notNull(), position: position() },
  (t) => [
    primaryKey({ columns: [t.workId, t.position] }),
    unique('tag_lookup').on(t.tag, t.workId),
    check('tag_value', sql`position>=0 and btrim(tag)<>''`),
  ],
)
export const palette = pgTable(
  'work_palette',
  { workId: workId(), tone: text().notNull(), position: position() },
  (t) => [
    primaryKey({ columns: [t.workId, t.position] }),
    unique('tone_lookup').on(t.tone, t.workId),
    check('tone_value', sql`position>=0 and btrim(tone)<>''`),
  ],
)
export const swatches = pgTable(
  'release_swatches',
  { releaseId: releaseId(), color: text().notNull(), position: position() },
  (t) => [
    primaryKey({ columns: [t.releaseId, t.position] }),
    unique('distinct_swatch').on(t.releaseId, t.color),
    check('swatch_value', sql`position>=0 and color ~ '${sql.raw(color)}'`),
  ],
)

export const files = pgTable(
  'media_files',
  {
    key: text('object_key').primaryKey(),
    sha256: text().notNull().unique(),
    contentType: text('content_type').notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    bytes: id('bytes').notNull(),
  },
  () => [
    check(
      'file_metadata',
      sql`width>0 and height>0 and bytes between 1 and 9007199254740991 and sha256 ~ '^[0-9a-f]{64}$' and content_type='image/webp' and object_key ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.]webp$'`,
    ),
  ],
)
export const assetRole = pgEnum('asset_role', ['thumb', 'preview', 'download'])
export const variants = pgTable(
  'asset_versions',
  {
    workId: id('work_id')
      .notNull()
      .references(() => works.id),
    role: assetRole().notNull(),
    version: integer().notNull(),
    key: text('object_key')
      .notNull()
      .references(() => files.key),
    publicKey: text('public_key'),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.role, t.version] }),
    check('public_webp', sql`public_key ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*[.]webp$'`),
    check('variant_version', sql`version>0`),
    index('file_usage').on(t.key),
  ],
)
export const featured = pgTable(
  'home_featured',
  {
    position: position().primaryKey(),
    workId: id('work_id').notNull().unique(),
    releaseId: text('release_id').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.releaseId, t.workId],
      foreignColumns: [members.releaseId, members.workId],
    }),
    check('featured_position', sql`position>=0`),
  ],
)
export const collections = pgTable(
  'home_collections',
  { position: position().primaryKey(), releaseId: releaseId().unique() },
  () => [check('home_position', sql`position>=0`)],
)
export const revisions = pgTable(
  'catalog_revisions',
  {
    id: id('id').generatedAlwaysAsIdentity().primaryKey(),
    createdAt: created(),
    latestCount: integer('latest_count').notNull(),
    active: boolean().notNull().default(false),
  },
  (t) => [
    uniqueIndex('active_revision')
      .on(t.active)
      .where(sql`active`),
    check('latest_positive', sql`latest_count>0`),
  ],
)
export const identities = pgTable(
  'catalog_identities',
  {
    kind: text().notNull(),
    publicId: text('public_id').notNull(),
    slug: text().notNull(),
    releaseNumber: integer('release_number').unique(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.publicId] }),
    unique('reserved_slug').on(t.kind, t.slug),
    check(
      'reserved_number',
      sql`(kind='works' and release_number is null) or (kind='releases' and release_number is not null and release_number>0)`,
    ),
    check('identity_kind', sql`kind in ('works','releases')`),
  ],
)
export const allocator = pgTable(
  'work_allocator',
  { singleton: boolean().primaryKey().default(true), nextId: id('next_id').notNull() },
  () => [check('allocator_singleton', sql`singleton and next_id>=0`)],
)
export const imports = pgTable(
  'catalog_imports',
  {
    revisionId: id('revision_id')
      .primaryKey()
      .references(() => revisions.id),
    sourceVersion: integer('source_version').notNull(),
    digest: text().notNull(),
    stateHash: text('state_hash').notNull(),
    workOrder: id('work_order').array().notNull(),
    releaseOrder: text('release_order').array().notNull(),
    result: text().notNull(),
    changes: integer().notNull(),
    mediaStatus: text('media_status').notNull(),
  },
  () => [
    check(
      'import_receipt',
      sql`source_version>0 and digest ~ '^[0-9a-f]{64}$' and state_hash ~ '^[0-9a-f]{64}$' and result='applied' and changes>0 and media_status='source_verified'`,
    ),
  ],
)

// Replaced in one transaction. Importing the next catalog does not move this set.
export const publishedMedia = pgTable(
  'published_media',
  {
    workId: id('work_id').notNull(),
    role: assetRole().notNull(),
    version: integer().notNull(),
    revision: id('revision_id')
      .notNull()
      .references(() => imports.revisionId),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.role] }),
    foreignKey({
      columns: [t.workId, t.role, t.version],
      foreignColumns: [variants.workId, variants.role, variants.version],
    }),
  ],
)

// Empty after upgrade. Only a successful verification can claim this publication.
export const mediaBinding = pgTable(
  'media_binding',
  {
    singleton: boolean().primaryKey().default(true),
    storageId: uuid('storage_id').notNull(),
    revision: id('revision_id')
      .notNull()
      .references(() => imports.revisionId),
  },
  () => [check('media_singleton', sql`singleton`)],
)

// One read model for the current publication. No mutable history reconstruction.
export const catalogPublication = pgTable(
  'catalog_publication',
  {
    singleton: boolean().primaryKey().default(true),
    generation: uuid().defaultRandom().notNull(),
    revision: id('revision_id')
      .notNull()
      .references(() => imports.revisionId),
    storageId: uuid('storage_id').notNull(),
    manifest: jsonb().notNull(),
  },
  () => [check('catalog_publication_singleton', sql`singleton`)],
)

// Viewer identities do not confer publishing or database privileges.
export const users = pgTable(
  'users',
  {
    id: uuid().defaultRandom().primaryKey(),
    generation: integer().default(0).notNull(),
    createdAt: created(),
  },
  () => [check('user_generation', sql`generation >= 0`)],
)

export const loginIdentities = pgTable(
  'login_identities',
  {
    provider: text().notNull(),
    subject: text().notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    passwordHash: text('password_hash').notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.subject] }),
    unique('one_provider_per_user').on(t.userId, t.provider),
    check(
      'local_credentials',
      sql`provider='local' AND subject ~ '^[a-z0-9_]{3,32}$' AND password_hash LIKE '$argon2id$%' AND length(password_hash) <= 256`,
    ),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    digest: text().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: created(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('session_digest', sql`digest ~ '^[a-f0-9]{64}$'`),
    check(
      'session_lifetime',
      sql`expires_at > created_at AND expires_at <= created_at + interval '12 hours'`,
    ),
    index('sessions_by_user').on(t.userId, t.createdAt),
    index('sessions_by_expiry').on(t.expiresAt),
  ],
)
