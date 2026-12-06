#!/bin/sh
# Nightly TJR database backup: compressed pg_dump into /opt/tjr/backups, keeps the last 14 days.
# Installed on the VPS as /etc/cron.d/tjr-backup (02:30 IST). Restore:
#   gunzip -c /opt/tjr/backups/tjr-YYYY-MM-DD_HHMM.sql.gz | docker compose -f /opt/tjr/docker-compose.yml exec -T db psql -U tjr -d tjr
set -eu
# dumps hold customer bank details: files root-only; the folder stays listable so the app can see backup times
umask 077
DIR=/opt/tjr/backups
mkdir -p "$DIR"
chmod 755 "$DIR"
FILE="$DIR/tjr-$(date +%Y-%m-%d_%H%M).sql.gz"
cd /opt/tjr
docker compose exec -T db pg_dump -U tjr -d tjr --clean --if-exists | gzip -9 > "$FILE.tmp"
# a dump with no table data means something went wrong; keep the old backups
if [ "$(gunzip -c "$FILE.tmp" | grep -c 'CREATE TABLE')" -lt 5 ]; then
  rm -f "$FILE.tmp"; echo "backup looks empty, aborted" >&2; exit 1
fi
mv "$FILE.tmp" "$FILE"
find "$DIR" -name 'tjr-*.sql.gz' -mtime +14 -delete
