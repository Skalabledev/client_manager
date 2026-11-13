#!/usr/bin/env bash
# Nightly dump of the Postgres cluster behind client-manager.
#
# Installed by provision.sh / remote-deploy.sh as
# /usr/local/sbin/client-manager-backup and run by
# client-manager-backup.service (fired by client-manager-backup.timer) as the
# `postgres` user. See DEPLOYMENT.md section 7.
#
# What one run does, in order:
#   1. pg_dumpall --clean --if-exists | gzip into a hidden .partial file
#   2. checks the gzip stream (gzip -t) and that pg_dumpall wrote its
#      "dump complete" footer, so a truncated dump is never kept as valid
#   3. fsyncs it and renames it into place (atomic within one directory)
#   4. deletes all but the newest BACKUP_KEEP dumps
#   5. if BACKUP_REMOTE is set, copies the new dump off the box
#
# Any failure exits non-zero, so the unit shows as failed in
# `systemctl status` and the reason is in the journal. A failed off-box copy
# still leaves the local dump in place: it is reported, not rolled back.
#
# Settings (environment; the unit reads /srv/client-manager/shared/backup-env
# if it exists, and nothing in it is required):
#   BACKUP_DIR     where dumps go          (/srv/client-manager/shared/backups)
#   BACKUP_KEEP    how many to keep        (14 — two weeks of nightly runs)
#   BACKUP_REMOTE  off-box destination     (empty: no copy, and no error)
#   BACKUP_TOOL    rclone | rsync          (rclone)
#   BACKUP_SSH     rsync's -e command      (ssh -o BatchMode=yes)
#   RCLONE_CONFIG  read by rclone itself, if BACKUP_TOOL=rclone
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/srv/client-manager/shared/backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
BACKUP_TOOL="${BACKUP_TOOL:-rclone}"
BACKUP_SSH="${BACKUP_SSH:-ssh -o BatchMode=yes}"

PREFIX=client-manager
# The footer pg_dumpall writes after the last database. Its absence means the
# dump stopped part-way, even if every byte that did arrive is valid gzip.
FOOTER='-- PostgreSQL database cluster dump complete'

log()  { printf '%s\n' "$*"; }
fail() { printf 'backup failed: %s\n' "$*" >&2; exit 1; }

case "${BACKUP_KEEP}" in
  ''|*[!0-9]*) fail "BACKUP_KEEP must be a positive integer, got '${BACKUP_KEEP}'" ;;
esac
[ "${BACKUP_KEEP}" -ge 1 ] || fail "BACKUP_KEEP must be at least 1"

# Nothing outside the owner reads a dump: it holds every client record and
# the roles' password hashes. The unit sets UMask=0077 too; this covers a run
# by hand.
umask 077

[ -d "${BACKUP_DIR}" ] || fail "${BACKUP_DIR} does not exist (run deploy/provision.sh)"
[ -w "${BACKUP_DIR}" ] || fail "${BACKUP_DIR} is not writable by $(id -un)"

# UTC so names sort chronologically across DST changes; the rotation below
# relies on lexical order being age order.
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
final="${BACKUP_DIR}/${PREFIX}-${stamp}.sql.gz"
tmp="${BACKUP_DIR}/.${PREFIX}-${stamp}.sql.gz.partial"

[ ! -e "${final}" ] || fail "${final} already exists"

cleanup() { rm -f -- "${tmp}"; }
trap cleanup EXIT

# A run killed outright (SIGKILL, power loss) cannot clean up after itself.
# Anything a day old is certainly not a run in progress.
find "${BACKUP_DIR}" -maxdepth 1 -name ".${PREFIX}-*.partial" -mmin +1440 -delete

log "dumping the cluster to ${final}"
# pipefail makes a pg_dumpall failure fail this line even though gzip, the
# last command in the pipe, succeeded.
pg_dumpall --clean --if-exists | gzip -6 > "${tmp}"

gzip -t "${tmp}" || fail "gzip integrity check failed on ${tmp}"
# Read the whole stream rather than piping into `grep -q`, which would close
# the pipe early and trip pipefail with a SIGPIPE from gzip.
if ! gzip -dc "${tmp}" | tail -n 20 | grep -qxF -- "${FOOTER}"; then
  fail "dump has no completion footer — pg_dumpall stopped part-way"
fi

sync -- "${tmp}"
mv -- "${tmp}" "${final}"
sync -- "${BACKUP_DIR}"
log "wrote $(du -h -- "${final}" | cut -f1) to ${final}"

# --- retention -------------------------------------------------------------
# Glob order is lexical, which the UTC timestamp makes chronological. Only
# completed dumps match: .partial files are hidden and named differently.
shopt -s nullglob
dumps=("${BACKUP_DIR}/${PREFIX}-"*.sql.gz)
shopt -u nullglob
excess=$(( ${#dumps[@]} - BACKUP_KEEP ))
if [ "${excess}" -gt 0 ]; then
  for old in "${dumps[@]:0:${excess}}"; do
    rm -f -- "${old}"
    log "rotated out $(basename -- "${old}")"
  done
fi
log "keeping $(( ${#dumps[@]} - (excess > 0 ? excess : 0) )) dump(s), limit ${BACKUP_KEEP}"

# --- off-box copy -------------------------------------------------------------
# Off unless configured. Only the new dump is sent, never a sync of the
# directory: a wiped or corrupted local copy must not propagate. Retention at
# the destination is the destination's business.
if [ -z "${BACKUP_REMOTE}" ]; then
  log "BACKUP_REMOTE not set — dump kept on this server only"
  exit 0
fi

log "copying $(basename -- "${final}") to ${BACKUP_REMOTE} with ${BACKUP_TOOL}"
case "${BACKUP_TOOL}" in
  rclone)
    command -v rclone >/dev/null || fail "BACKUP_TOOL=rclone but rclone is not installed (local dump kept)"
    rclone copy --no-traverse -- "${final}" "${BACKUP_REMOTE}" \
      || fail "rclone copy to ${BACKUP_REMOTE} failed (local dump kept: ${final})"
    ;;
  rsync)
    command -v rsync >/dev/null || fail "BACKUP_TOOL=rsync but rsync is not installed (local dump kept)"
    rsync --times --chmod=F600 -e "${BACKUP_SSH}" -- "${final}" "${BACKUP_REMOTE%/}/" \
      || fail "rsync to ${BACKUP_REMOTE} failed (local dump kept: ${final})"
    ;;
  *)
    fail "BACKUP_TOOL must be rclone or rsync, got '${BACKUP_TOOL}' (local dump kept)"
    ;;
esac
log "off-box copy done"
