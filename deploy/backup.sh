#!/usr/bin/env bash
# Nightly dump of the Postgres cluster behind client-manager.
#
# Installed by deploy/provision.sh as /usr/local/sbin/client-manager-backup
# and run by client-manager-backup.service (fired by
# client-manager-backup.timer) as the `postgres` user. Nothing else installs
# or updates it: a change here lands only when provision.sh is re-run.
# See DEPLOYMENT.md section 7.
#
# What one run does, in order:
#   1. pg_dumpall --clean --if-exists | gzip into a hidden .partial file
#   2. checks the gzip stream (gzip -t) and that pg_dumpall wrote its
#      "dump complete" footer, so a truncated dump is never kept as valid
#   3. fsyncs it and renames it into place (atomic within one directory)
#   4. deletes all but the newest BACKUP_KEEP dumps — never the new one
#   5. if BACKUP_REMOTE is set, encrypts the new dump with age for
#      BACKUP_AGE_RECIPIENT and copies the encrypted file to
#      <BACKUP_REMOTE>/<BACKUP_REMOTE_SUBDIR>/. Without a recipient it
#      refuses: a dump never leaves in clear.
#
# Any failure exits non-zero, so the unit shows as failed in
# `systemctl status` and the reason is in the journal. A failed or refused
# off-box copy still leaves the local dump in place.
#
# Settings (environment). The unit reads, in this order, each one optional:
#   /etc/skalable/backup-remote.env   off-box settings shared by every
#                                     Skalable app on this box
#   /etc/client-manager/backup-env    this app's own; overrides the above
#   BACKUP_DIR            where dumps go           (/var/backups/client-manager)
#   BACKUP_KEEP           how many to keep         (14 — two weeks of nightly runs)
#   BACKUP_REMOTE         off-box destination      (empty: no copy, and no error)
#   BACKUP_REMOTE_SUBDIR  this app's folder in it  (client-manager)
#   BACKUP_AGE_RECIPIENT  age public key           (required with BACKUP_REMOTE)
#   BACKUP_TOOL           rclone | rsync           (rclone)
#   BACKUP_SSH            rsync's -e command       (ssh -o BatchMode=yes)
#   RCLONE_CONFIG         read by rclone itself, if BACKUP_TOOL=rclone
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/client-manager}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
BACKUP_REMOTE_SUBDIR="${BACKUP_REMOTE_SUBDIR:-client-manager}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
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

tmp=""
outgoing=""
cleanup() {
  if [ -n "${tmp}" ]; then rm -f -- "${tmp}"; fi
  if [ -n "${outgoing}" ]; then rm -rf -- "${outgoing}"; fi
}
trap cleanup EXIT
# `systemctl stop` sends SIGTERM; turn it into an exit so the trap above
# still removes the half-written file.
trap 'exit 143' TERM
trap 'exit 130' INT

# A run killed outright (SIGKILL, power loss) cannot clean up after itself.
# Anything a day old is certainly not a run in progress.
find "${BACKUP_DIR}" -maxdepth 1 \( -name ".${PREFIX}-*.partial" -o -name '.outgoing.*' \) \
  -mmin +1440 -exec rm -rf -- {} +

# UTC so names sort chronologically across DST changes; the rotation below
# relies on lexical order being age order. One name per second: a second run
# within the same second (two `systemctl start` in a row, a run by hand next
# to the timer's) waits for the next second rather than collide. The name is
# claimed by creating its .partial file with noclobber, which is atomic, and
# only kept if no finished dump already has it.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  name="${PREFIX}-${stamp}.sql.gz"
  final="${BACKUP_DIR}/${name}"
  candidate="${BACKUP_DIR}/.${name}.partial"
  if ( set -o noclobber; : > "${candidate}" ) 2>/dev/null; then
    tmp="${candidate}"
    [ -e "${final}" ] || break
    rm -f -- "${tmp}"
    tmp=""
  fi
  sleep 1
done
[ -n "${tmp}" ] || fail "could not claim a dump name in ${BACKUP_DIR} after 10 tries"

log "dumping the cluster to ${final}"
# pipefail makes a pg_dumpall failure fail this line even though gzip, the
# last command in the pipe, succeeded.
pg_dumpall --clean --if-exists | gzip -6 > "${tmp}" || fail "pg_dumpall | gzip failed (see above; disk full?)"

gzip -t "${tmp}" || fail "gzip integrity check failed on ${tmp}"
# Read the whole stream rather than piping into `grep -q`, which would close
# the pipe early and trip pipefail with a SIGPIPE from gzip.
if ! gzip -dc "${tmp}" | tail -n 20 | grep -qxF -- "${FOOTER}"; then
  fail "dump has no completion footer — pg_dumpall stopped part-way"
