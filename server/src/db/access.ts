import { escapeIdentifier, type PoolClient } from 'pg'

// Each future module must opt in its runtime relations explicitly.
const readPolicy = {
  infrastructure: ['ndv_bootstrap', 'ndv_migrations'],
  media: ['published_media', 'media_binding'],
  catalog: [
    'works',
    'themes',
    'releases',
    'release_members',
    'work_tags',
    'work_palette',
    'release_swatches',
    'home_collections',
    'home_featured',
    'asset_versions',
    'media_files',
    'catalog_revisions',
    'catalog_publication',
  ],
}

export async function enforceAccess(client: PoolClient, role: string, database: string) {
  const user = escapeIdentifier(role)
  const db = escapeIdentifier(database)
  const tables = Object.values(readPolicy).flat()
  const targets = tables.map((t) => 'public.' + escapeIdentifier(t)).join(',')
  // RESTRICT (the default) prevents cascading into grants made to third parties.
  await client.query(`REVOKE ALL ON DATABASE ${db} FROM ${user};
 REVOKE ALL ON SCHEMA public FROM ${user};
 REVOKE ALL ON TABLE ${targets} FROM ${user};
 GRANT CONNECT ON DATABASE ${db} TO ${user};
 GRANT USAGE ON SCHEMA public TO ${user};
 GRANT SELECT ON TABLE ${targets} TO ${user}`)

  // Inspect effective privileges, including PUBLIC and column ACLs. Ignore only
  // PostgreSQL's own namespaces, whose standard functions are required for SELECT.
  const { rows } = await client.query(
    `WITH namespaces AS (
   SELECT oid,nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
 ), relations AS (
   SELECT c.oid,c.relkind,n.nspname='public' AND c.relname::text=ANY($2::text[]) AS readable
   FROM pg_class c JOIN namespaces n ON n.oid=c.relnamespace
 ), violations AS (
 SELECT 'database' AS scope WHERE has_database_privilege($1,current_database(),'CREATE,TEMP,CONNECT WITH GRANT OPTION')
 UNION ALL SELECT 'schema' FROM pg_namespace WHERE has_schema_privilege($1,oid,'CREATE,USAGE WITH GRANT OPTION')
   OR (nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public') AND has_schema_privilege($1,oid,'USAGE'))
 UNION ALL SELECT 'table or column' FROM relations WHERE relkind IN ('r','p','v','m','f') AND (
   has_table_privilege($1,oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN,SELECT WITH GRANT OPTION')
   OR has_any_column_privilege($1,oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
   OR has_table_privilege($1,oid,'SELECT') <> readable
   OR (NOT readable AND has_any_column_privilege($1,oid,'SELECT')))
 UNION ALL SELECT 'sequence' FROM relations WHERE CASE WHEN relkind='S' THEN has_sequence_privilege($1,oid,'SELECT,UPDATE,USAGE') ELSE false END
 UNION ALL SELECT 'routine' FROM pg_proc p JOIN namespaces n ON p.pronamespace=n.oid
   WHERE has_function_privilege($1,p.oid,'EXECUTE')
 ) SELECT scope FROM violations LIMIT 1`,
    [role, tables],
  )
  if (rows.length) throw Error('Unexpected runtime privileges: ' + rows[0].scope)
}
