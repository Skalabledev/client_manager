#!/usr/bin/env bash
# One-time server setup for client-manager. Run ON THE VPS, as a user with
# sudo, from a checkout of this repository:
#
#   git clone git@github.com:Skalabledev/client_manager.git ~/client_manager-git
#   cd ~/client_manager-git && ./deploy/provision.sh
#
# (~/client_manager-git is the clone's name on the VPS as of 14 Nov 2026.)
#
# Safe to re-run: every step checks before it acts. It does NOT touch the two
# sites already on this box (skalable.fr on :3000, communication on :3001).
#
# What it does:
#   1. installs postgresql and apache2-utils (for htpasswd)
#   2. creates the client_manager role and the 8 per-infra databases
#   3. applies schema.sql + seed.sql, once
#   4. creates /srv/client-manager/{releases,shared}, and the two settings
#      files /etc/client-manager/env and web-env (root:ubuntu 0640) -- moving
#      the old /srv/client-manager/shared/{env,web-env} there on first run
#   5. installs both systemd units, the alert mails shared by every Skalable
#      app on the box (msmtp, the skalable-alert user and script, its units,
#      the daily checks and their timer, /etc/skalable/alerts.env), and the
#      nightly Postgres backup (its timer, unit, script, /etc/client-manager,
#      the shared /etc/skalable and /var/backups/client-manager)
#   6. installs the nginx site
#
# It deliberately does NOT run certbot: that needs DNS for the subdomain to
# already point here, which is not something this script can verify for you.
set -euo pipefail

DOMAIN="${DOMAIN:-clients.skalable.fr}"
REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
DB_USER="${DB_USER:-client_manager}"
APP_USER="${APP_USER:-ubuntu}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Written into the nginx config as root through sed: a hostname only.
if ! [[ "${DOMAIN}" =~ ^[a-z0-9.-]+$ ]]; then
  echo "DOMAIN must be a plain lower-case hostname, got: ${DOMAIN}" >&2
  exit 1
fi

# One database per Trust `psql` infra, named after the entity lowercased.
# These names are not a choice — they are what the generated code connects to.
DATABASES=(pipelinestage client contact tag clienttag timelineentry reminder appsetting)

