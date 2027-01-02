#!/bin/sh
set -eu
umask 022
backup_directory=${BACKUP_DIR:-/backups}
daily_retention_count=${DAILY_KEEP:-7}
weekly_retention_count=${WEEKLY_KEEP:-4}

for retention_count in "$daily_retention_count" "$weekly_retention_count"; do
  case "$retention_count" in
    ''|*[!0-9]*)
      echo "Retention counts must be nonnegative integers" >&2
      exit 1
      ;;
  esac
done
if [ "$daily_retention_count" -eq 0 ]; then
  echo 'DAILY_KEEP must be positive' >&2
  exit 1
fi

mkdir -p "$backup_directory"
exec 9>"$backup_directory/.lock"
if ! flock -n 9; then
  echo 'Another backup or restore is running; try again later.' >&2
  exit 1
fi

if [ "${1:-}" = --daily ]; then
  backup_day=$(date -u +%Y-%m-%d)
  for snapshot_directory in "$backup_directory/$backup_day"T*; do
    if [ -f "$snapshot_directory/completed.ok" ] && [ -s "$snapshot_directory/database.dump" ]; then
      echo "Today's backup already exists; skipping automatic backup"
      sh "$(dirname "$0")/backup-overview.sh"
      exit 0
    fi
  done
fi

temporary_directory=$(mktemp -d "$backup_directory/.pending-XXXXXX")
trap 'rm -rf "$temporary_directory"' EXIT HUP INT TERM

pg_dump --format=custom --file="$temporary_directory/database.dump"

completed_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
backup_week=$(date -u +%G-%V)
printf '%s\n' "$backup_week" > "$temporary_directory/week"
printf '%s\n' "$completed_at" > "$temporary_directory/completed.ok"
snapshot_name=$(date -u +%Y-%m-%dT%H%M%SZ)-${temporary_directory##*-}
mv "$temporary_directory" "$backup_directory/$snapshot_name"
printf '%s\n' "$completed_at" > "$backup_directory/.latest.tmp"
mv "$backup_directory/.latest.tmp" "$backup_directory/latest.ok"

retained_day_count=0
retained_week_count=0
previous_snapshot_day=
previous_snapshot_week=
find "$backup_directory" -mindepth 1 -maxdepth 1 -type d -name '????-??-??T*' | sort -r |
while IFS= read -r snapshot_directory; do
  [ -f "$snapshot_directory/completed.ok" ] || continue
  snapshot_day=$(basename "$snapshot_directory" | cut -c1-10)
  if [ "$snapshot_day" != "$previous_snapshot_day" ]; then
    retained_day_count=$((retained_day_count + 1))
    previous_snapshot_day=$snapshot_day
  fi
  snapshot_week=$(cat "$snapshot_directory/week")
  keep_weekly=false
  if [ "$snapshot_week" != "$previous_snapshot_week" ]; then
    retained_week_count=$((retained_week_count + 1))
    previous_snapshot_week=$snapshot_week
    [ "$retained_week_count" -gt "$weekly_retention_count" ] || keep_weekly=true
  fi
  if [ "$retained_day_count" -gt "$daily_retention_count" ] && [ "$keep_weekly" = false ]; then
    rm -rf "$snapshot_directory"
  fi
done

sh "$(dirname "$0")/backup-overview.sh"
echo "Backup saved: $backup_directory/$snapshot_name"
