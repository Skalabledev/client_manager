#!/usr/bin/env bash
# Sends one alert mail for the Skalable box. Shared by every Skalable app on
# it: the CRM's units, Communication's, the daily checks.
#
# Installed by deploy/provision.sh as /usr/local/sbin/skalable-alert and run
# by the alert units (skalable-alert@.service, skalable-alert-test.service,
# skalable-checks.service, and Communication's communication-linkedin-alert)
# as the `skalable-alert` system user. Nothing else installs or updates it:
# a change here lands only when provision.sh is re-run. See DEPLOYMENT.md
# section 11.
#
#   skalable-alert "<subject>"        body on stdin
#   skalable-alert --unit-failed <unit>  "échec : <unit>" with that unit's
#                                     systemd state (OnFailure= of any unit)
#   skalable-alert --test             a test mail; FAILS if nothing can be sent
#
# The subject is prefixed with "[Skalable] ". Subject and body are cleaned
# first: control characters dropped (no CR/LF: nothing can add a header),
# invalid UTF-8 dropped, subject cut to 120 characters, body to 64 KiB.
#
# Settings (environment), from /etc/skalable/alerts.env through the unit's
# EnvironmentFile= (root 0600, read by systemd before it drops privileges):
#   ALERT_TO       recipient(s), comma-separated. EMPTY: nothing is sent, the
#                  alert is only logged, and the exit status is 0
#   ALERT_FROM     sender address            (default: SMTP_USER)
#   SMTP_USER      SMTP login                (default: ALERT_FROM)
#   SMTP_PASSWORD  SMTP password             (required once ALERT_TO is set;
#                  any character but ' -- written between ' ' in alerts.env)
#   SMTP_HOST      SMTP server               (ssl0.ovh.net)
#   SMTP_PORT      465: TLS from the first byte; anything else: STARTTLS,
#                  required                  (465)
#
# The password never reaches a command line (world-readable in /proc) nor a
# file: msmtp reads it from this process's environment through passwordeval.
# msmtp's own messages are not logged -- a server reply can quote addresses --
# only its exit status, with a hint.
set -euo pipefail
cd /
# Character-wise ${var:i:n} below, and English day names in the Date header.
export LC_ALL=C.UTF-8
# Out of the environment until msmtp runs: systemctl, iconv, date... never
# get it.
smtp_password="${SMTP_PASSWORD-}"
unset SMTP_PASSWORD

log()  { printf '%s\n' "$*"; }
fail() { printf 'alert not sent: %s\n' "$*" >&2; exit 1; }

usage() {
  echo "usage: skalable-alert <subject>   (body on stdin)" >&2
  echo "       skalable-alert --unit-failed <unit>" >&2
  echo "       skalable-alert --test" >&2
  exit 2
}

# clean_text: stdin -> stdout, valid UTF-8 only, no control character but
# newline and tab. iconv -c exits 1 when it dropped something: expected here.
clean_text() {
  { iconv -f UTF-8 -t UTF-8 -c || true; } | tr -d '\000-\010\013-\037\177'
}