# <INFRA_NAME>_DB_URL, upper-snake-cased from the infra name in
# client_manager.tr, paired with the database each one uses.
declare -A INFRA_DB=(
  [PIPELINE_STAGE_INFRA]=pipelinestage
  [CLIENT_INFRA]=client
  [CONTACT_INFRA]=contact
  [TAG_INFRA]=tag
  [CLIENT_TAG_INFRA]=clienttag
  [TIMELINE_ENTRY_INFRA]=timelineentry
  [REMINDER_INFRA]=reminder
  [APP_SETTING_INFRA]=appsetting
)

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m  %s\033[0m\n' "$*"; }
warn() { printf '\033[33m  %s\033[0m\n' "$*"; }

# Everything below runs as root from this checkout — the units, the backup
# script that runs as postgres every night, the sudoers rule. So install only
# what is committed, and say which commit: a stray edit in the checkout
# would otherwise be installed as root without anyone having reviewed it.
command -v git >/dev/null 2>&1 || { echo "git is required (to check ${REPO})" >&2; exit 1; }
# --show-toplevel, not just "inside some repository": a copy of deploy/
# dropped inside an unrelated checkout must not pass for this one.
if [ "$(git -C "${REPO}" rev-parse --show-toplevel 2>/dev/null)" != "$(cd "${REPO}" && pwd -P)" ] \
   || ! git -C "${REPO}" rev-parse --verify -q HEAD >/dev/null; then
  echo "${REPO} is not a git checkout — clone the repository and run this from it" >&2
  exit 1
fi
if ! git -C "${REPO}" diff --quiet HEAD --; then
  echo "${REPO} has uncommitted changes to tracked files:" >&2
  git -C "${REPO}" status --short --untracked-files=no >&2
  echo "Refusing to install them as root. Commit, stash or 'git checkout -- .' first." >&2
  exit 1
fi
printf '\033[1m==> installing from %s at %s\033[0m\n' "${REPO}" "$(git -C "${REPO}" rev-parse HEAD)"

# Whatever lands as root below is first copied into a directory only root can
# read (sudo mktemp -d: root, 0700) and installed from there. The copy is read
# with ${APP_USER}'s rights, never root's: the checkout is ${APP_USER}'s, and a
# root read would follow a link planted in it (deploy/x.service ->
# /etc/shadow). A link is refused outright. (Communication's provision.sh goes
# further and installs from the git objects of the checked commit; not done
# here yet.)
STAGE="$(sudo mktemp -d)"
trap 'sudo rm -rf -- "${STAGE}"' EXIT
# as_app <cmd...>: runs it as ${APP_USER}, never as root.
as_app() {
  if [ "$(id -un)" = "${APP_USER}" ]; then "$@"; else sudo -u "${APP_USER}" -- "$@"; fi
}
# stage <file under deploy/>: copies it into ${STAGE} under the same name.
stage() {
  local src="${REPO}/deploy/$1"
  if [ -L "${src}" ] || [ ! -f "${src}" ]; then
    echo "refusing to install deploy/$1: not a regular file (a link?)" >&2
    exit 1
  fi
  as_app cat -- "${src}" | sudo tee "${STAGE}/$1" >/dev/null
}
for f in client-manager-api.service client-manager-web.service \
         client-manager-backup.service client-manager-backup.timer \
         backup.sh nginx.conf \
         alert.sh checks.sh skalable-alert@.service skalable-alert-test.service \
         skalable-checks.service skalable-checks.timer; do
  stage "${f}"
done

step "1/6  Packages"
sudo apt-get update -qq
sudo apt-get install -y -qq postgresql apache2-utils curl >/dev/null
ok "postgresql $(psql --version | awk '{print $3}'), htpasswd present"

# msmtp sends the alert mails (section 11). msmtp alone: not msmtp-mta, which
# would take over /usr/sbin/sendmail. Noninteractive: the package asks whether
# to enable its AppArmor profile; the default (no) is what skalable-alert
# expects -- the profile would forbid its passwordeval.
sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  msmtp ca-certificates >/dev/null
ok "msmtp $(msmtp --version | awk 'NR==1 {print $3}')"
# An msmtp AppArmor profile in enforce mode (enabled at some point by
# dpkg-reconfigure, or shipped enforced by a later release) forbids the
# `printenv` msmtp's passwordeval runs: every alert would fail to log in.
if command -v aa-status >/dev/null 2>&1 \
   && sudo aa-status 2>/dev/null \
      | sed -n '/profiles are in enforce mode/,/profiles are in complain mode/p' \
      | grep -q msmtp; then
  warn "an msmtp AppArmor profile is in ENFORCE mode: it blocks the password"
  warn "lookup skalable-alert relies on, so no alert can be sent. Disable it:"
  warn "  sudo ln -sf /etc/apparmor.d/usr.bin.msmtp /etc/apparmor.d/disable/"
  warn "  sudo apparmor_parser -R /etc/apparmor.d/usr.bin.msmtp"
  warn "(or: sudo dpkg-reconfigure msmtp, and answer no), then re-run the test mail"
fi

# age encrypts the off-box copy of the backups (DEPLOYMENT.md section 7). It is
# in Ubuntu's universe component from 22.04 on; on a release or mirror without
# it, say so rather than fail the whole provision — it is only needed once an
# off-box destination is configured.
if command -v age >/dev/null 2>&1; then
  ok "age present"
elif apt-cache show age >/dev/null 2>&1; then
  sudo apt-get install -y -qq age >/dev/null
  ok "age installed"
else
  warn "no 'age' package in the configured apt sources — the off-box backup copy"
  warn "will refuse to run until age is installed (DEPLOYMENT.md section 7)"
fi

step "2/6  Database role and databases"
if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
  ok "role ${DB_USER} already exists (password left alone)"
  DB_PASS=""
else
  DB_PASS="$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)"
  sudo -u postgres psql -qc "CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}'"
  ok "created role ${DB_USER}"
fi

fresh=0
for db in "${DATABASES[@]}"; do
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'" | grep -q 1; then
    continue
  fi
  fresh=1
done

if [ "$fresh" -eq 1 ]; then
  step "3/6  Schema and seed data"
  # schema.sql issues its own CREATE DATABASE and \c, so it runs as the
  # superuser against the cluster rather than against one database.
  # Piped rather than -f: the postgres user cannot read a file under
  # /home/<user>, so opening it here and handing over stdin is what works
  # regardless of where this repository is checked out.
  sudo -u postgres psql -q -v ON_ERROR_STOP=1 < "${REPO}/dev-setup/schema.sql"
  sudo -u postgres psql -q -v ON_ERROR_STOP=1 < "${REPO}/dev-setup/seed.sql"
  for db in "${DATABASES[@]}"; do
    sudo -u postgres psql -q -d "$db" \
      -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO ${DB_USER}" \
      -c "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${DB_USER}" \
      -c "GRANT USAGE ON SCHEMA public TO ${DB_USER}"
  done
  ok "8 databases created, seeded and granted"
else
  step "3/6  Schema and seed data"
  warn "databases already exist — schema.sql NOT re-applied"
  warn "Trust generates no migrations: apply schema changes by hand (see DEPLOYMENT.md section 6)"
fi

step "4/6  Directory layout and environment"
sudo mkdir -p "${REMOTE_ROOT}/releases" "${REMOTE_ROOT}/shared"
sudo chown -R "${APP_USER}:${APP_USER}" "${REMOTE_ROOT}"

# The two settings files live in /etc/client-manager, root:ubuntu 0640, in a
# directory only root can write. systemd reads every EnvironmentFile as root,
# before it drops to User=ubuntu: under /srv (ubuntu's) either file could be
# swapped for a link to any root-only KEY=value file -- the off-box backup
# credentials -- and read back from the process environment. ubuntu still
# reads them; it cannot change what systemd reads. Edited with `sudoedit`, or
# the set-*.sh scripts for the dashboard's secrets.
ETC_DIR=/etc/client-manager
ENV_FILE="${ETC_DIR}/env"
WEB_ENV="${ETC_DIR}/web-env"
OLD_ENV="${REMOTE_ROOT}/shared/env"
OLD_WEB_ENV="${REMOTE_ROOT}/shared/web-env"
sudo install -d -m 755 -o root -g root "${ETC_DIR}"

# check_env <old> <new>: exits unless <new> is absent or a regular file, and,
# when <new> is absent and <old> exists, unless <old> is a plain file of
# ${APP_USER}'s with one name (stat does not follow links). Run on both pairs
# before either is copied, so a refusal leaves nothing half-moved.
check_env() {
  local old="$1" new="$2" kind
  if sudo test -L "${new}" || { sudo test -e "${new}" && ! sudo test -f "${new}"; }; then
    echo "refusing: ${new} exists and is not a regular file -- inspect it" >&2
    exit 1
  fi
  if ! sudo test -f "${new}" && { [ -e "${old}" ] || [ -L "${old}" ]; }; then
    kind="$(stat -c '%F:%U:%h' -- "${old}")"
    case "${kind}" in
      "regular file:${APP_USER}:1"|"regular empty file:${APP_USER}:1") ;;
      *) echo "refusing to migrate ${old}: ${kind} (expected a regular file owned by ${APP_USER}, one link)." >&2
         echo "Nothing moved, no unit installed. Inspect it (ls -la $(dirname "${old}")), restore a plain file, re-run." >&2
         exit 1 ;;
    esac
  fi
}
# adopt_env <old> <new>: succeeds when <new> is in place -- already there, or
# copied byte for byte from <old> (the first run since the move). Fails when
# neither exists, for the caller to write a fresh one. <old> is read with
# ${APP_USER}'s rights, never root's: a link swapped in after check_env must
# not turn this copy into the very leak it closes.
adopt_env() {
  local old="$1" new="$2"
  check_env "${old}" "${new}"
  if sudo test -f "${new}"; then
    ok "${new} already exists — left untouched"
    return 0
  fi
  if [ -e "${old}" ] || [ -L "${old}" ]; then
    as_app cat -- "${old}" | sudo tee "${STAGE}/adopt" >/dev/null
    sudo install -m 640 -o root -g "${APP_USER}" "${STAGE}/adopt" "${new}"
    as_app cat -- "${old}" | sudo cmp -s - "${new}" \
      || { echo "${old} changed while it was copied -- re-run" >&2; sudo rm -f -- "${new}"; exit 1; }
    ok "copied ${old} -> ${new}"
    return 0
  fi
  return 1
}
# retire_env <old> <new>: once every unit reads <new>, sets <old> aside under
# a name nothing reads. Not deleted -- it is the rollback -- and left
# ${APP_USER}'s: it holds nothing ${APP_USER} cannot read in <new> anyway.
retire_env() {
  local old="$1" new="$2" retired
  if [ -L "${old}" ]; then
    warn "${old} is a symbolic link. Nothing reads it any more; remove it: rm ${old}"
  elif [ -f "${old}" ]; then
    if ! as_app cat -- "${old}" | sudo cmp -s - "${new}"; then
      warn "${old} differs from ${new}, which is the one in use."
      warn "compare before deleting the old one: diff ${old}.migrated-* ${new}"
    fi
    retired="${old}.migrated-$(date -u +%Y%m%dT%H%M%SZ)"
    as_app mv -- "${old}" "${retired}"
    as_app chmod 600 -- "${retired}"
    ok "${old} retired as ${retired} — nothing reads it; delete it once the app is checked"
  fi
}

