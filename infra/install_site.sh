#!/usr/bin/env bash
# First installation inside the full application image, on empty storage only.
set -euo pipefail

: "${DB_PASSWORD:?Set a private MariaDB administrator password}"
: "${ADMIN_PASSWORD:?Set a private Frappe Administrator password}"
: "${SITE_NAME:=centrochange.local}"
: "${DB_HOST:=db}"
: "${REDIS_CACHE_HOST:=redis-cache}"
: "${REDIS_QUEUE_HOST:=redis-queue}"
[[ "$SITE_NAME" == centrochange.local ]] || { echo "The image serves centrochange.local." >&2; exit 1; }
cd /home/frappe/frappe-bench
exec 9>sites/.centrochange-install.lock
flock -n 9 || { echo "Another Site installation is active." >&2; exit 1; }
if compgen -G 'sites/*/site_config.json' >/dev/null || [[ -e "sites/$SITE_NAME" ]]; then
    echo "A Site already exists. Use the existing-site release procedure." >&2
    exit 1
fi
schemas=$(MYSQL_PWD="$DB_PASSWORD" mariadb --host="$DB_HOST" --user=root --batch --skip-column-names \
    --execute="SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema','mysql','performance_schema','sys')")
if [[ "$schemas" != 0 ]]; then
    echo "MariaDB contains an application database. First installation requires an empty instance." >&2
    exit 1
fi

bench set-config -g db_host "$DB_HOST"
bench set-config -gp db_port 3306
bench set-config -g redis_cache "redis://$REDIS_CACHE_HOST:6379"
bench set-config -g redis_queue "redis://$REDIS_QUEUE_HOST:6379"
bench set-config -g redis_socketio "redis://$REDIS_QUEUE_HOST:6379"
bench set-config -gp socketio_port 9000
bench new-site "$SITE_NAME" --db-host "$DB_HOST" --mariadb-user-host-login-scope '%' \
    --mariadb-root-password "$DB_PASSWORD" --admin-password "$ADMIN_PASSWORD" \
    --install-app erpnext --install-app builder --set-default
bench --site "$SITE_NAME" set-config -p mute_emails 1
bench --site "$SITE_NAME" set-config -p cc_premium_primary 1
bench --site "$SITE_NAME" install-app healthcare
bench --site "$SITE_NAME" install-app centrochange_core
bench --site "$SITE_NAME" migrate
bench --site "$SITE_NAME" enable-scheduler
bench --site "$SITE_NAME" list-apps
