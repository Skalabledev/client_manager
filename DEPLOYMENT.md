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
| nginx | site enabled, HTTP→HTTPS, HSTS, `noindex`, basic auth |
| Postgres | 18.6, 8 databases seeded |
| Services | `client-manager-api` :3010, `client-manager-web` :3011 |
| Deploy workflow | green; push to `main` ships a release |

**One thing left for you: set your basic-auth password.**

```bash
ssh ubuntu@51.68.220.148
sudo htpasswd /etc/nginx/.htpasswd-client-manager hugo
```

Provisioning wrote a random password that nobody knows — deliberately, so it
never passed through a chat log or a shell history. The site is up and the
gate is shut; that command is what opens it for you. No nginx reload needed,
the file is read per request.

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
generated database password, installs both systemd units, adds a narrowly
scoped sudoers rule for the two `systemctl restart` calls the deploy makes,
and prompts for the basic-auth username and password.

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

## 3. Access control — read this before going live

**The application has no authentication.** Every API route is open, and the
dashboard is a thin client over it. The only thing between the internet and
your entire client base — names, email addresses, phone numbers of real people
— is the `auth_basic` block in `deploy/nginx.conf`.

That is an interim gate, the same one the communication app used before its
session-cookie auth landed. It is genuinely protective, but it is one shared
password with no per-user identity, no revocation, and no audit trail.

Consequences worth being deliberate about:

- **Do not remove the `auth_basic` lines** until real authentication exists in
  the app. Trust supports it: `auth {}` on a route gates it behind a JWT plus a
  permission-row lookup, which is what `UserPermission` would be for.
- The data is personal data under the GDPR. A shared password is defensible for
  a single-operator back office; it would not be for a team.
- The API port is bound to `127.0.0.1`, so basic auth cannot be bypassed by
  hitting `:3010` directly from outside — but anyone with a shell on the box
  can reach it unauthenticated.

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

Not automated yet. Postgres holds everything; there is no equivalent of the
communication app's pre-deploy SQLite snapshot, because that one takes a file
copy and this is a server. A starting point:

```bash
sudo -u postgres pg_dumpall --clean --if-exists | gzip > ~/client-manager-$(date +%F).sql.gz
```

Worth turning into a timer before this holds data you would miss.
