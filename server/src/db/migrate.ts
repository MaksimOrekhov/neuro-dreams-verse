import { enforceAccess } from './access'
import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import { escapeIdentifier, type PoolClient } from 'pg'
import { assertReady } from '../bootstrap'
import { migrations } from './plan'

export function runtimeRole(name: string) {
  if (!/^[a-z][a-z0-9_]{0,50}$/.test(name)) throw Error('Invalid local database name')
  return name + '_runtime'
}

async function privileges(client: PoolClient, password: string | null) {
  if (password !== null && (password.length < 16 || password.includes('\0')))
    throw Error('Invalid runtime credential')
  const {
    rows: [{ name }],
  } = await client.query('select current_database() as name')
  const role = runtimeRole(name)
  const user = escapeIdentifier(role)
  const { rows } = await client.query(
    `select rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolcanlogin,
exists(select from pg_shdepend where refclassid='pg_authid'::regclass and refobjid=r.oid and deptype='o') as owns,
exists(select from pg_auth_members where member=r.oid) as member,
shobj_description(r.oid,'pg_authid') as marker from pg_roles r where rolname=$1`,
    [role],
  )
  if (!rows.length) {
    if (password === null) throw Error('Runtime role has not been provisioned')
    // Dedicated local cluster. Restrict PostgreSQL's default PUBLIC TEMP once.
    await client.query('REVOKE TEMPORARY ON DATABASE ' + escapeIdentifier(name) + ' FROM PUBLIC')
    // Bind the credential separately so it never appears in logged SQL text.
    await client.query(
      'SET LOCAL log_parameter_max_length=0; SET LOCAL log_parameter_max_length_on_error=0',
    )
    await client.query("SELECT set_config('ndv.initial_password',$1,true)", [password])
    await client.query(`DO $role$
      BEGIN
        EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L',
          current_database() || '_runtime',current_setting('ndv.initial_password'));
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Runtime provisioning failed';
      END $role$`)
    await client.query('RESET ndv.initial_password')
    await client.query('COMMENT ON ROLE ' + user + " IS 'NDV runtime'")
  } else {
    const r = rows[0]
    if (
      r.rolsuper ||
      r.rolcreatedb ||
      r.rolcreaterole ||
      r.rolreplication ||
      r.rolbypassrls ||
      !r.rolcanlogin ||
      r.member ||
      r.owns ||
      r.marker !== 'NDV runtime'
    )
      throw Error('Unexpected runtime privileges: role attributes, membership or ownership')
  }
  await enforceAccess(client, role, name, password === null)
}

export async function migrate(client: PoolClient, media: string, password: string | null) {
  const db = drizzle(client)
  await client.query('BEGIN')
  try {
    await client.query("SET LOCAL search_path=public,pg_temp; SET LOCAL lock_timeout='45s'")
    await client.query('SELECT pg_advisory_xact_lock(25001)')
    await client.query(`CREATE TABLE IF NOT EXISTS ndv_bootstrap (
singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
version integer NOT NULL,
initialized_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ndv_bootstrap(version) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ndv_migrations (
version integer PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
)`)
    const { rows } = await client.query('select version,hash from ndv_migrations order by version')
    if (rows.some((r, i) => r.version !== i + 1 || r.hash !== migrations[i]?.hash))
      throw Error('Incompatible catalog migration history')
    for (const [i, migration] of migrations.entries()) {
      if (i < rows.length) continue
      for (const statement of migration.sql)
        if (statement.trim()) await db.execute(sql.raw(statement))
      await db.execute(
        sql`insert into ndv_migrations(version,hash) values (${i + 1},${migration.hash})`,
      )
    }
    await privileges(client, password)
    await assertReady(client, media)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
