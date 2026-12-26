#!/bin/bash
set -euo pipefail
umask 077
cd /run/secrets
for file in owner migrator runtime; do
  if ! [[ -f $file && -r $file ]] || ! grep -qxE '[a-f0-9]{64}' "$file" ||
     [[ $(wc -c < "$file") != 65 || $(wc -l < "$file") != 1 ]]; then
    echo "Missing or invalid database credential file: $file" >&2
    exit 1
  fi
done
if cmp -s owner runtime || cmp -s owner migrator || cmp -s migrator runtime; then
  echo 'Database credentials must be distinct' >&2
  exit 1
fi

# Peer authentication on the private Unix socket only. Never interpolate passwords
# into command lines, environment variables, client SQL or server error context.
passwords() {
  psql -X -v ON_ERROR_STOP=1 -d ndv <<'SQL'
DO $credentials$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('postgres','owner'), ('ndv_migrator','migrator'), ('ndv_runtime','runtime')
  ) AS roles(account, file_name) LOOP
    EXECUTE format('ALTER ROLE %I PASSWORD %L', item.account,
      trim(trailing E'\n' from pg_read_file('/run/secrets/' || item.file_name)));
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Password provisioning failed';
END $credentials$;
SQL
}

case "$1" in
  check) exit 0 ;;
  ready)
    # No tty in a Docker healthcheck. psql reads the prompt from stdin.
    for pair in postgres:owner ndv_migrator:migrator ndv_runtime:runtime; do
      psql -X -W -h 127.0.0.1 -U "${pair%:*}" -d ndv -c 'SELECT 1' < "${pair#*:}" >/dev/null 2>&1
    done
    exit 0 ;;
  rotate) passwords; exit 0 ;;
  start) ;;
  *) exit 2 ;;
esac

if [[ ! -e $PGDATA/PG_VERSION ]]; then
  # initdb itself refuses non-empty directories. No repair, drop or adoption.
  initdb -D "$PGDATA" -E UTF8 --locale=C --auth-local=peer --auth-host=scram-sha-256 --pwfile=/run/secrets/owner
  cat >> "$PGDATA/pg_hba.conf" <<'HBA'
host ndv ndv_migrator,ndv_runtime all scram-sha-256
HBA
  pg_ctl -D "$PGDATA" -o "-c listen_addresses=''" -w start
  psql -X -v ON_ERROR_STOP=1 -d postgres <<'SQL'
CREATE DATABASE ndv;
REVOKE ALL ON DATABASE ndv FROM PUBLIC;
CREATE ROLE ndv_migrator LOGIN;
CREATE ROLE ndv_runtime LOGIN;
COMMENT ON ROLE ndv_runtime IS 'NDV runtime';
GRANT CONNECT ON DATABASE ndv TO ndv_migrator, ndv_runtime;
\connect ndv
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO ndv_migrator;
SQL
  passwords
  pg_ctl -D "$PGDATA" -m fast -w stop
  touch "$PGDATA/ndv-provisioned"
fi
[[ -f $PGDATA/ndv-provisioned ]] || { echo 'Incomplete or foreign PGDATA' >&2; exit 1; }
cd /
exec postgres -c listen_addresses='*' -c max_connections=32 -c shared_buffers=192MB \
  -c work_mem=4MB -c maintenance_work_mem=48MB -c max_wal_size=1GB \
  -c log_parameter_max_length=0 -c log_parameter_max_length_on_error=0
