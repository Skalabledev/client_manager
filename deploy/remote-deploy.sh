#!/usr/bin/env bash
# Runs ON THE VPS, invoked by .github/workflows/deploy.yml once the release
# has been rsynced into releases/<sha>/.
#
# Mirrors /srv/communication/bin/remote-deploy.sh: swap the symlink, restart,
# health-check, roll back if the check fails.
#
# Two services rather than one, so the order matters. The API goes first: the
# dashboard proxies /api/* to it, and a dashboard that comes up pointing at a
# dead API renders error states on every screen. If the API fails its check we
# stop before touching the web service at all.
#
# Required env: REMOTE_ROOT SHA API_PORT WEB_PORT
set -euo pipefail

: "${REMOTE_ROOT:?}" "${SHA:?}" "${API_PORT:?}" "${WEB_PORT:?}"

SHARED="${REMOTE_ROOT}/shared"
RELEASE="${REMOTE_ROOT}/releases/${SHA}"
PREVIOUS="$(readlink -f "${REMOTE_ROOT}/current" 2>/dev/null || true)"

[ -x "${RELEASE}/api/client-manager-api" ] || { echo "no API binary in ${RELEASE}"; exit 1; }
[ -f "${RELEASE}/web/server.js" ]          || { echo "no server.js in ${RELEASE}"; exit 1; }
[ -f "${SHARED}/env" ] || {
  echo "${SHARED}/env is missing — run deploy/provision.sh on this server first"
  exit 1
}

# Health check against a route that actually touches Postgres. A process that
# is merely listening proves nothing: the generated server binds its port
# before its first query, so a bad DATABASE URL still looks "up" on a plain
# TCP check. pipeline-stages is seeded by provision.sh and always non-empty.
check_api() {
  for _ in $(seq 1 30); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' \
        "http://127.0.0.1:${API_PORT}/pipeline-stages?limit=1&offset=0")" = "200" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# Hit /login rather than /: it is the one route the auth proxy lets through
# unauthenticated, and a 200 there proves the app actually rendered a page.
# "/" only ever 307s to /login now, and a check that accepted a redirect would
# pass even when every real page is broken.
check_web() {
  for _ in $(seq 1 30); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${WEB_PORT}/login")" = "200" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

rollback() {
  if [ -n "${PREVIOUS}" ] && [ -d "${PREVIOUS}" ] && [ "${PREVIOUS}" != "${RELEASE}" ]; then
    echo "rolling back to ${PREVIOUS}" >&2
    ln -sfn "${PREVIOUS}" "${REMOTE_ROOT}/current"
    sudo systemctl restart client-manager-api.service
    sudo systemctl restart client-manager-web.service
  else
    echo "no previous release to roll back to — services left stopped" >&2
  fi
}

# The systemd units and the backup script ship with every release (the
# workflow copies them into releases/<sha>/units). Install the ones that
# differ from what is live, so a new or changed unit lands with the code that
# needs it rather than waiting for someone to re-run provision.sh — the same
# model as /srv/communication. Done before the swap: the restarts below then
# run on the current units.
#
# They are staged at a fixed path first because the sudoers rule names exact
# paths (sudo 1.9.10+ rejects wildcards in arguments), and the release path
# changes with every sha.
UNITS="${REMOTE_ROOT}/units"
mkdir -p "${UNITS}"
find "${UNITS}" -mindepth 1 -maxdepth 1 -type f -delete
if [ -d "${RELEASE}/units" ]; then
  cp -- "${RELEASE}/units"/* "${UNITS}/"
fi

# A box provisioned before this rule existed lacks it. Warn and carry on with
# the deploy rather than fail it: the app does not depend on the backup units.
if ! sudo -n -l /usr/bin/systemctl daemon-reload >/dev/null 2>&1; then
  echo "WARNING: no sudo rule for installing units — re-run deploy/provision.sh" >&2
  echo "         (the backup timer is NOT being installed or updated)" >&2
else
  reload=""
  bounce=""
  for unit in "${UNITS}"/*.service "${UNITS}"/*.timer; do
    [ -f "${unit}" ] || continue
    name="$(basename "${unit}")"
    if ! cmp -s "${unit}" "/etc/systemd/system/${name}"; then
      echo "==> installing ${name}"
      sudo -n /usr/bin/install -m 644 -o root -g root "${unit}" "/etc/systemd/system/${name}"
      reload=1
      case "${name}" in *.timer) bounce="${bounce} ${name}" ;; esac
    fi
  done
  if [ -f "${UNITS}/backup.sh" ] && ! cmp -s "${UNITS}/backup.sh" /usr/local/sbin/client-manager-backup; then
    echo "==> installing the backup script"
    sudo -n /usr/bin/install -m 755 -o root -g root "${UNITS}/backup.sh" /usr/local/sbin/client-manager-backup
  fi
  if [ -n "${reload}" ]; then
    sudo -n /usr/bin/systemctl daemon-reload
  fi
  # Idempotent, and what turns a freshly shipped timer on. A changed timer is
  # restarted as well: enable --now leaves a running one on its old schedule.
  sudo -n /usr/bin/systemctl enable --now client-manager-backup.timer
  for name in ${bounce}; do
    sudo -n /usr/bin/systemctl restart "${name}"
  done
fi

echo "==> swapping current -> ${SHA}"
ln -sfn "${RELEASE}" "${REMOTE_ROOT}/current"

echo "==> restarting the API"
sudo systemctl restart client-manager-api.service
if ! check_api; then
  echo "health check failed: the API did not serve /pipeline-stages on :${API_PORT}" >&2
  journalctl -u client-manager-api.service -n 40 --no-pager || true
  rollback
  exit 1
fi
echo "    API healthy"

echo "==> restarting the dashboard"
sudo systemctl restart client-manager-web.service
if ! check_web; then
  echo "health check failed: the dashboard did not answer on :${WEB_PORT}" >&2
  journalctl -u client-manager-web.service -n 40 --no-pager || true
  rollback
  exit 1
fi
echo "    dashboard healthy"

echo "deployed ${SHA}"

# Keep the last 5 releases so a rollback target always exists.
ls -1dt "${REMOTE_ROOT}/releases"/*/ 2>/dev/null | tail -n +6 | xargs -r rm -rf --
