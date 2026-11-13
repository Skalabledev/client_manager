# Deployment

`clients.skalable.fr` → nginx (basic auth, TLS) → Next.js dashboard on
`127.0.0.1:3011` → `/api/*` → Trust-generated API on `127.0.0.1:3010` →
Postgres on `127.0.0.1:5432`.

Deploys run from `.github/workflows/deploy.yml` on every push to `main` that
touches `client_manager.tr`, `web/`, or `deploy/`. The workflow builds both
halves, rsyncs a finished release to `/srv/client-manager/releases/<sha>`,
swaps the `current` symlink, restarts, health-checks, and rolls back if either
service fails its check.

That layout deliberately mirrors `/srv/communication` on the same box.

---

## 0. Current state

**Live at https://clients.skalable.fr** — everything in sections 1–2 is done.

| | |
|---|---|
| DNS | `clients.skalable.fr` → `51.68.220.148` |
| TLS | Let's Encrypt, expires 8 Dec 2026, `certbot.timer` active |
| nginx | site enabled, HTTP→HTTPS, HSTS, `noindex` |
| Postgres | 18.6, 8 databases seeded |
| Services | `client-manager-api` :3010, `client-manager-web` :3011 |
| Deploy workflow | green; push to `main` ships a release |

**Two things left for you: set the dashboard password, and connect the
mailbox (section 8).**

```bash
ssh ubuntu@51.68.220.148
cd ~/client_manager && ./deploy/set-password.sh
```

The current password is a random string nobody knows — deliberately, so it
never passed through a chat log or a shell history. The site is up and the
gate is shut; that script is what opens it. It prompts rather than taking an
argument, so the password stays out of shell history, and it restarts the
dashboard for you.

### Certificate renewal

Renewal uses the webroot at `/var/www/certbot`, and the `:80` block serves
`/.well-known/acme-challenge/` before the HTTPS redirect and outside the auth
gate. That path was tested end to end after the site went live — an ACME probe
fetched over plain HTTP returned 200 — so the automatic renewal in ~60 days
has a working route. If you ever rewrite the `:80` block, keep that location
ahead of the `return 301`, or renewal fails silently until the certificate
expires.

## 1. The server it lands on

`51.68.220.148` already runs two live sites. Nothing here touches them:

| | port | |
|---|---|---|
| `skalable-web.service` | 3000 | existing |
| `communication-web.service` | 3001 | existing |
| `client-manager-api.service` | **3010** | new |
| `client-manager-web.service` | **3011** | new |

Both new services bind to `127.0.0.1` only. The API is never reachable from
outside the box.

## 2. One-time setup

### a. GitHub secrets and variables

Repository **variables** (Settings → Secrets and variables → Actions → Variables):

| Name | Value |
|---|---|
| `DEPLOY_HOST` | `51.68.220.148` |
| `DEPLOY_USER` | `ubuntu` |

Repository **secrets**:

| Name | What it is |
|---|---|
| `GH_BUILD_TOKEN` | Read access to `trust-env/trust`, `BH-World/common`, `BH-World/auth` |
| `DEPLOY_SSH_KEY` | Private key whose public half is in `~ubuntu/.ssh/authorized_keys` |
| `DEPLOY_KNOWN_HOSTS` | The server's host key, pinned |

**`GH_BUILD_TOKEN` must be a token, not a deploy key.** GitHub refuses to
register the same deploy key on more than one repository. Only the two
BH-World crates are private — `trust-env/trust` is public and needs no
credential.

The token currently stored is the `gh` CLI's own OAuth token, which carries
full `repo` scope across every repository the account can see. That was the
quickest way to a working pipeline, but it is broader than this build needs.
Worth replacing with a fine-grained PAT limited to *Contents: read* on
`BH-World/common` and `BH-World/auth` — and note the CLI token is revoked
whenever `gh auth logout` runs, which would break deploys with no obvious
cause.

