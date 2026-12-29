import { escapeIdentifier, type PoolClient } from 'pg'

// Each future module must opt in its runtime relations explicitly.
const readPolicy = {
  infrastructure: ['ndv_bootstrap', 'ndv_migrations'],
  media: ['published_media', 'media_binding', 'desktop_media', 'desktop_publication'],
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

// Exact column grants leave generated keys and receipt history immutable.
const libraryPolicy = {
  libraries: { columns: ['owner', 'revision'], update: ['revision'] },
  saved_works: { columns: ['owner', 'work_id', 'rank'], remove: true },
  release_bookmarks: { columns: ['owner', 'release_id', 'rank'], remove: true },
  library_folders: {
    columns: ['owner', 'folder_id', 'name', 'rank'],
    update: ['name'],
    remove: true,
  },
  folder_members: { columns: ['owner', 'folder_id', 'work_id', 'rank'], remove: true },
  library_versions: { columns: ['owner', 'entity', 'revision'], update: ['revision'] },
  library_receipts: {
    columns: ['owner', 'operation_id', 'revision', 'result', 'inverse', 'fingerprint', 'undo_of'],
  },
}

export async function enforceAccess(
  client: PoolClient,
  role: string,
  database: string,
  publicOnly = false,
) {
  const user = escapeIdentifier(role)
  const db = escapeIdentifier(database)
  const tables = publicOnly
    ? [
        ...readPolicy.infrastructure,
        ...readPolicy.media,
        'works',
        'releases',
        'asset_versions',
        'media_files',
        'catalog_revisions',
        'catalog_publication',
      ]
    : Object.values(readPolicy).flat()
  const targets = tables.map((t) => 'public.' + escapeIdentifier(t)).join(',')
  if (publicOnly) {
    // CONNECT is provisioned by the database owner. The migrator owns only public.
    await client.query(`REVOKE ALL ON SCHEMA public FROM ${user};
      REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${user};
      GRANT USAGE ON SCHEMA public TO ${user};
      GRANT SELECT ON TABLE ${targets} TO ${user}`)
  } else {
    for (const [name, policy] of Object.entries(libraryPolicy)) {
      const target = 'public.' + escapeIdentifier(name)
      const columns = policy.columns.map(escapeIdentifier).join(',')
      const permissions = ['SELECT(' + columns + ')', 'INSERT(' + columns + ')']
      if ('update' in policy)
        permissions.push('UPDATE(' + policy.update.map(escapeIdentifier).join(',') + ')')
      if ('remove' in policy) permissions.push('DELETE')
      await client.query(
        'REVOKE ALL ON TABLE ' +
          target +
          ' FROM ' +
          user +
          '; GRANT ' +
          permissions.join(',') +
          ' ON TABLE ' +
          target +
          ' TO ' +
          user,
      )
    }
    // RESTRICT (the default) prevents cascading into grants made to third parties.
    await client.query(`REVOKE ALL ON DATABASE ${db} FROM ${user};
 REVOKE ALL ON SCHEMA public FROM ${user};
 REVOKE ALL ON TABLE ${targets},public.users,public.login_identities,public.sessions FROM ${user};
 GRANT SELECT(id,generation),INSERT(id),UPDATE(generation) ON public.users TO ${user};
 GRANT SELECT(provider,subject,user_id,password_hash), INSERT(provider,subject,user_id,password_hash) ON public.login_identities TO ${user};
 GRANT SELECT(digest,user_id,expires_at),INSERT(digest,user_id,expires_at),DELETE ON public.sessions TO ${user};
 GRANT CONNECT ON DATABASE ${db} TO ${user};
 GRANT USAGE ON SCHEMA public TO ${user};
 GRANT SELECT ON TABLE ${targets} TO ${user}`)
  }

  // Inspect effective privileges, including PUBLIC and column ACLs. Ignore only
  // PostgreSQL's own namespaces, whose standard functions are required for SELECT.
  const { rows } = await client.query(
    `WITH namespaces AS (
   SELECT oid,nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
 ), relations AS (
   SELECT c.oid,c.relkind,n.nspname='public' AND c.relname::text=ANY($2::text[]) AS readable,
   CASE WHEN n.nspname='public' THEN $3::jsonb->c.relname::text END AS policy,
   CASE WHEN NOT $4::boolean AND n.nspname='public' AND c.relname IN ('users','login_identities','sessions') THEN c.relname END AS private_table
   FROM pg_class c JOIN namespaces n ON n.oid=c.relnamespace
 ), violations AS (
 SELECT 'database' AS scope WHERE has_database_privilege($1,current_database(),'CREATE,TEMP,CONNECT WITH GRANT OPTION')
 UNION ALL SELECT 'schema' FROM pg_namespace WHERE has_schema_privilege($1,oid,'CREATE,USAGE WITH GRANT OPTION')
   OR (nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public') AND has_schema_privilege($1,oid,'USAGE'))
 UNION ALL SELECT 'table or column' FROM relations WHERE private_table IS NULL AND policy IS NULL AND relkind IN ('r','p','v','m','f') AND (
   has_table_privilege($1,oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN,SELECT WITH GRANT OPTION')
   OR has_any_column_privilege($1,oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
   OR has_table_privilege($1,oid,'SELECT') <> readable
   OR (NOT readable AND has_any_column_privilege($1,oid,'SELECT')))
 UNION ALL SELECT 'library' FROM relations r WHERE policy IS NOT NULL AND (
   has_table_privilege($1,r.oid,'SELECT,INSERT,UPDATE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN,DELETE WITH GRANT OPTION')
   OR has_table_privilege($1,r.oid,'DELETE') <> (policy ? 'remove')
   OR has_any_column_privilege($1,r.oid,'REFERENCES,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION')
   OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND (
     has_column_privilege($1,r.oid,a.attnum,'SELECT') <> (policy->'columns' ? a.attname::text)
     OR has_column_privilege($1,r.oid,a.attnum,'INSERT') <> (policy->'columns' ? a.attname::text)
     OR has_column_privilege($1,r.oid,a.attnum,'UPDATE') <> coalesce(policy->'update' ? a.attname::text,false)))
   OR EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) g WHERE c.oid=r.oid AND g.grantee=0)
   OR EXISTS (SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) g WHERE a.attrelid=r.oid AND g.grantee=0))
 UNION ALL SELECT 'identity' FROM relations r WHERE private_table IS NOT NULL AND (
   has_table_privilege($1,r.oid,'SELECT,INSERT,UPDATE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN,DELETE WITH GRANT OPTION')
   OR has_table_privilege($1,r.oid,'DELETE') <> (private_table='sessions')
   OR has_any_column_privilege($1,r.oid,'REFERENCES,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION')
   OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND (
      has_column_privilege($1,r.oid,a.attnum,'SELECT') <> (a.attname <> 'created_at')
      OR has_column_privilege($1,r.oid,a.attnum,'INSERT') <> (a.attname NOT IN ('created_at','generation'))
      OR has_column_privilege($1,r.oid,a.attnum,'UPDATE') <> (private_table='users' AND a.attname='generation')))
   OR EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) g
              WHERE c.oid=r.oid AND g.grantee=0)
   OR EXISTS (SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) g
              WHERE a.attrelid=r.oid AND g.grantee=0))
 UNION ALL SELECT 'sequence' FROM relations WHERE CASE WHEN relkind='S' THEN has_sequence_privilege($1,oid,'SELECT,UPDATE,USAGE') ELSE false END
 UNION ALL SELECT 'routine' FROM pg_proc p JOIN namespaces n ON p.pronamespace=n.oid
   WHERE has_function_privilege($1,p.oid,'EXECUTE')
 ) SELECT scope FROM violations LIMIT 1`,
    [role, tables, JSON.stringify(publicOnly ? {} : libraryPolicy), publicOnly],
  )
  if (rows.length) throw Error('Unexpected runtime privileges: ' + rows[0].scope)
}