fi

sync -- "${tmp}"
mv -- "${tmp}" "${final}"
tmp=""
sync -- "${BACKUP_DIR}"
log "wrote $(du -h -- "${final}" | cut -f1) to ${final}"

# --- retention -------------------------------------------------------------
# Only names this script generates match (anything else in the directory is
# left alone), in lexical order, which the UTC timestamp makes chronological.
# The dump just written is excluded from the candidates and always kept, even
# if a clock that went backwards makes its name sort first.
shopt -s nullglob
older=()
for f in "${BACKUP_DIR}/${PREFIX}-"[0-9]*T*Z.sql.gz; do
  [ "${f}" = "${final}" ] || older+=("${f}")
done
shopt -u nullglob
excess=$(( ${#older[@]} - (BACKUP_KEEP - 1) ))
if [ "${excess}" -gt 0 ]; then
  for old in "${older[@]:0:${excess}}"; do
    rm -f -- "${old}"
    log "rotated out $(basename -- "${old}")"
  done
else
  excess=0
fi
log "keeping $(( ${#older[@]} - excess + 1 )) dump(s), limit ${BACKUP_KEEP}"

# --- off-box copy -------------------------------------------------------------
# Off unless configured. Only the new dump is sent, never a sync of the
# directory: a wiped or corrupted local copy must not propagate. Retention at
# the destination is the destination's business.
if [ -z "${BACKUP_REMOTE}" ]; then
  log "BACKUP_REMOTE not set — dump kept on this server only"
  exit 0
fi

# The dump is every client's personal data plus the roles' SCRAM hashes, so
# it only ever leaves encrypted, to a key whose private half is not on this
# server.
[ -n "${BACKUP_AGE_RECIPIENT}" ] \
  || fail "BACKUP_REMOTE is set but BACKUP_AGE_RECIPIENT is not — refusing to send an unencrypted dump (local dump kept: ${final})"
command -v age >/dev/null \
  || fail "age is not installed — cannot encrypt for the off-box copy (sudo apt-get install age; local dump kept: ${final})"

outgoing="$(mktemp -d "${BACKUP_DIR}/.outgoing.XXXXXX")"
encrypted="${outgoing}/${name}.age"
age -r "${BACKUP_AGE_RECIPIENT}" -o "${encrypted}" -- "${final}" \
  || fail "age encryption failed (check BACKUP_AGE_RECIPIENT; local dump kept: ${final})"

# Each app has its own folder at the destination, so one remote shared by
# every app on the box (/etc/skalable/backup-remote.env) never mixes their
# files (the names are prefixed too). One plain path segment: it must not be
# able to climb out of BACKUP_REMOTE or into another app's folder.
case "${BACKUP_REMOTE_SUBDIR}" in
  ''|.|..|*[!A-Za-z0-9._-]*) fail "BACKUP_REMOTE_SUBDIR must be one plain folder name, got '${BACKUP_REMOTE_SUBDIR}' (local dump kept: ${final})" ;;
esac
# A destination ending in ':' (rclone's "remote:", rsync's "host:") is the
# remote's own starting point; a '/' after it would make the path absolute,
# at the root of the remote host or bucket.
case "${BACKUP_REMOTE}" in
  *:) dest="${BACKUP_REMOTE}${BACKUP_REMOTE_SUBDIR}" ;;
  *)  dest="${BACKUP_REMOTE%/}/${BACKUP_REMOTE_SUBDIR}" ;;
esac
log "copying $(basename -- "${encrypted}") to ${dest}/ with ${BACKUP_TOOL}"
case "${BACKUP_TOOL}" in
  rclone)
    command -v rclone >/dev/null || fail "BACKUP_TOOL=rclone but rclone is not installed (local dump kept: ${final})"
    rclone copy --no-traverse -- "${encrypted}" "${dest}" \
      || fail "rclone copy to ${dest} failed (local dump kept: ${final})"
    ;;
  rsync)
    command -v rsync >/dev/null || fail "BACKUP_TOOL=rsync but rsync is not installed (local dump kept: ${final})"
    # rsync creates the last folder of the path (the app's) if missing, not
    # the ones above it: BACKUP_REMOTE itself must exist.
    rsync --times --chmod=F600 -e "${BACKUP_SSH}" -- "${encrypted}" "${dest}/" \
      || fail "rsync to ${dest} failed (local dump kept: ${final})"
    ;;
  *)
    fail "BACKUP_TOOL must be rclone or rsync, got '${BACKUP_TOOL}' (local dump kept: ${final})"
    ;;
esac
log "off-box copy done (encrypted for ${BACKUP_AGE_RECIPIENT})"
