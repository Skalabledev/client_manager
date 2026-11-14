#!/usr/bin/env bash
# Authorises the Assistant screen. Run ON THE VPS.
#
#   ./deploy/set-agent-token.sh
#
# The model is billed against a Claude subscription rather than an API key, so
# what goes in web-env is a long-lived token minted on a machine where you can
# open a browser:
#
#   claude setup-token        # on your laptop, prints a token
#
# Paste it here. It is prompted for rather than taken as an argument so it
# never lands in shell history. Writes CLAUDE_CODE_OAUTH_TOKEN into
# /etc/client-manager/web-env (replacing any previous value) and restarts
# the dashboard.
#
# The token expires after about a year, silently — when the Assistant screen
# starts answering « Assistant non configuré », mint a new one and re-run this.
set -euo pipefail

REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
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

command -v claude >/dev/null 2>&1 || {
  echo "the claude CLI is not on PATH — the assistant needs it to run" >&2
  echo "install it, then: sudo ln -s \"\$(command -v claude)\" /usr/local/bin/claude" >&2
  exit 1
}

read -rsp "Token from \`claude setup-token\`: " t1; echo
[ -n "$t1" ] || { echo "empty token" >&2; exit 1; }
case "$t1" in
  *[\'\"\\\$]*) echo "the token contains a quote, backslash or \$ — those do not survive an EnvironmentFile" >&2; exit 1 ;;
esac

# An API key sitting alongside the token would win: the CLI prefers a key
# whenever one is present, so a leftover here silently bills the wrong account.
# Unreadable must not pass for "no key": fail rather than skip the check.
if [ ! -r "$WEB_ENV" ]; then
  echo "cannot read $WEB_ENV as $(id -un) — it should be root:ubuntu 0640; re-run deploy/provision.sh" >&2
  exit 1
fi
if grep -q '^ANTHROPIC_API_KEY=.\+' "$WEB_ENV"; then
  echo "refusing: ANTHROPIC_API_KEY is set in $WEB_ENV and takes precedence over the token." >&2
  echo "remove that line first, or delete the token and pay by API key instead." >&2
  exit 1
fi

# Drop any previous value, then append — an in-place sed would need the token
# escaped for sed's own syntax, and this avoids that entirely.
as_writer sed -i '/^CLAUDE_CODE_OAUTH_TOKEN=/d' "$WEB_ENV"
printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$t1" | as_writer tee -a "$WEB_ENV" >/dev/null
seal
sudo systemctl restart client-manager-web.service

for _ in $(seq 1 20); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3011/login)" = "200" ] && {
    echo "assistant authorised; dashboard back up — open /assistant to check"
    exit 0
  }
  sleep 1
done
echo "dashboard did not come back — check: journalctl -u client-manager-web -n 40" >&2
exit 1
