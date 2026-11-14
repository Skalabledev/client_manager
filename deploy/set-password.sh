#!/usr/bin/env bash
# Sets the dashboard password. Run ON THE VPS.
#
#   ./deploy/set-password.sh
#
# Prompts rather than taking an argument, so the password never lands in shell
# history. Rewrites APP_PASSWORD_HASH in /etc/client-manager/web-env and restarts the
# dashboard; existing sessions survive, because only SESSION_SECRET signs those.
set -euo pipefail

REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

HASHER="${REPO}/web/scripts/hash-password.mjs"
[ -f "$HASHER" ] || HASHER="${REMOTE_ROOT}/current/bin/hash-password.mjs"
[ -f "$HASHER" ] || { echo "cannot find hash-password.mjs" >&2; exit 1; }
# The dashboard's settings: /etc/client-manager/web-env (root:ubuntu 0640),
# written through sudo. Before provision.sh has moved it there, the old
# ${REMOTE_ROOT}/shared/web-env -- ubuntu's own file, so written without sudo:
# as root, a write there would follow a link planted in its place.
WEB_ENV=/etc/client-manager/web-env
if [ -e "$WEB_ENV" ] || [ -L "$WEB_ENV" ]; then
  as_writer() { sudo "$@"; }
  seal() { sudo chown root:ubuntu "$WEB_ENV" && sudo chmod 640 "$WEB_ENV"; }
else
  WEB_ENV="${REMOTE_ROOT}/shared/web-env"
  if [ -L "$WEB_ENV" ] || [ ! -f "$WEB_ENV" ]; then
    echo "/etc/client-manager/web-env missing — run deploy/provision.sh first" >&2
    exit 1
  fi
  echo "note: /etc/client-manager/web-env missing — writing the old $WEB_ENV; re-run deploy/provision.sh to move it" >&2
  as_writer() { "$@"; }
  seal() { chmod 600 "$WEB_ENV"; }
fi

read -rsp "New dashboard password: " p1; echo
read -rsp "Repeat: " p2; echo
[ -n "$p1" ] || { echo "empty password" >&2; exit 1; }
[ "$p1" = "$p2" ] || { echo "passwords do not match" >&2; exit 1; }
[ "${#p1}" -ge 12 ] || { echo "use at least 12 characters — this is reachable from the internet" >&2; exit 1; }

HASH="$(printf '%s' "$p1" | node "$HASHER")"
as_writer sed -i "s|^APP_PASSWORD_HASH=.*|APP_PASSWORD_HASH=${HASH}|" "$WEB_ENV"
seal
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