check_env "${OLD_ENV}" "${ENV_FILE}"
check_env "${OLD_WEB_ENV}" "${WEB_ENV}"
if ! adopt_env "${OLD_ENV}" "${ENV_FILE}"; then
  if [ -z "${DB_PASS}" ]; then
    # The role survived an earlier run but its password did not reach an env
    # file, so nothing can be using it. Rotate rather than dead-end.
    DB_PASS="$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)"
    sudo -u postgres psql -qc "ALTER ROLE ${DB_USER} PASSWORD '${DB_PASS}'"
    warn "role existed without an env file — password rotated"
  fi
  {
    echo "# Generated by deploy/provision.sh. Contains a database password —"
    echo "# never commit this file. Read by client-manager-api.service"
    echo "# (EnvironmentFile). root:${APP_USER} 0640: edit with sudoedit ${ENV_FILE}."
    for infra in "${!INFRA_DB[@]}"; do
      echo "${infra}_DB_URL=postgres://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${INFRA_DB[$infra]}"
    done
  } | sudo tee "${STAGE}/env" >/dev/null
  sudo install -m 640 -o root -g "${APP_USER}" "${STAGE}/env" "${ENV_FILE}"
  ok "wrote ${ENV_FILE} (root:${APP_USER} 0640)"
fi

