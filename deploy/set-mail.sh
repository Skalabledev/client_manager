#!/usr/bin/env bash
# Connects the dashboard to the contact@ mailbox. Run ON THE VPS.
#
#   ./deploy/set-mail.sh                       # contact@skalable.fr at OVH
#   MAIL_ADDRESS=autre@skalable.fr ./deploy/set-mail.sh
#
# Prompts for the mailbox password rather than taking an argument, so it
# never lands in shell history. Writes MAIL_ADDRESS and MAIL_PASSWORD into
# /etc/client-manager/web-env (replacing any previous values) and restarts
# the dashboard.
#
# The IMAP/SMTP hosts default to OVH's (ssl0.ovh.net) in the app itself; a
# mailbox hosted elsewhere sets MAIL_IMAP_HOST / MAIL_SMTP_HOST in web-env by
# hand — see DEPLOYMENT.md section 8.
set -euo pipefail

REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
ADDRESS="${MAIL_ADDRESS:-contact@skalable.fr}"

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

read -rsp "Password for ${ADDRESS}: " p1; echo
read -rsp "Repeat: " p2; echo
[ -n "$p1" ] || { echo "empty password" >&2; exit 1; }
[ "$p1" = "$p2" ] || { echo "passwords do not match" >&2; exit 1; }
case "$p1" in
  *[\'\"\\\$]*) echo "the password contains a quote, backslash or \$ — those do not survive an EnvironmentFile; change it at OVH first" >&2; exit 1 ;;
esac

# Drop any previous values, then append — sed's in-place edit would need
# the password escaped for its own syntax, and this avoids that entirely.
as_writer sed -i '/^MAIL_ADDRESS=/d;/^MAIL_PASSWORD=/d' "$WEB_ENV"
printf 'MAIL_ADDRESS=%s\nMAIL_PASSWORD=%s\n' "$ADDRESS" "$p1" | as_writer tee -a "$WEB_ENV" >/dev/null
seal
sudo systemctl restart client-manager-web.service

for _ in $(seq 1 20); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3011/login)" = "200" ] && {
    echo "mailbox configured; dashboard back up — open /messagerie to check"
    exit 0
  }
  sleep 1
done
echo "dashboard did not come back — check: journalctl -u client-manager-web -n 40" >&2
exit 1