Generate the deploy key and pin the host key:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/client-manager-deploy -C "client-manager deploy" -N ""
ssh-copy-id -i ~/.ssh/client-manager-deploy.pub ubuntu@51.68.220.148

cat ~/.ssh/client-manager-deploy   # -> DEPLOY_SSH_KEY (the whole file, including the BEGIN/END lines)
ssh-keyscan -t ed25519 51.68.220.148   # -> DEPLOY_KNOWN_HOSTS
```

### b. On the server

```bash
git clone git@github.com:Skalabledev/client_manager.git ~/client_manager
cd ~/client_manager
./deploy/provision.sh
```

It installs Postgres, creates the eight databases from `dev-setup/schema.sql`,
seeds the pipeline stages, writes `/srv/client-manager/shared/env` with a
generated database password, installs both systemd units and the nightly
backup timer (section 7), adds a narrowly scoped sudoers rule for what the
deploy does with sudo (the two restarts, installing the units that ship with
each release), and prompts for the basic-auth username and password.

It stops short of enabling the nginx site, because the site references a TLS
certificate that does not exist yet and enabling it early would break `nginx
-t` — and therefore reloads — for the two sites already serving traffic.
Finish by hand once DNS for the subdomain points at the box:

```bash
sudo ln -s /etc/nginx/sites-available/client-manager /etc/nginx/sites-enabled/
sudo certbot --nginx -d clients.skalable.fr
sudo nginx -t && sudo systemctl reload nginx
```

Using a different subdomain: `DOMAIN=crm.skalable.fr ./deploy/provision.sh`.

### c. First deploy

Push to `main`, or run the **Deploy** workflow manually from the Actions tab.

## 3. Access control

Authentication lives in the app: `web/src/proxy.ts` gates every route before
it renders, against a signed session cookie. There is no nginx basic auth —
the browser's native credential dialog was replaced by a real login page at
`/login`.

What that gate covers, and why it has to:

- Every page redirects to `/login` when unauthenticated.
- **`/api/*` too.** `next.config.ts` rewrites that prefix to the Trust API,
  which has no authentication of its own, and proxy runs *before* rewrites.
  If you ever add an nginx `location` that reaches the API directly, you have
  bypassed the only gate there is.

Mechanics:

| | |
|---|---|
| Password | scrypt, in `APP_PASSWORD_HASH`, compared in constant time |
| Session | HMAC-signed cookie, httpOnly, `sameSite=lax`, `secure`, 30 days |
| Brute force | 10 attempts per IP per 15 minutes, plus a 400ms pad on failure |
| Secrets | `/srv/client-manager/shared/web-env`, mode 0600 |

Rotating `SESSION_SECRET` invalidates every outstanding session at once.

The hash uses `:` as its separator rather than the conventional `$`, because
the value passes through a systemd `EnvironmentFile` and a `.env`, and `$` is
read there as variable interpolation — which truncates the hash and makes
every correct password fail.

### The portal, and "Continuer avec Google"

The normal way in is the Skalable portal (saas.skalable.fr): anonymous
visitors are sent there, and the proxy accepts the session it mints when
`PORTAL_AUTH_SECRET` matches the portal's `AUTH_SECRET`. The local `/login`
is the break-glass.

That page also offers **Continuer avec Google** — but only when
`PORTAL_AUTH_SECRET` and `APP_ORIGIN` are both set. The button does not run an
OAuth flow here: it links straight to the portal's `/auth/google`, aimed back
at this site, and what returns is the portal's own session — with the same
tool grants a password sign-in there would carry. So the Google client, its
secret and the "which Google account is which user" mapping all live on the
portal (`saas_portal`, README "Sign in with Google"), and this app holds
nothing Google-related. Without those two variables the resulting cookie would not be
accepted here, or the return URL would fail the portal's origin allowlist, so
the button is simply not rendered rather than offered and broken.

### The password is still one shared password

There is no per-user identity, no audit trail, and no way to revoke one
person's access without changing everyone's. That is proportionate for a
single-operator back office holding your own client list; it would not be for
a team. The Google path is the one that names a person; Trust can generate
real per-route authorization (`auth {}` against a permission table) when the
day comes to act on that.

## 4. Rollback

Automatic on a failed health check. By hand:

```bash
ls -1dt /srv/client-manager/releases/*/     # newest first
ln -sfn /srv/client-manager/releases/<sha> /srv/client-manager/current
sudo systemctl restart client-manager-api client-manager-web
```

The last five releases are kept.

## 5. Operating it

```bash
systemctl status client-manager-api client-manager-web
journalctl -u client-manager-api -f
journalctl -u client-manager-web -f