# The dashboard authenticates on its own (src/proxy.ts + a signed session
# cookie), so these two are what stands in front of the client base. Kept in a
# separate file from the API's env: the dashboard needs no database password.
if ! adopt_env "${OLD_WEB_ENV}" "${WEB_ENV}"; then
  APP_PASS="${APP_PASSWORD:-}"
  if [ -z "$APP_PASS" ]; then
    # Nobody knows this one, which is the point: the site comes up locked and
    # deploy/set-password.sh is what opens it. Better than a default password
    # that survives because nobody got round to changing it.
    APP_PASS="$(openssl rand -base64 32)"
    warn "no APP_PASSWORD given — generated one nobody knows"
    warn "set your own with: ./deploy/set-password.sh"
  fi

  HASH="$(printf '%s' "$APP_PASS" | node "${REPO}/web/scripts/hash-password.mjs")"
  {
    echo "# Generated by deploy/provision.sh. Secrets — never commit. Read by"
    echo "# client-manager-web.service (EnvironmentFile). root:${APP_USER} 0640:"
    echo "# edit with sudoedit ${WEB_ENV}, or the deploy/set-*.sh scripts."
    echo "SESSION_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
    echo "APP_PASSWORD_HASH=${HASH}"
    echo ""
    echo "# Single sign-on with the Skalable portal (saas.skalable.fr)."
    echo "#"
    echo "# PORTAL_AUTH_SECRET must be byte-identical to the portal's"
    echo "# AUTH_SECRET — a signed session is worth nothing checked against the"
    echo "# wrong key. Left EMPTY, single sign-on stays off and the dashboard"
    echo "# behaves exactly as before, gated by its own login."
    echo "#"
    echo "# APP_ORIGIN is this site's public origin, used to build the URL the"
    echo "# portal returns visitors to. Configured rather than read off the"
    echo "# request: behind nginx the scheme is only a header, and an http://"
    echo "# return URL is refused by the portal's origin allowlist."
    echo "#"
    echo "# PORTAL_TOOL_ID is this dashboard's id in the portal's catalogue."
    echo "# It is what a per-user grant is checked against, so it has to match"
    echo "# the id in the portal's lib/tools.ts."
    echo "PORTAL_AUTH_SECRET="
    echo "PORTAL_LOGIN_URL=https://saas.skalable.fr/login"
    echo "PORTAL_TOOL_ID=clients"
    echo "APP_ORIGIN=https://${DOMAIN}"
    echo ""
    echo "# The contact@ mailbox behind the Messagerie screen, read over IMAP"
    echo "# and sent through SMTP. Left EMPTY, the screen explains what to set"
    echo "# and everything else works as before. deploy/set-mail.sh fills"
    echo "# these in without the password touching a shell history."
    echo "#"
    echo "# Hosts default to OVH (ssl0.ovh.net, IMAP 993 / SMTP 465). Other"
    echo "# knobs: MAIL_USER (login, if not the address), MAIL_FROM_NAME,"
    echo "# MAIL_IMAP_HOST/PORT/TLS, MAIL_SMTP_HOST/PORT/TLS."
    echo "MAIL_ADDRESS="
    echo "MAIL_PASSWORD="
    echo ""
    echo "# The assistant. A long-lived token from \`claude setup-token\`, so"
    echo "# the model is billed against the Claude subscription rather than an"
    echo "# API key. deploy/set-agent-token.sh fills it in without the token"
    echo "# touching a shell history. Left EMPTY, the Assistant screen says so"
    echo "# and everything else works as before."
    echo "#"
    echo "# Do NOT add ANTHROPIC_API_KEY next to it unless you mean to pay that"
    echo "# way: the CLI prefers a key over the token whenever one is present."
    echo "CLAUDE_CODE_OAUTH_TOKEN="
  } | sudo tee "${STAGE}/web-env" >/dev/null
  sudo install -m 640 -o root -g "${APP_USER}" "${STAGE}/web-env" "${WEB_ENV}"
  ok "wrote ${WEB_ENV} (root:${APP_USER} 0640)"
