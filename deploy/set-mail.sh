#!/usr/bin/env bash
# Connects the dashboard to the contact@ mailbox. Run ON THE VPS.
#
#   ./deploy/set-mail.sh                       # contact@skalable.fr at OVH
#   MAIL_ADDRESS=autre@skalable.fr ./deploy/set-mail.sh
#
# Prompts for the mailbox password rather than taking an argument, so it
# never lands in shell history. Writes MAIL_ADDRESS and MAIL_PASSWORD into
# shared/web-env (replacing any previous values) and restarts the dashboard.
#
# The IMAP/SMTP hosts default to OVH's (ssl0.ovh.net) in the app itself; a
# mailbox hosted elsewhere sets MAIL_IMAP_HOST / MAIL_SMTP_HOST in web-env by
# hand — see DEPLOYMENT.md section 8.
set -euo pipefail

REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
WEB_ENV="${REMOTE_ROOT}/shared/web-env"
ADDRESS="${MAIL_ADDRESS:-contact@skalable.fr}"

[ -f "$WEB_ENV" ] || { echo "$WEB_ENV missing — run deploy/provision.sh first" >&2; exit 1; }

read -rsp "Password for ${ADDRESS}: " p1; echo
read -rsp "Repeat: " p2; echo
[ -n "$p1" ] || { echo "empty password" >&2; exit 1; }
[ "$p1" = "$p2" ] || { echo "passwords do not match" >&2; exit 1; }
case "$p1" in
  *[\'\"\\\$]*) echo "the password contains a quote, backslash or \$ — those do not survive an EnvironmentFile; change it at OVH first" >&2; exit 1 ;;
esac

# Drop any previous values, then append — sed's in-place edit would need
# the password escaped for its own syntax, and this avoids that entirely.
sudo sed -i '/^MAIL_ADDRESS=/d;/^MAIL_PASSWORD=/d' "$WEB_ENV"
printf 'MAIL_ADDRESS=%s\nMAIL_PASSWORD=%s\n' "$ADDRESS" "$p1" | sudo tee -a "$WEB_ENV" >/dev/null
sudo chmod 600 "$WEB_ENV"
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
