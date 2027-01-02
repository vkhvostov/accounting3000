#!/bin/sh
set -eu

compose() {
  ${COMPOSE:-docker compose} "$@"
}

cd "$(dirname "$0")/.."

if [ "$#" -ne 2 ] || [ "$2" != --confirm ]; then
  echo 'Usage: scripts/restore.sh backups/<snapshot> --confirm (replaces database)' >&2
  exit 1
fi

backup_directory=$(cd "$1" && pwd)
if [ ! -s "$backup_directory/completed.ok" ] || [ ! -s "$backup_directory/database.dump" ]; then
  echo 'Backup is incomplete: completion marker and database dump are required.' >&2
  exit 1
fi

compose run --rm --no-deps -v "$backup_directory:/restore:ro" --entrypoint sh backup -ec '
  pg_restore --exit-on-error --file=/dev/null /restore/database.dump
'

compose stop backup app
compose up -d --wait db
if ! compose run --rm --no-deps -v "$backup_directory:/restore:ro" --entrypoint sh backup /scripts/restore-data.sh; then
  echo 'Restore failed. App and backup remain stopped. Check the error before restarting.' >&2
  exit 1
fi

compose up -d --wait app backup
compose exec -T app node -e 'fetch("http://127.0.0.1:3000/api/health").then(r=>{if(!r.ok)process.exit(1)})'