fi
# Re-asserted on every run, whoever touched them since.
sudo chown root:"${APP_USER}" "${ENV_FILE}" "${WEB_ENV}"
sudo chmod 640 "${ENV_FILE}" "${WEB_ENV}"

step "5/6  systemd units"
for unit in client-manager-api.service client-manager-web.service; do
  if sudo cmp -s "${STAGE}/${unit}" "/etc/systemd/system/${unit}"; then
    ok "${unit} unchanged"
  else
    sudo install -m 644 -o root -g root "${STAGE}/${unit}" "/etc/systemd/system/${unit}"
    changed_units="${changed_units:-} ${unit}"
    ok "${unit} installed"
  fi
done
sudo systemctl daemon-reload
sudo systemctl enable client-manager-api.service client-manager-web.service >/dev/null 2>&1
ok "units enabled (started by the first deploy)"
# A running service keeps its old unit -- and the old env file -- until
# restarted: restart the ones whose unit changed. A stopped one picks the new
# unit up on its next start.
for unit in ${changed_units:-}; do
  if sudo systemctl is-active --quiet "${unit}"; then
    sudo systemctl restart "${unit}"
    ok "restarted ${unit} (unit changed)"
  fi
done
# Both units now read /etc/client-manager: set the old files aside.
retire_env "${OLD_ENV}" "${ENV_FILE}"
retire_env "${OLD_WEB_ENV}" "${WEB_ENV}"

# The deploy restarts these two services over SSH without a TTY, so that one
# action needs to be password-free. Scoped to exactly these two units rather
# than granting blanket sudo. Validated BEFORE it lands: a file with a syntax
# error in sudoers.d breaks every sudo on the box.
#
# An existing file that differs is reported, not overwritten: it is either a
# deliberate hand edit or an older rule, and silently rewriting a file that
# grants root-run commands is the wrong default either way. The test runs
# through sudo because /etc/sudoers.d is 0750 root — a plain [ -f ] as
# ${APP_USER} is always false.
SUDOERS=/etc/sudoers.d/client-manager
# Built in ${STAGE} (root 0700), not a temp file ${APP_USER} could swap between
# the check and the install.
sudoers_tmp="${STAGE}/sudoers"
echo "${APP_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart client-manager-api.service, /usr/bin/systemctl restart client-manager-web.service" \
  | sudo tee "$sudoers_tmp" >/dev/null
if ! sudo test -f "$SUDOERS"; then
  sudo visudo -c -q -f "$sudoers_tmp"
  sudo install -m 440 -o root -g root "$sudoers_tmp" "$SUDOERS"
  sudo visudo -c -q
  ok "sudoers rule for the two restarts"
elif sudo cmp -s "$SUDOERS" "$sudoers_tmp"; then
  ok "sudoers rule for the two restarts already in place"
else
  warn "${SUDOERS} differs from the rule this script would write — left as is:"
  sudo diff -u "$SUDOERS" "$sudoers_tmp" | sed 's/^/    /' || true
  warn "review it; to take the expected rule, delete the file and re-run this script"
fi

# --- alert mails -------------------------------------------------------------
#
# Shared by every Skalable app on the box: this repository owns them, the
# Communication app's units use them (OnFailure=skalable-alert@%n.service, its
# LinkedIn check). Installed here and ONLY here, like the backup below. See
# DEPLOYMENT.md section 11.
#
#   skalable-alert                    system user the alert units run as; no
#                                     login, no home, owns nothing
#   /usr/local/sbin/skalable-alert    deploy/alert.sh -- root 0755
#   /usr/local/sbin/skalable-checks   deploy/checks.sh -- root 0755
#   /etc/skalable/alerts.env          recipient and SMTP login -- root 0600,
#                                     read by systemd for the alert units only
sudo install -d -m 755 -o root -g root /etc/skalable
if ! id skalable-alert >/dev/null 2>&1; then
  sudo useradd --system --user-group --no-create-home --home-dir /nonexistent \
    --shell /usr/sbin/nologin --comment "Skalable alert mails" skalable-alert
  ok "created system user skalable-alert"
fi

