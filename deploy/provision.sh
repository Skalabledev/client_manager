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
#   5. installs both systemd units, and the nightly Postgres backup timer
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

step "1/6  Packages"
sudo apt-get update -qq
sudo apt-get install -y -qq postgresql apache2-utils curl >/dev/null
ok "postgresql $(psql --version | awk '{print $3}'), htpasswd present"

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

# Nightly dumps (client-manager-backup.service, run as postgres). Owned by
# postgres and 0700 so only it — and root — can read the client base and the
# roles' password hashes. Set after the chown -R above, which would otherwise
# hand them to ${APP_USER} on every re-run. backup-remote/ is where the
# off-box tool's config goes once a destination is chosen (DEPLOYMENT.md §7).
for dir in backups backup-remote; do
  sudo mkdir -p "${REMOTE_ROOT}/shared/${dir}"
  sudo chown -R postgres:postgres "${REMOTE_ROOT}/shared/${dir}"
  sudo chmod 700 "${REMOTE_ROOT}/shared/${dir}"
done
ok "shared/backups and shared/backup-remote (postgres, 0700)"

# Settings for the backup unit. Read by systemd as root, so root-owned 0600:
# once an off-box destination is set it may name credentials.
BACKUP_ENV="${REMOTE_ROOT}/shared/backup-env"
if sudo test -f "$BACKUP_ENV"; then
  ok "backup-env already exists — left untouched"
else
  {
    echo "# Read by client-manager-backup.service (systemd EnvironmentFile)."
    echo "# Not in git. Every value is optional; see DEPLOYMENT.md section 7."
    echo "#"
    echo "# Dumps kept on this server, newest first."
    echo "BACKUP_KEEP=14"
    echo "#"
    echo "# Off-box copy of each new dump. EMPTY = no copy, and no error."
    echo "# rclone: BACKUP_REMOTE=<remote>:<path>, with RCLONE_CONFIG below."
    echo "# rsync:  BACKUP_REMOTE=user@host:/path, BACKUP_TOOL=rsync, and"
    echo "#         BACKUP_SSH=ssh -i ${REMOTE_ROOT}/shared/backup-remote/id_ed25519 -o BatchMode=yes -o UserKnownHostsFile=${REMOTE_ROOT}/shared/backup-remote/known_hosts"
    echo "BACKUP_REMOTE="
    echo "BACKUP_TOOL=rclone"
    echo "RCLONE_CONFIG=${REMOTE_ROOT}/shared/backup-remote/rclone.conf"
  } | sudo tee "$BACKUP_ENV" >/dev/null
  sudo chown root:root "$BACKUP_ENV"
  sudo chmod 600 "$BACKUP_ENV"
  ok "wrote backup-env (root, 0600, no off-box copy configured)"
fi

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
sudo install -m 644 -o root -g root "${REPO}/deploy/client-manager-backup.service" /etc/systemd/system/
sudo install -m 644 -o root -g root "${REPO}/deploy/client-manager-backup.timer" /etc/systemd/system/
# Root-owned outside /srv, so what runs as postgres every night is only ever
# replaced through the install rule below, not by editing a file in place.
sudo install -m 755 -o root -g root "${REPO}/deploy/backup.sh" /usr/local/sbin/client-manager-backup
sudo systemctl daemon-reload
sudo systemctl enable client-manager-api.service client-manager-web.service >/dev/null 2>&1
ok "units installed and enabled (not started — there is no release yet)"
# Unlike the two services, the timer can start now: Postgres is already up.
sudo systemctl enable --now client-manager-backup.timer >/dev/null 2>&1
ok "backup timer enabled ($(systemctl show -p NextElapseUSecRealtime --value client-manager-backup.timer 2>/dev/null || echo 'next run unknown'))"

# The deploy runs over SSH without a TTY, so what it does with sudo has to be
# password-free: restart the two services, and install the systemd units and
# backup script that ship with each release (remote-deploy.sh). Scoped to
# exactly those commands rather than granting blanket sudo. Every argument is
# spelled out — sudo 1.9.10+ rejects wildcards in command arguments — and must
# match remote-deploy.sh's invocations byte for byte. Rewritten on every run
# (same content each time), so a box provisioned before a rule was added
# picks it up; validated BEFORE it lands, since a broken file in sudoers.d
# breaks every sudo on the box.
SUDOERS=/etc/sudoers.d/client-manager
UNITS_DIR="${REMOTE_ROOT}/units"
install_rules=""
for unit in client-manager-api.service client-manager-web.service client-manager-backup.service client-manager-backup.timer; do
  install_rules="${install_rules}, /usr/bin/install -m 644 -o root -g root ${UNITS_DIR}/${unit} /etc/systemd/system/${unit}"
done
install_rules="${install_rules}, /usr/bin/install -m 755 -o root -g root ${UNITS_DIR}/backup.sh /usr/local/sbin/client-manager-backup"
sudoers_tmp="$(mktemp)"
cat > "$sudoers_tmp" <<SUDOEOF
${APP_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart client-manager-api.service, /usr/bin/systemctl restart client-manager-web.service
${APP_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl daemon-reload, /usr/bin/systemctl enable --now client-manager-backup.timer, /usr/bin/systemctl restart client-manager-backup.timer
${APP_USER} ALL=(root) NOPASSWD: ${install_rules#, }
SUDOEOF
sudo visudo -c -q -f "$sudoers_tmp"
sudo install -m 440 -o root -g root "$sudoers_tmp" "$SUDOERS"
rm -f "$sudoers_tmp"
sudo visudo -c -q
ok "sudoers rule for the restarts and the unit installs"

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
