#!/bin/sh
set -eu

exec 9>/backups/.lock
if ! flock -n 9; then
  echo 'Another backup or restore is running; try again later.' >&2
  exit 1
fi
if [ ! -s /restore/completed.ok ] || [ ! -s /restore/database.dump ]; then
  echo 'Backup is incomplete.' >&2
  exit 1
fi

validation_database="restore_validation_$$"
validation_database_created=false
cleanup() {
  if [ "$validation_database_created" = true ]; then
    dropdb --if-exists "$validation_database" || echo "Could not remove validation database" >&2
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

createdb "$validation_database"
validation_database_created=true
pg_restore --exit-on-error --single-transaction --no-owner --dbname="$validation_database" /restore/database.dump

dropdb --if-exists --force "$PGDATABASE"
createdb "$PGDATABASE"
pg_restore --exit-on-error --single-transaction --no-owner --dbname="$PGDATABASE" /restore/database.dump