# --- what to send ------------------------------------------------------------
host="$(uname -n | tr -cd 'A-Za-z0-9.-')"
mode="plain"
case "${1:-}" in
  --unit-failed)
    [ $# -eq 2 ] || usage
    unit="$2"
    # A unit name, as systemd spells them: nothing else reaches systemctl.
    [[ "${unit}" =~ ^[A-Za-z0-9@:._\\-]{1,200}$ ]] || fail "not a unit name"
    subject="échec : ${unit}"
    # systemctl show works without privileges. Only the unit's state: its
    # journal can hold anything the job printed.
    state="$(systemctl show -p Result -p ExecMainStatus \
               -p ExecMainStartTimestamp -p ExecMainExitTimestamp -- "${unit}" 2>/dev/null || true)"
    body="$(
      printf "Le service %s a échoué sur %s.\n\n" "${unit}" "${host}"
      printf '%s\n' "${state:-(état illisible)}" | sed 's/^/  /'
      printf "\nPour voir pourquoi, sur le serveur :\n"
      printf '  systemctl status %s\n' "${unit}"
      printf '  journalctl -u %s -n 50 --no-pager\n' "${unit}"
    )"
    ;;
  --test)
    [ $# -eq 1 ] || usage
    mode="test"
    subject="test d'alerte"
    body="$(
      printf "Message de test envoyé par skalable-alert depuis %s le %s.\n\n" "${host}" "$(date '+%Y-%m-%d %H:%M %Z')"
      printf "Si vous lisez ceci, les alertes du serveur Skalable arrivent bien.\n"
    )"
    ;;
  -*|'')
    usage
    ;;
  *)
    [ $# -eq 1 ] || usage
    subject="$1"
    body="$(head -c 65536 || true)"
    ;;
esac

subject="$(printf '%s' "${subject}" | clean_text | tr -d '\n\t')"
subject="${subject:0:120}"
[ -n "${subject}" ] || subject="(sans objet)"
subject="[Skalable] ${subject}"
body="$(printf '%s\n' "${body}" | clean_text | fold -w 900)"
[ -n "${body//[[:space:]]/}" ] || body="(pas de détail)"

ALERT_TO="${ALERT_TO:-}"
if [ -z "${ALERT_TO}" ]; then
  if [ "${mode}" = test ]; then
    fail "ALERT_TO is empty in /etc/skalable/alerts.env -- nothing can be sent (DEPLOYMENT.md section 11)"
  fi
  log "alert (no recipient configured): ${subject}"
  exit 0
fi

# --- settings ----------------------------------------------------------------
# Everything below goes into msmtp's configuration or a header: each value is
# checked against a plain shape, so none can carry a newline, a quote or a
# second directive. The messages name the variable, never its value.
ADDR='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+'
ALERT_TO="${ALERT_TO// /}"
[[ "${ALERT_TO}" =~ ^${ADDR}(,${ADDR}){0,9}$ ]] \
  || fail "ALERT_TO is not a comma-separated list of addresses (at most 10)"
ALERT_FROM="${ALERT_FROM:-${SMTP_USER:-}}"
SMTP_USER="${SMTP_USER:-${ALERT_FROM}}"
[ -n "${ALERT_FROM}" ] || fail "set ALERT_FROM (or SMTP_USER) in /etc/skalable/alerts.env"
[[ "${ALERT_FROM}" =~ ^${ADDR}$ ]] || fail "ALERT_FROM is not an address"
[[ "${SMTP_USER}" =~ ^[A-Za-z0-9._%+@-]{1,254}$ ]] || fail "SMTP_USER has unexpected characters"
[ -n "${smtp_password}" ] || fail "SMTP_PASSWORD is empty in /etc/skalable/alerts.env"
SMTP_HOST="${SMTP_HOST:-ssl0.ovh.net}"
SMTP_PORT="${SMTP_PORT:-465}"
[[ "${SMTP_HOST}" =~ ^[A-Za-z0-9.-]{1,253}$ ]] || fail "SMTP_HOST is not a host name"
[[ "${SMTP_PORT}" =~ ^[0-9]{1,5}$ ]] || fail "SMTP_PORT is not a port number"
if [ "${SMTP_PORT}" = 465 ]; then starttls=off; else starttls=on; fi

command -v msmtp >/dev/null || fail "msmtp is not installed (re-run deploy/provision.sh)"

# --- the message -------------------------------------------------------------
# RFC 2047 encoded words for a non-ASCII subject, 11 characters each (at most
# 44 bytes, 60 in base64: under the 75 an encoded word may take), one per
# folded header line.
encode_subject() {
  local s="$1" out="" i chunk
  if ! printf '%s' "${s}" | LC_ALL=C grep -q '[^ -~]'; then
    printf '%s' "${s}"
    return
  fi
  for (( i = 0; i < ${#s}; i += 11 )); do
    chunk="${s:i:11}"
    [ -z "${out}" ] || out+=$'\n '
    out+="=?UTF-8?B?$(printf '%s' "${chunk}" | base64 -w0)?="
  done
  printf '%s' "${out}"
}

work="$(mktemp -d "${TMPDIR:-/tmp}/skalable-alert.XXXXXX")"
trap 'rm -rf -- "${work}"' EXIT
umask 077

# The password is not in this file; msmtp asks printenv for it.
cat > "${work}/msmtprc" <<EOF
defaults
syslog off
account alert
host ${SMTP_HOST}
port ${SMTP_PORT}
tls on
tls_starttls ${starttls}
tls_trust_file /etc/ssl/certs/ca-certificates.crt
auth on
user ${SMTP_USER}
passwordeval "printenv SMTP_PASSWORD"
from ${ALERT_FROM}
timeout 30
account default : alert
EOF

msgid="$(date +%s).$(od -An -N8 -tx8 /dev/urandom | tr -d ' \n')@${ALERT_FROM#*@}"
{
  printf 'From: Skalable <%s>\n' "${ALERT_FROM}"
  printf 'To: %s\n' "${ALERT_TO//,/, }"
  printf 'Subject: %s\n' "$(encode_subject "${subject}")"
  printf 'Date: %s\n' "$(date -R)"
  printf 'Message-ID: <%s>\n' "${msgid}"
  printf 'MIME-Version: 1.0\n'
  printf 'Content-Type: text/plain; charset=UTF-8\n'
  printf 'Content-Transfer-Encoding: 8bit\n'
  printf 'Auto-Submitted: auto-generated\n'
  printf '\n%s\n' "${body}"
} > "${work}/message"

# -t: recipients from the To: header, so none is on the command line either.
# The password is exported to this command alone (timeout, msmtp, and the
# printenv msmtp's passwordeval runs).
status=0
SMTP_PASSWORD="${smtp_password}" timeout 90 msmtp --file="${work}/msmtprc" --read-recipients < "${work}/message" >/dev/null 2>&1 \
  || status=$?
if [ "${status}" -eq 0 ]; then
  log "alert sent: ${subject}"
  exit 0
fi
case "${status}" in
  65) hint="message refused (data error)" ;;
  68) hint="host name not found (SMTP_HOST, DNS)" ;;
  69) hint="server unavailable or refused the sender/recipient" ;;
  74) hint="I/O error" ;;
  75) hint="temporary failure (network, timeout, greylisting)" ;;
  76) hint="SMTP protocol error, TLS refused or certificate not trusted" ;;
  77) hint="authentication refused (SMTP_USER / SMTP_PASSWORD)" ;;
  78) hint="configuration error (SMTP_PORT, TLS)" ;;
  124) hint="timed out" ;;
  *) hint="see msmtp(1), EXIT STATUS" ;;
esac
printf 'alert send failed (msmtp exit %s: %s): %s\n' "${status}" "${hint}" "${subject}" >&2
exit 1