curl -s 'http://127.0.0.1:3010/pipeline-stages?limit=5&offset=0'   # API, on the box
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3011/    # dashboard, on the box
```

Database:

```bash
sudo -u postgres psql -d client -c 'SELECT count(*) FROM clients;'
```

## 6. Schema changes

**Trust generates no migrations.** `dev-setup/schema.sql` is applied once, by
`provision.sh`, and never re-run — re-running it would fail on the existing
`CREATE DATABASE` statements, and it has no `ALTER` path anyway.

So a field added to `client_manager.tr` will deploy an API that queries a
column the table does not have, and every route touching that entity starts
returning 500. Apply the change to the live database *before* merging:

```bash
sudo -u postgres psql -d client -c 'ALTER TABLE clients ADD COLUMN foo TEXT NOT NULL DEFAULT '"''"';'
```

Then update `dev-setup/schema.sql` in the same commit, so a future provision of
a fresh box produces the same shape.

## 7. Backups

**Automated, nightly, on the server only.** The dumps are still on the same
VPS as the database they protect: a lost or compromised box takes both. The
off-box copy is built in but **off** until a destination is chosen — that
choice is a pending follow-up, not done.

### How it works

| | |
|---|---|
| Timer | `client-manager-backup.timer` — every night at 03:15 (server time) + up to 15 min jitter, `Persistent=true` so a night missed by downtime runs at the next boot |
| Job | `client-manager-backup.service`, `Type=oneshot`, runs `/usr/local/sbin/client-manager-backup` (= `deploy/backup.sh`) |
| Runs as | `postgres` — see below |
| Dump | `pg_dumpall --clean --if-exists \| gzip`: the **whole cluster**, i.e. the eight CRM databases, the roles (with password hashes), and anything else on it — `saas_portal` included |
| Files | `/srv/client-manager/shared/backups/client-manager-<UTC timestamp>.sql.gz`, mode 0600, directory `postgres:postgres` 0700 |
| Retention | newest **14** kept (`BACKUP_KEEP` in `shared/backup-env`) |
| Settings | `/srv/client-manager/shared/backup-env`, root 0600, not in git, optional |

A run writes to a hidden `.partial` file, checks it (`gzip -t`, plus
pg_dumpall's "dump complete" footer, which a dump that stopped part-way
lacks), fsyncs it, and only then renames it into place. `pipefail` means a
failed `pg_dumpall` fails the run even though `gzip` succeeded. Any failure
exits non-zero, so it shows in `systemctl status` / `--failed` and the reason
is in the journal; a failed run never rotates out a good dump.

Why `postgres`: `pg_dumpall` needs a superuser to read the role password
hashes — without them, a restore leaves `client_manager` unable to log in with
the password in `shared/env`. `postgres` gets in by peer authentication over
the local socket, so no database password is stored for the backup, and
nothing runs as root. The unit is sandboxed (`ProtectSystem=strict`, writes
only to `shared/backups` and `shared/backup-remote`).

The units and the script ship with every release, like the communication
app's timers: `remote-deploy.sh` installs whichever differ from what is live.
`provision.sh` installs them the first time and creates the directories.

### Run one now, check it

```bash
sudo systemctl start client-manager-backup.service      # blocks until done
systemctl status client-manager-backup.service          # last run: success or the error
journalctl -u client-manager-backup.service -n 50 --no-pager
systemctl list-timers client-manager-backup.timer       # next and last run
sudo ls -lh /srv/client-manager/shared/backups/
```

### Restore

A dump restores the **whole cluster**: `--clean` drops and recreates every
database in it, the portal's `saas_portal` too. So everything that holds a
connection stops first — a `DROP DATABASE` refuses while anyone is connected.

```bash
# 0. Pick the dump. Take a fresh one first, in case you need to undo this.
sudo systemctl start client-manager-backup.service
sudo ls -1t /srv/client-manager/shared/backups/
DUMP=/srv/client-manager/shared/backups/client-manager-<stamp>.sql.gz
sudo -u postgres gzip -t "$DUMP"

