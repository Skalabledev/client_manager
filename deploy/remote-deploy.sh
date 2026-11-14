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
# The API's settings: /etc/client-manager/env once provision.sh has moved
# them there, ${SHARED}/env before that. Read by systemd only; checked here so
# a box that was never provisioned fails before the swap.
[ -f /etc/client-manager/env ] || [ -f "${SHARED}/env" ] || {
  echo "/etc/client-manager/env is missing — run deploy/provision.sh on this server first"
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