ALERTS_ENV=/etc/skalable/alerts.env
if sudo test -L "${ALERTS_ENV}" || { sudo test -e "${ALERTS_ENV}" && ! sudo test -f "${ALERTS_ENV}"; }; then
  echo "refusing: ${ALERTS_ENV} exists and is not a regular file -- inspect it" >&2
  exit 1
fi
# Never overwritten: it is edited by hand once created. Every key is there,
# empty: no recipient means alerts are logged, not mailed.
if sudo test -f "${ALERTS_ENV}"; then
  ok "${ALERTS_ENV} exists, left alone"
else
  sudo tee "${STAGE}/alerts.env" >/dev/null <<'ALERTSEOF'
# Alert mails of this box (skalable-alert): failed backups, certificates
# about to expire, backups that stopped running, LinkedIn accounts to
# reconnect. See DEPLOYMENT.md section 11 of the client_manager repository.
# Read by systemd (EnvironmentFile) for the alert units only, before they
# drop to the skalable-alert user: one KEY=value per line. Put the password
# between single quotes -- SMTP_PASSWORD='...' -- so that $, ", `, \, # and
# spaces are kept as they are; the only character it cannot contain is the
# single quote itself. root 0600, not in git. Edit with:
#   sudoedit /etc/skalable/alerts.env
# (to copy the contact@ password without printing it, open both files at
# once and copy from one editor buffer to the other:
#   sudoedit /etc/client-manager/web-env /etc/skalable/alerts.env)
# then send a test:
#   sudo systemctl start skalable-alert-test.service
#   journalctl -u skalable-alert-test -n 20 --no-pager
#
# ALERT_TO: where alerts go; several addresses comma-separated.
# EMPTY ALERT_TO = no mail at all: alerts are only written to the journal.
#
# ALERT_FROM, SMTP_USER, SMTP_PASSWORD: the mailbox that sends them. The
# simplest is the contact@ mailbox the CRM already uses: MAIL_ADDRESS from
# /etc/client-manager/web-env into ALERT_FROM and SMTP_USER, MAIL_PASSWORD
# into SMTP_PASSWORD. A mailbox made for this works the same. Keep
# ALERT_FROM equal to the login: OVH may refuse any other sender. Either of
# ALERT_FROM and SMTP_USER left empty takes the other's value.
#
# SMTP_HOST, SMTP_PORT: empty means ssl0.ovh.net and 465 (TLS from the first
# byte). Another port means STARTTLS, required.
ALERT_TO=
ALERT_FROM=
SMTP_USER=
SMTP_PASSWORD=
SMTP_HOST=
SMTP_PORT=
ALERTSEOF
  sudo install -m 600 -o root -g root "${STAGE}/alerts.env" "${ALERTS_ENV}"
  ok "wrote ${ALERTS_ENV} (no recipient yet: alerts are only logged)"
fi
# Re-asserted on every run, whoever touched it since.
sudo chown root:root "${ALERTS_ENV}"
sudo chmod 600 "${ALERTS_ENV}"

sudo install -m 755 -o root -g root "${STAGE}/alert.sh" /usr/local/sbin/skalable-alert
sudo install -m 755 -o root -g root "${STAGE}/checks.sh" /usr/local/sbin/skalable-checks
alert_units_changed=""
for unit in skalable-alert@.service skalable-alert-test.service \
            skalable-checks.service skalable-checks.timer; do
  if sudo cmp -s "${STAGE}/${unit}" "/etc/systemd/system/${unit}"; then
    ok "${unit} unchanged"
  else
    sudo install -m 644 -o root -g root "${STAGE}/${unit}" "/etc/systemd/system/${unit}"
    alert_units_changed="${alert_units_changed} ${unit}"
    ok "${unit} installed"
  fi
done
sudo systemctl daemon-reload
sudo systemctl enable --now skalable-checks.timer
# enable --now leaves a running timer on its old schedule.
case " ${alert_units_changed} " in
  *" skalable-checks.timer "*) sudo systemctl restart skalable-checks.timer ;;
esac
ok "daily checks enabled -- next run: $(systemctl show -p NextElapseUSecRealtime --value skalable-checks.timer)"
if ! sudo grep -qE '^ALERT_TO=[^[:space:]]' "${ALERTS_ENV}"; then
  warn "ALERT_TO is empty in ${ALERTS_ENV}: alerts go to the journal only."
  warn "Fill it in (sudoedit ${ALERTS_ENV}), then: sudo systemctl start skalable-alert-test.service"
fi

