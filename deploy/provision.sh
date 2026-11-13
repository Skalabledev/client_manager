#!/usr/bin/env bash
# One-time server setup for client-manager. Run ON THE VPS, as a user with
# sudo, from a checkout of this repository:
#
#   git clone git@github.com:Skalabledev/client_manager.git ~/client_manager
#   cd ~/client_manager && ./deploy/provision.sh
#
# Safe to re-run: every step checks before it acts. It does NOT touch the two
# sites already on this box (skalable.fr on :3000, communication on :3001).
#
# What it does:
#   1. installs postgresql and apache2-utils (for htpasswd)
#   2. creates the client_manager role and the 8 per-infra databases
#   3. applies schema.sql + seed.sql, once
#   4. creates /srv/client-manager/{releases,shared} and shared/env
#   5. installs both systemd units, and the nightly Postgres backup (its
#      timer, unit, script, /etc/client-manager, the shared /etc/skalable and
#      /var/backups/client-manager)
#   6. installs the nginx site and the basic-auth password file
#
# It deliberately does NOT run certbot: that needs DNS for the subdomain to
# already point here, which is not something this script can verify for you.
set -euo pipefail

DOMAIN="${DOMAIN:-clients.skalable.fr}"
REMOTE_ROOT="${REMOTE_ROOT:-/srv/client-manager}"
DB_USER="${DB_USER:-client_manager}"
APP_USER="${APP_USER:-ubuntu}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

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
# what is committed, and say which commit: a stray edit in ~/client_manager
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

step "1/6  Packages"
sudo apt-get update -qq
sudo apt-get install -y -qq postgresql apache2-utils curl >/dev/null
ok "postgresql $(psql --version | awk '{print $3}'), htpasswd present"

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

if [ -f "${REMOTE_ROOT}/shared/env" ]; then
  ok "shared/env already exists — left untouched"
else
  if [ -z "${DB_PASS}" ]; then
    # The role survived an earlier run but its password did not reach an env
    # file, so nothing can be using it. Rotate rather than dead-end.
    DB_PASS="$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)"
    sudo -u postgres psql -qc "ALTER ROLE ${DB_USER} PASSWORD '${DB_PASS}'"
    warn "role existed without an env file — password rotated"
  fi
  {
    echo "# Generated by deploy/provision.sh. Contains a database password —"
    echo "# never commit this file."
    for infra in "${!INFRA_DB[@]}"; do
      echo "${infra}_DB_URL=postgres://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${INFRA_DB[$infra]}"
    done
  } | sudo tee "${REMOTE_ROOT}/shared/env" >/dev/null
  sudo chown "${APP_USER}:${APP_USER}" "${REMOTE_ROOT}/shared/env"
  sudo chmod 600 "${REMOTE_ROOT}/shared/env"
  ok "wrote shared/env (0600)"
fi

step "5/6  systemd units"
sudo cp "${REPO}/deploy/client-manager-api.service" /etc/systemd/system/
sudo cp "${REPO}/deploy/client-manager-web.service" /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable client-manager-api.service client-manager-web.service >/dev/null 2>&1
ok "units installed and enabled (not started — there is no release yet)"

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
sudoers_tmp="$(mktemp)"
echo "${APP_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart client-manager-api.service, /usr/bin/systemctl restart client-manager-web.service" \
  > "$sudoers_tmp"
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
rm -f "$sudoers_tmp"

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

sudo install -m 755 -o root -g root "${REPO}/deploy/backup.sh" /usr/local/sbin/client-manager-backup
sudo install -m 644 -o root -g root "${REPO}/deploy/client-manager-backup.service" /etc/systemd/system/
sudo install -m 644 -o root -g root "${REPO}/deploy/client-manager-backup.timer" /etc/systemd/system/
sudo systemctl daemon-reload
# Unlike the two services, the timer can start now: Postgres is already up.
# Restarted as well, so a changed schedule takes effect on a re-run.
sudo systemctl enable --now client-manager-backup.timer
sudo systemctl restart client-manager-backup.timer
ok "backup timer enabled — next run: $(systemctl show -p NextElapseUSecRealtime --value client-manager-backup.timer)"

step "6/6  Dashboard secrets and nginx"

# The dashboard authenticates on its own (src/proxy.ts + a signed session
# cookie), so these two are what stands in front of the client base. Kept in a
# separate file from the API's env: the dashboard needs no database password.
WEB_ENV="${REMOTE_ROOT}/shared/web-env"
if [ -f "$WEB_ENV" ]; then
  ok "web-env already exists — left untouched"
else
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
    echo "# Generated by deploy/provision.sh. Secrets — never commit."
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
  } | sudo tee "$WEB_ENV" >/dev/null
  sudo chown "${APP_USER}:${APP_USER}" "$WEB_ENV"
  sudo chmod 600 "$WEB_ENV"
  ok "wrote web-env (0600)"
fi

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

sudo sed "s/clients\.skalable\.fr/${DOMAIN}/g" "${REPO}/deploy/nginx.conf" \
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
