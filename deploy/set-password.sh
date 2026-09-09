#!/usr/bin/env bash
# Sets the dashboard password. Run ON THE VPS.
#
#   ./deploy/set-password.sh
#
# Prompts rather than taking an argument, so the password never lands in shell
# history. Rewrites APP_PASSWORD_HASH in shared/web-env and restarts the
# dashboard; existing sessions survive, because only SESSION_SECRET signs those.
set -euo pipefail

REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
WEB_ENV="${REMOTE_ROOT}/shared/web-env"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

HASHER="${REPO}/web/scripts/hash-password.mjs"
[ -f "$HASHER" ] || HASHER="${REMOTE_ROOT}/current/bin/hash-password.mjs"
[ -f "$HASHER" ] || { echo "cannot find hash-password.mjs" >&2; exit 1; }
[ -f "$WEB_ENV" ] || { echo "$WEB_ENV missing — run deploy/provision.sh first" >&2; exit 1; }

read -rsp "New dashboard password: " p1; echo
read -rsp "Repeat: " p2; echo
[ -n "$p1" ] || { echo "empty password" >&2; exit 1; }
[ "$p1" = "$p2" ] || { echo "passwords do not match" >&2; exit 1; }
[ "${#p1}" -ge 12 ] || { echo "use at least 12 characters — this is reachable from the internet" >&2; exit 1; }

HASH="$(printf '%s' "$p1" | node "$HASHER")"
sudo sed -i "s|^APP_PASSWORD_HASH=.*|APP_PASSWORD_HASH=${HASH}|" "$WEB_ENV"
sudo systemctl restart client-manager-web.service

for _ in $(seq 1 20); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3011/login)" = "200" ] && {
    echo "password updated; dashboard back up"
    exit 0
  }
  sleep 1
done
echo "dashboard did not come back — check: journalctl -u client-manager-web -n 40" >&2
exit 1