# --- nightly Postgres backup ------------------------------------------------
#
# Installed here and ONLY here: the deploy never installs units or scripts,
# because anything the deploy user could stage for root to install would make
# that user root. A change to any unit or to backup.sh lands when this script
# is re-run by hand (DEPLOYMENT.md section 7).
#
# Nothing below lives where ${APP_USER} can write (/srv/client-manager is
# theirs, chown -R'd above):
#   /var/backups/client-manager       the dumps — postgres 0700, files 0600
#   /etc/client-manager/backup-env    this app's settings — root 0600
#   /etc/skalable/                    shared by every Skalable app's backup
#                                     — root:root 0755
#   /etc/skalable/backup-remote.env   shared off-box settings — root 0600
#   /etc/skalable/backup-remote/      off-box tool config and keys —
#       root:skalable-backup 0750, files 0640, subfolders 0750: the backup
#       reads, cannot change
# The two env files are read by systemd itself (EnvironmentFile) as root,
# before it drops to postgres, so they need no group. skalable-backup has no
# member in /etc/group: the unit grants it for its run only. The
# communication backup uses the same /etc/skalable files and the same group,
# and its provision.sh sets them up the same way: either may run first.
sudo groupadd --system -f skalable-backup
sudo install -d -m 700 -o postgres -g postgres /var/backups/client-manager
sudo install -d -m 755 -o root -g root /etc/client-manager /etc/skalable
sudo install -d -m 750 -o root -g skalable-backup /etc/skalable/backup-remote
# find does not follow symlinks (-P), and -type d / -type f never match one:
# a link planted in there is neither chowned nor chmodded through.
sudo find /etc/skalable/backup-remote -mindepth 1 -type d \
  -exec chown root:skalable-backup {} + -exec chmod 750 {} +
sudo find /etc/skalable/backup-remote -mindepth 1 -type f \
  -exec chown root:skalable-backup {} + -exec chmod 640 {} +
ok "/var/backups/client-manager (postgres 0700), /etc/skalable/backup-remote (root:skalable-backup 0750)"

# Never overwritten: these are edited by hand once created. The shared one may
# also have been written by the communication provision first; its content is
# the same, word for word, in both repositories.
REMOTE_ENV=/etc/skalable/backup-remote.env
if sudo test -f "${REMOTE_ENV}"; then
  ok "${REMOTE_ENV} exists, left alone"
else
  sudo tee "${REMOTE_ENV}" >/dev/null <<'REMOTEEOF'
# Off-box copy of the nightly backups, shared by every Skalable app on this
# box (communication-backup, client-manager-backup). Each app then reads its
# own /etc/<app>/backup-env, which overrides anything here.
# Read by systemd (EnvironmentFile): one KEY=value per line, no quotes, no $.
# Not in git. See the DEPLOYMENT.md backup section of either repository.
#
# Only the off-box keys below belong here. BACKUP_KEEP, BACKUP_DIR and
# BACKUP_REMOTE_SUBDIR are per app: set them in /etc/<app>/backup-env only.
#
# EMPTY BACKUP_REMOTE = no off-box copy, and no error.
# Setting it REQUIRES BACKUP_AGE_RECIPIENT (an age public key, age1...): every
# copy is encrypted to it, and refused without it. Keep the private key OFF
# this server.
# Each app writes into its own folder under it: <BACKUP_REMOTE>/communication/,
# <BACKUP_REMOTE>/client-manager/.
# The credentials below can write AND delete in every app's folder: prefer a
# destination that keeps deleted or overwritten files (bucket versioning or
# object lock, rrsync -wo -no-del), or one key per app in /etc/<app>/backup-env.
#
# rclone: BACKUP_REMOTE=<remote>:<path>, e.g. b2:my-bucket/skalable
# rsync:  BACKUP_REMOTE=user@host:/path/skalable, BACKUP_TOOL=rsync, and
#         BACKUP_SSH=ssh -i /etc/skalable/backup-remote/id_ed25519 -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/skalable/backup-remote/known_hosts
BACKUP_REMOTE=
BACKUP_AGE_RECIPIENT=
BACKUP_TOOL=rclone
RCLONE_CONFIG=/etc/skalable/backup-remote/rclone.conf
REMOTEEOF
  ok "wrote ${REMOTE_ENV} (no off-box copy configured)"
fi

APP_ENV=/etc/client-manager/backup-env
if sudo test -f "${APP_ENV}"; then
  ok "${APP_ENV} exists, left alone"
else
  sudo tee "${APP_ENV}" >/dev/null <<'APPEOF'