# 1. Stop everything that talks to Postgres.
sudo systemctl stop client-manager-web client-manager-api saas-web

# 2. Replay it. Connect to the `postgres` maintenance database: the dump drops
#    and recreates the others. No ON_ERROR_STOP on purpose — the dump issues
#    `DROP ROLE postgres` / `CREATE ROLE postgres`, which fail harmlessly
#    while connected as postgres. pipefail so an unreadable or corrupt file
#    fails the command instead of feeding psql nothing and exiting 0.
sudo -u postgres bash -c "set -o pipefail; gunzip -c '$DUMP' | psql -X -q -d postgres" 2>&1 | tee /tmp/restore.log
grep -i error /tmp/restore.log
#    Expect exactly two lines, both about role postgres:
#      ERROR:  current user cannot be dropped
#      ERROR:  role "postgres" already exists
#    Anything else: stop and read the log before restarting the services.

# 3. Restart and smoke-test.
sudo systemctl start client-manager-api client-manager-web saas-web
curl -s 'http://127.0.0.1:3010/pipeline-stages?limit=1&offset=0'
sudo -u postgres psql -d client -c 'SELECT count(*) FROM clients;'
```

Then open https://clients.skalable.fr and check a client you know.

Restoring only the CRM, leaving `saas_portal` as it is, is not a one-liner
with a cluster dump. Restore it into a scratch cluster (e.g. the dev
`docker-compose.yml`), then `pg_dump -d <db>` the databases you need from
there into the live one.

The round trip (dump with the script → restore into an empty cluster →
identical databases, roles, password hashes and row checksums) was tested
against Postgres 16 in a container; the dump alone against 17.12, whose
`\restrict` lines precede the footer the script checks. It has not been run
on the VPS (Postgres 18): do one restore drill there, into a scratch cluster,
before relying on it.

### Off-box copy (off by default)

After a successful local dump the script copies the **new file only** to
`BACKUP_REMOTE`, if set. Empty or absent: no copy, no error. Set but the copy
fails: the unit fails (visible as above) and the local dump is kept. It never
deletes anything at the destination — retention there is the destination's
own (bucket lifecycle rule, or a cron on the other host). No credential lives
in the repository: they go in `shared/backup-env` (root 0600) and
`shared/backup-remote/` (postgres 0700), both created by `provision.sh`.

With **rclone** (S3, Backblaze B2, an SFTP box, …):

```bash
sudo apt-get install -y rclone
# Write the remote's config where the unit can read it — as postgres, so
# rclone can also refresh tokens in it.
sudo -u postgres rclone config --config /srv/client-manager/shared/backup-remote/rclone.conf
sudoedit /srv/client-manager/shared/backup-env
#   BACKUP_REMOTE=<remote-name>:<bucket-or-path>/client-manager
#   BACKUP_TOOL=rclone
#   RCLONE_CONFIG=/srv/client-manager/shared/backup-remote/rclone.conf
sudo systemctl start client-manager-backup.service && journalctl -u client-manager-backup.service -n 20 --no-pager
```

With **rsync over SSH** to another host:

```bash
sudo -u postgres ssh-keygen -t ed25519 -N '' -f /srv/client-manager/shared/backup-remote/id_ed25519
ssh-keyscan -t ed25519 <host> | sudo -u postgres tee /srv/client-manager/shared/backup-remote/known_hosts
# put id_ed25519.pub in the target account's authorized_keys (ideally a
# dedicated account, restricted to that directory, e.g. with rrsync)
sudoedit /srv/client-manager/shared/backup-env
#   BACKUP_REMOTE=backup@<host>:/backups/client-manager
#   BACKUP_TOOL=rsync
#   BACKUP_SSH=ssh -i /srv/client-manager/shared/backup-remote/id_ed25519 -o BatchMode=yes -o UserKnownHostsFile=/srv/client-manager/shared/backup-remote/known_hosts
sudo systemctl start client-manager-backup.service && journalctl -u client-manager-backup.service -n 20 --no-pager
```

`backup-env` is a systemd `EnvironmentFile`: one `KEY=value` per line, no
`export`, no shell expansion.

## 8. The mailbox

The **Messagerie** screen reads and sends `contact@skalable.fr` over IMAP and
SMTP. The dashboard needs the mailbox password for that, and nothing else —
it does not need to know anything about OVH beyond the defaults baked into
`web/src/lib/mail.ts` (`ssl0.ovh.net`, IMAP 993, SMTP 465, TLS from the first
byte).

```bash
ssh ubuntu@51.68.220.148
cd ~/client_manager && ./deploy/set-mail.sh
```

It prompts for the password (so it never enters a shell history), writes
`MAIL_ADDRESS` and `MAIL_PASSWORD` into `/srv/client-manager/shared/web-env`,
and restarts the dashboard. Open `/messagerie` afterwards: it either shows the
inbox or says exactly what the server refused.

Until that is done the screen shows a "non configurée" notice and the rest of
the dashboard is unaffected — `provision.sh` writes the two variables empty.

| Variable | Default | |
|---|---|---|
| `MAIL_ADDRESS` | — | the mailbox, also the `From:` |
| `MAIL_PASSWORD` | — | its password |
| `MAIL_USER` | `MAIL_ADDRESS` | login, if the host wants something other than the address |
| `MAIL_FROM_NAME` | `Skalable` | display name on outgoing mail |
| `MAIL_IMAP_HOST` / `MAIL_IMAP_PORT` | `ssl0.ovh.net` / `993` | |
| `MAIL_SMTP_HOST` / `MAIL_SMTP_PORT` | `ssl0.ovh.net` / `465` | |
| `MAIL_IMAP_TLS` / `MAIL_SMTP_TLS` | `1` | `0` for a plain connection (STARTTLS if offered) — a local relay, never OVH |

Two things to keep in mind:

- The password goes through a systemd `EnvironmentFile`, where `$`, quotes
  and backslashes do not survive intact (the same reason the password hash
  uses `:` as a separator). `set-mail.sh` refuses such a password; change it
  at OVH rather than trying to escape it.
- Outbound TCP to OVH on 993 and 465 has to be allowed from the box. The
  service's `RestrictAddressFamilies=AF_INET AF_INET6` permits it; a host
  firewall that blocks egress would show up as « La boîte mail ne répond
  pas » with a timeout.
- Before handing a mail to SMTP, the dashboard checks that every recipient
  domain has an MX (or, failing that, an A/AAAA) record, and refuses with
  « Le domaine « … » n'existe pas ou ne reçoit pas de courrier » when it has
  none. That catches a guessed `contact@<slug>.fr` before OVH bounces it
  with `450 4.1.2 Domain not found`. The check uses the box's resolver; if
  DNS does not answer at all it logs `mailbox: DNS did not answer for …` and
  lets the send through rather than blocking on a resolver hiccup.

The mailbox is not backed up by section 7 — it lives at OVH, not in Postgres.


---

## 9. The assistant

The **Assistant** screen is a chat that reads and writes the CRM through
tools. Each turn is a `claude -p` subprocess — the same binary the CLI is —
which is what makes the subscription pay for it instead of an API key.

Three things have to be true on the box, and `provision.sh` only arranges two
of them.

### a. The `claude` binary

Nothing is bundled with the app. The server needs Claude Code installed, once:

```bash
ssh ubuntu@51.68.220.148
curl -fsSL https://claude.ai/install.sh | bash
sudo ln -sf "$(command -v claude)" /usr/local/bin/claude
```

`/usr/local/bin/claude` is the path the unit passes as `CLAUDE_CLI_PATH`.
Point it elsewhere by editing that line. The same goes for a development
machine: `pnpm dev` finds `claude` on `PATH`, or wherever `CLAUDE_CLI_PATH`
says.

### b. A writable directory

The web unit runs with `ProtectHome=read-only`, so the CLI's default
`~/.claude` is not writable — and it needs somewhere to keep both credentials
and the session transcript that a follow-up message resumes from. The unit
sets `CLAUDE_CONFIG_DIR=/srv/client-manager/shared/agent` and grants it with
`ReadWritePaths=`; `provision.sh` creates it 0700.

Forgetting this does not fail loudly. The first message works and every
follow-up starts a fresh conversation, because there is no transcript to
resume.

### c. The token

```bash
claude setup-token          # on your laptop — needs a browser
ssh ubuntu@51.68.220.148
cd ~/client_manager && ./deploy/set-agent-token.sh
```

It prompts for the token (so it never enters a shell history), writes
`CLAUDE_CODE_OAUTH_TOKEN` into `/srv/client-manager/shared/web-env`, and
restarts the dashboard. Until it is set, `/assistant` answers « Assistant non
configuré » and the rest of the dashboard is unaffected.

| Variable | Default | |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | — | the subscription token from `claude setup-token` |
| `CLAUDE_CLI_PATH` | `/usr/local/bin/claude` (unit) / `claude` on PATH | the binary to spawn |
| `CLAUDE_CONFIG_DIR` | `/srv/client-manager/shared/agent` | set in the unit |
| `API_ORIGIN` | `http://127.0.0.1:3010` | set in the unit — the tools call Trust server-side, where the `/api/*` rewrite does not apply |
| `AGENT_SELF_ORIGIN` | `http://127.0.0.1:$PORT` | where the subprocess reaches `/agent/mcp`; the default is right unless the dashboard listens elsewhere |

