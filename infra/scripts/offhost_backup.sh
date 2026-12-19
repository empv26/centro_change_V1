#!/usr/bin/env bash
# Encrypted daily backup wrapper for Centro Change (DB + public/private files + site_config).
# Configuration MUST live outside Git (e.g. /etc/centrochange/backup.env, chmod 600).
# Required env vars:
#   CC_BACKUP_CONTAINER   (e.g. centrochange-v1-backend-1)
#   CC_BACKUP_SITE        (e.g. centrochange.local)
#   CC_BACKUP_DIR         (local encrypted staging dir outside repo, chmod 700)
#   CC_BACKUP_KEY_FILE    (passphrase file outside repo, chmod 600)
# Optional env vars:
#   CC_BACKUP_RETENTION_DAYS (default: 14)
#   CC_OFFHOST_SYNC_CMD      (e.g. "rclone copy --transfers 2 \"$ARCHIVE_GPG\" remote:centrochange-backups/")
set -euo pipefail
umask 077

if [[ -n "${CC_BACKUP_ENV:-}" && -f "${CC_BACKUP_ENV}" ]]; then
  # shellcheck disable=SC1090
  source "${CC_BACKUP_ENV}"
fi

: "${CC_BACKUP_CONTAINER:?Set CC_BACKUP_CONTAINER}"
: "${CC_BACKUP_SITE:?Set CC_BACKUP_SITE}"
: "${CC_BACKUP_DIR:?Set CC_BACKUP_DIR}"
: "${CC_BACKUP_KEY_FILE:?Set CC_BACKUP_KEY_FILE}"
RETENTION_DAYS="${CC_BACKUP_RETENTION_DAYS:-14}"

if [[ "${CC_BACKUP_DIR}" == /opt/centro_change_V1* ]]; then
  echo "Refusing backup destination inside repository checkout." >&2
  exit 1
fi
[[ -r "${CC_BACKUP_KEY_FILE}" ]] || { echo "Backup key file unreadable." >&2; exit 1; }

mkdir -p "${CC_BACKUP_DIR}"
chmod 700 "${CC_BACKUP_DIR}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORKDIR="$(mktemp -d "${CC_BACKUP_DIR}/.work-${STAMP}.XXXXXX")"
ARCHIVE_TAR="${WORKDIR}/centrochange-${STAMP}.tar.gz"
ARCHIVE_GPG="${CC_BACKUP_DIR}/centrochange-${STAMP}.tar.gz.gpg"

cleanup() {
  rm -rf "${WORKDIR}"
}
trap cleanup EXIT

# 1. Trigger native Frappe backup inside backend container
docker exec "${CC_BACKUP_CONTAINER}" bench --site "${CC_BACKUP_SITE}" backup --with-files --compress >/dev/null

# 2. Copy the latest four backup artifacts out of the container
LATEST_PREFIX="$(docker exec "${CC_BACKUP_CONTAINER}" sh -c "ls -1t /home/frappe/frappe-bench/sites/${CC_BACKUP_SITE}/private/backups/*-database.sql.gz | head -n 1 | sed 's/-database\.sql\.gz$//'")"
[[ -n "${LATEST_PREFIX}" ]] || { echo "No database dump produced." >&2; exit 1; }

for suffix in "-database.sql.gz" "-files.tar" "-private-files.tar" "-site_config_backup.json"; do
  SRC="${LATEST_PREFIX}${suffix}"
  if docker exec "${CC_BACKUP_CONTAINER}" test -f "${SRC}"; then
    docker cp "${CC_BACKUP_CONTAINER}:${SRC}" "${WORKDIR}/"
  fi
done

# 3. Bundle, encrypt with AES-256, verify decryption integrity, then wipe plaintext workdir via trap
tar -czf "${ARCHIVE_TAR}" -C "${WORKDIR}" --exclude="centrochange-${STAMP}.tar.gz" .
gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase-file "${CC_BACKUP_KEY_FILE}" -o "${ARCHIVE_GPG}" "${ARCHIVE_TAR}"
chmod 600 "${ARCHIVE_GPG}"
gpg --batch --yes --decrypt --passphrase-file "${CC_BACKUP_KEY_FILE}" "${ARCHIVE_GPG}" | tar -tzf - >/dev/null
sha256sum "${ARCHIVE_GPG}" > "${ARCHIVE_GPG}.sha256"
chmod 600 "${ARCHIVE_GPG}.sha256"

# 4. Optional off-host upload
if [[ -n "${CC_OFFHOST_SYNC_CMD:-}" ]]; then
  export ARCHIVE_GPG
  bash -c "${CC_OFFHOST_SYNC_CMD}"
fi

# 5. Local retention cleanup (encrypted archives only)
find "${CC_BACKUP_DIR}" -maxdepth 1 -type f -name 'centrochange-*.tar.gz.gpg*' -mtime "+${RETENTION_DAYS}" -delete
logger -t centrochange-backup "OK encrypted backup ${ARCHIVE_GPG}"