# Read by client-manager-backup.service (systemd EnvironmentFile), AFTER
# /etc/skalable/backup-remote.env: anything set here wins over it.
# One KEY=value per line, no quotes, no $. Not in git; every value is
# optional. See DEPLOYMENT.md section 7.
#
# Dumps kept on this server, newest first.
BACKUP_KEEP=14
#
# This app's folder under BACKUP_REMOTE (one plain name).
#BACKUP_REMOTE_SUBDIR=client-manager
#
# To send this app somewhere else than the shared destination, set
# BACKUP_REMOTE (and BACKUP_AGE_RECIPIENT, BACKUP_TOOL...) here.
APPEOF
  ok "wrote ${APP_ENV}"
fi
# A backup-env written by an earlier revision of this script set the off-box
# keys itself, empty or pointing at the old /etc/client-manager/backup-remote/:
# being read last, they silently override the shared file.
masking="$(sudo grep -E '^(BACKUP_REMOTE|BACKUP_AGE_RECIPIENT|BACKUP_TOOL|RCLONE_CONFIG|BACKUP_SSH)=[[:space:]"]*$|/etc/client-manager/backup-remote' "${APP_ENV}" \
  | grep -v '^[[:space:]]*#' | cut -d= -f1 | sort -u | tr '\n' ' ' || true)"
if [ -n "${masking}" ]; then
  warn "${APP_ENV} sets ${masking}empty or to the old /etc/client-manager/backup-remote/:"
  warn "it overrides ${REMOTE_ENV} for this app. Delete those lines unless intended."
fi
# Re-asserted on every run, whoever touched them since.
sudo chown root:root "${REMOTE_ENV}" "${APP_ENV}"
sudo chmod 600 "${REMOTE_ENV}" "${APP_ENV}"

sudo install -m 755 -o root -g root "${STAGE}/backup.sh" /usr/local/sbin/client-manager-backup
sudo install -m 644 -o root -g root "${STAGE}/client-manager-backup.service" /etc/systemd/system/
sudo install -m 644 -o root -g root "${STAGE}/client-manager-backup.timer" /etc/systemd/system/
sudo systemctl daemon-reload
# Unlike the two services, the timer can start now: Postgres is already up.
# Restarted as well, so a changed schedule takes effect on a re-run.
sudo systemctl enable --now client-manager-backup.timer
sudo systemctl restart client-manager-backup.timer
ok "backup timer enabled — next run: $(systemctl show -p NextElapseUSecRealtime --value client-manager-backup.timer)"

step "6/6  Assistant and nginx"


# --- the assistant ----------------------------------------------------------
#
# Two things it needs that the release cannot carry: a writable directory (the
# web unit runs with ProtectHome=read-only, so the CLI's default ~/.claude is
# not available for credentials or session transcripts), and the `claude`
# binary itself — each turn is a `claude -p` subprocess, and nothing is
# bundled with the app.
AGENT_DIR="${REMOTE_ROOT}/shared/agent"
if [ -d "$AGENT_DIR" ]; then
  ok "agent config dir already exists"
else
  sudo mkdir -p "$AGENT_DIR"
  sudo chown "${APP_USER}:${APP_USER}" "$AGENT_DIR"
  sudo chmod 700 "$AGENT_DIR"
  ok "created ${AGENT_DIR} (0700)"
fi

if command -v claude >/dev/null 2>&1; then
  ok "claude CLI already installed ($(claude --version 2>/dev/null | head -1))"
else
  warn "claude CLI not installed — the Assistant screen will not work"
  warn "install it, then: sudo ln -s \"\$(command -v claude)\" /usr/local/bin/claude"
  warn "and authorise it with: ./deploy/set-agent-token.sh"
fi

# The old basic-auth file is obsolete now that the app authenticates itself.
if [ -f /etc/nginx/.htpasswd-client-manager ]; then
  sudo rm -f /etc/nginx/.htpasswd-client-manager
  ok "removed the obsolete basic-auth file"
fi

sudo sed "s/clients\.skalable\.fr/${DOMAIN}/g" "${STAGE}/nginx.conf" \
  | sudo tee /etc/nginx/sites-available/client-manager >/dev/null

if [ ! -L /etc/nginx/sites-enabled/client-manager ]; then
  warn "nginx site written but NOT enabled — it references a TLS certificate"
  warn "that does not exist yet, and enabling it now would break nginx reloads"
  warn "for the two live sites. Finish with:"
  echo
  echo "    # 1. point ${DOMAIN} at this server in DNS, then:"
  echo "    sudo ln -s /etc/nginx/sites-available/client-manager /etc/nginx/sites-enabled/"
  echo "    sudo certbot --nginx -d ${DOMAIN}"
  echo "    sudo nginx -t && sudo systemctl reload nginx"
else
  sudo nginx -t && sudo systemctl reload nginx && ok "nginx reloaded"
fi

step "Done"
echo "  Next: push to main (or run the Deploy workflow) to ship the first release."