Things to keep in mind:

- **`ANTHROPIC_API_KEY` beats the token.** In print mode the CLI uses an API
  key whenever one is present, so a stray key in `web-env` silently bills the
  wrong account. `set-agent-token.sh` refuses to run while one is set, and
  `web/src/lib/agent/config.ts` builds the subprocess environment from nothing
  rather than inheriting this process's, so only the one chosen credential is
  passed down.
- **The token expires after about a year, silently.** The symptom is
  `/assistant` starting to answer « Assistant non configuré ». Mint a new one
  and re-run the script.
- **Anthropic's terms.** Offering claude.ai login or its rate limits *to a
  product's users* needs prior approval. A dashboard you sign into yourself is
  ordinary personal use; if the portal ever grants this tool to clients, that
  is the point to move to an API key — which is the same code path, just the
  other variable.
- **The subprocess calls back into the dashboard.** `/agent/mcp` is the MCP
  server it uses for its tools, reached over loopback on the dashboard's own
  port with a per-turn bearer token. It refuses anything whose
  `X-Forwarded-For` names a non-loopback address, which is everything nginx
  proxies from outside — so it is not reachable from the internet even though
  `proxy.ts` lets it through without a cookie.
- **nginx buffers by default**, which would hold every event until the turn
  ended. The `location /agent/` block turns that off and raises the read
  timeout to 15 minutes, because a confirmation holds the stream open until
  somebody clicks. It still goes through the Next server, so `proxy.ts` gates
  it like every other path.
- The assistant **never sends mail**. It writes drafts into « Brouillons » and
  that is the whole of its outbound capability — there is no send tool for it
  to reach for.
