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
| TLS | Let's Encrypt, renewed by `certbot.timer` about 30 days before expiry. As of 13 Nov 2026: last renewed 8 Nov 2026, expires 6 Feb 2027 |
| nginx | site enabled, HTTP→HTTPS, HSTS, `noindex` |
| Postgres | 18.6, 8 databases seeded |
| Services | `client-manager-api` :3010, `client-manager-web` :3011 |
| Deploy workflow | green; push to `main` ships a release |
| Alerts | mail on a failed backup, a certificate under 21 days, a backup that stopped running (section 11) — **off until `ALERT_TO` is set** |

**Two things left for you: set the dashboard password, and connect the
mailbox (section 8).**

```bash
ssh ubuntu@51.68.220.148
cd ~/client_manager-git && ./deploy/set-password.sh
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
fetched over plain HTTP returned 200 — so automatic renewal has a working
route (as of 13 Nov 2026, the last renewal was on 8 Nov 2026). If you ever rewrite the
`:80` block, keep that location ahead of the `return 301`, or renewal fails
silently until the certificate expires.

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
| `GH_BUILD_TOKEN` | Fine-grained token, *Contents: read* on `BH-World/common` only |
| `DEPLOY_SSH_KEY` | Private key whose public half is in `~ubuntu/.ssh/authorized_keys` |
| `DEPLOY_KNOWN_HOSTS` | The server's host key, pinned |

**What the build reads.** The only private repository the build touches is
`BH-World/common`, at the commit pinned in `deploy/api.Cargo.lock` (§10).
`trust-env/trust` is public. `BH-World/auth` is not a dependency today: trust
only adds it for authenticated routes, and that change would need a new
lockfile anyway, at which point the token gains that repository too.

As of 14 Nov 2026 the secret holds the `gh` CLI's own OAuth token, with full
`repo` scope over every repository the account sees, and revoked by any
`gh auth logout`. To replace or rotate it with a fine-grained token:

1. GitHub → Settings → Developer settings → Personal access tokens →
   *Fine-grained tokens* → *Generate new token*. Resource owner
   **BH-World**; *Only select repositories*: **BH-World/common**;
   Repository permissions: **Contents: Read-only** (Metadata: Read-only is
   added by GitHub); nothing else. Expiration: one year, with a reminder to
   rotate. If BH-World is not offered as resource owner, or the token stays
   *pending*, an owner of BH-World must allow fine-grained tokens for the
   organisation or approve the request.
2. Store it from your machine; `gh` prompts for the value, so it never lands
   in a shell history:
   `gh secret set GH_BUILD_TOKEN --repo Skalabledev/client_manager`
3. Check it: `gh workflow run deploy.yml --repo Skalabledev/client_manager --ref main`,
   then `gh run watch`. The *Check the API's dependencies against the
   lockfile* step (`cargo fetch --locked`) is the one that reads
   `BH-World/common` with the token. The run redeploys the current `main`.
4. Only once that run is green, retire the old credential. For the CLI's
   OAuth token, `gh auth refresh` (or GitHub → Settings → Applications →
   Authorized OAuth Apps → GitHub CLI → Revoke, then `gh auth login`)
   replaces it; this also signs that account's local `gh` out.

If the organisation does not allow fine-grained tokens: a read-only deploy
key on `BH-World/common` now works (one repository, one key), at the cost of
loading it into an ssh-agent in the workflow instead of the `insteadOf`
rewrite; or a GitHub App installed on `BH-World/common` with Contents: read,
minting a short-lived token per run.

Generate the deploy key and pin the host key:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/client-manager-deploy -C "client-manager deploy" -N ""
ssh-copy-id -i ~/.ssh/client-manager-deploy.pub ubuntu@51.68.220.148

cat ~/.ssh/client-manager-deploy   # -> DEPLOY_SSH_KEY (the whole file, including the BEGIN/END lines)
ssh-keyscan -t ed25519 51.68.220.148   # -> DEPLOY_KNOWN_HOSTS
```

### b. On the server

```bash
git clone git@github.com:Skalabledev/client_manager.git ~/client_manager-git
cd ~/client_manager-git
./deploy/provision.sh
```

The clone on the VPS is `~/client_manager-git` (as of 14 Nov 2026); the
commands in this file use that name. Use yours if it differs.

It installs Postgres, creates the eight databases from `dev-setup/schema.sql`,
seeds the pipeline stages, writes `/etc/client-manager/env` with a
generated database password and `/etc/client-manager/web-env` with the
dashboard's secrets (section 2d), installs both systemd units and the nightly
backup (section 7), adds a narrowly scoped sudoers rule for the two
`systemctl restart` calls the deploy makes. (There is no basic-auth prompt
any more: the dashboard has its own login, section 3; set its password with
`./deploy/set-password.sh`.)

**The deploy never installs systemd units or scripts** — it only swaps the
release and restarts the two services. A change to any file under `deploy/`
that is not the release itself (the `*.service` / `*.timer` units,
`backup.sh`, `nginx.conf`) reaches the server only when you pull and re-run
`./deploy/provision.sh` there. Re-running it is safe: every step checks before
it acts. It prints the commit it installs from, and refuses to run while the
checkout has uncommitted changes to tracked files — it installs as root what
runs as root and as `postgres`.

Why the deploy does not do it: this repository's deploy needs no sudo beyond
the two restarts, and letting it stage files for root to install would hand
root to any key that logs in as `ubuntu`. Until the Communication app's
change that stops its deploys installing units is deployed **and** its
`provision.sh` re-run on the box, that is the case anyway, through
Communication's old deploy rules on the same box — not something this
repository adds or can contain. See "Who can read the
dumps" in section 7 for the sudo rules and what they mean.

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

### d. The settings files

| File | Read by | |
|---|---|---|
| `/etc/client-manager/env` | `client-manager-api.service` | the eight `<INFRA>_DB_URL` (database password) |
| `/etc/client-manager/web-env` | `client-manager-web.service` | `SESSION_SECRET`, `APP_PASSWORD_HASH`, portal, `MAIL_*`, `CLAUDE_CODE_OAUTH_TOKEN` |

Both systemd `EnvironmentFile` syntax, `root:ubuntu 0640`, in
`/etc/client-manager` (`root:root 0755`, next to the root-only `backup-env`):
`ubuntu` reads them, nobody but root writes them. `provision.sh` re-imposes
both on every run and refuses a link there. Change them with
`./deploy/set-password.sh`, `set-mail.sh` or `set-agent-token.sh` (which write
`web-env` through `sudo` and keep its owner and mode), or with

```bash
sudoedit /etc/client-manager/web-env     # or env; ubuntu's password, written in place
sudo systemctl restart client-manager-web.service   # client-manager-api.service for env
```

Why not `/srv/client-manager/shared/`, where they used to be: systemd reads
an `EnvironmentFile` **as root**, before it drops to `User=ubuntu`. In a
directory `ubuntu` owns, `ubuntu` (any shell as it, the CI deploy key) could
swap either file for a link to any root-only `KEY=value` or INI file -- the
off-box backup credentials in `/etc/skalable/` -- restart the service, and
read the values back from `/proc/<pid>/environ`. In `/etc/client-manager` it
cannot choose what systemd reads.

**Moving an existing box over.** In this order:

1. **Merge to `main` first, let the deploy run.** The new `remote-deploy.sh`
   only checks that the API's settings exist, in `/etc/client-manager/env` or
   the old `shared/env`; the `set-*.sh` scripts write
   `/etc/client-manager/web-env` when it exists and otherwise, with a note,
   the old `shared/web-env` (as `ubuntu`, without sudo). Everything keeps
   working on the box as it is.
2. **Then pull and re-run `provision.sh`** (section 2b). This repository's
   `provision.sh` does **not** compare the checkout with `origin/main` (it
   only refuses uncommitted changes): compare by hand first -- `git -C
   ~/client_manager-git rev-parse HEAD` on the box against `git ls-remote
   git@github.com:Skalabledev/client_manager.git refs/heads/main` run on
   your own machine (section 7, "Who can read the dumps"). Not while a deploy
   runs. **Communication's `provision.sh` must have been re-run with its own
   move to `/etc` first**: these files are group `ubuntu`, and only that
   version of `communication-backup.service` hides `/etc/client-manager` from
   `comm-backup`, which runs with the `ubuntu` group. On its first run since
   the change it:
   - refuses, and moves nothing, if either `shared/env` or `shared/web-env`
     is a link, a hard link or anything but a plain file owned by `ubuntu`
     (both are checked before either is copied);
   - copies each byte for byte into `/etc/client-manager/` (read with
     `ubuntu`'s rights, written by root, `root:ubuntu 0640`) and checks the
     copy;
   - installs both units, now reading `/etc/client-manager/`, reloads
     systemd and restarts each service that runs and whose unit changed;
   - renames the old files to `shared/env.migrated-<UTC>` and
     `shared/web-env.migrated-<UTC>`, `ubuntu` 0600: nothing reads them, they
     are the rollback. They stay `ubuntu`'s, where they were: they hold
     nothing `ubuntu` cannot read in `/etc/client-manager/` anyway, and
     putting them back needs no root.

   Re-runs change nothing. A link later planted at an old path is only
   reported: nothing reads it.
3. **Check**, then delete the old copies:

```bash
cd ~/client_manager-git && git pull --ff-only && ./deploy/provision.sh
sudo stat -c '%U:%G %a %n' /etc/client-manager /etc/client-manager/env /etc/client-manager/web-env
                      # root:root 755, then root:ubuntu 640 twice
grep -h '^EnvironmentFile=' /etc/systemd/system/client-manager-{api,web}.service   # /etc/client-manager/env, web-env
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3010/pipeline-stages?limit=1&offset=0'   # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3011/login                                # 200
ls -l /srv/client-manager/shared/            # env.migrated-<UTC>, web-env.migrated-<UTC>, no env / web-env
rm /srv/client-manager/shared/*.migrated-*   # once satisfied
```

Rollback (before deleting the `.migrated-` copies): put the files back, and
the previous units -- from the previous commit, or by hand:

```bash
cd /srv/client-manager/shared
mv env.migrated-<UTC> env && mv web-env.migrated-<UTC> web-env && chmod 600 env web-env
sudo sed -i 's|^EnvironmentFile=/etc/client-manager/env$|EnvironmentFile=/srv/client-manager/shared/env|' /etc/systemd/system/client-manager-api.service
sudo sed -i 's|^EnvironmentFile=/etc/client-manager/web-env$|EnvironmentFile=/srv/client-manager/shared/web-env|' /etc/systemd/system/client-manager-web.service
sudo systemctl daemon-reload && sudo systemctl restart client-manager-api.service client-manager-web.service
sudo rm /etc/client-manager/env /etc/client-manager/web-env   # or the new set-*.sh keep writing them, not the restored files
```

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
| Secrets | `/etc/client-manager/web-env`, root:ubuntu 0640 (section 2d) |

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

**Automated, nightly, on the server only.** The dumps are on the same VPS as
the database they protect: a lost or compromised box takes both. The off-box
copy is built in, encrypted, and **off** until a destination is chosen — that
choice is a pending follow-up, not done.

### How it works

| | |
|---|---|
| Timer | `client-manager-backup.timer` — every night at 03:15 (server time) + up to 15 min jitter, `Persistent=true` so a night missed by downtime runs at the next boot |
| Job | `client-manager-backup.service`, `Type=oneshot`, runs `/usr/local/sbin/client-manager-backup` (= `deploy/backup.sh`) as `postgres` |
| Dump | `pg_dumpall --clean --if-exists \| gzip`: the **whole cluster** — the eight CRM databases, the roles with their SCRAM password hashes, and anything else on it, `saas_portal` included |
| Files | `/var/backups/client-manager/client-manager-<UTC timestamp>.sql.gz`, 0600, directory `postgres` 0700 |
| Retention | newest **14** kept (`BACKUP_KEEP`); the dump just written is never the one deleted. After the clock has run ahead and come back, dumps dated in the future hold retention slots: delete them by hand |
| Settings | `/etc/skalable/backup-remote.env` (shared off-box settings), then `/etc/client-manager/backup-env` (this app's, wins), both root 0600, not in git, every value optional — see "Settings" below |
| Off-box credentials | `/etc/skalable/backup-remote/`, `root:skalable-backup` 0750, files 0640 — shared with the Communication app's backup |

`provision.sh` creates these (the two env files only if absent: they are never
overwritten) and re-asserts their owners and modes on every run. `/etc/skalable`
and the `skalable-backup` group are shared with the Communication app, whose
`provision.sh` sets them up identically; either can run first.

**Who can read the dumps.** None of these paths is writable — nor the dumps
readable — by the `ubuntu` user *as such*, and none is under
`/srv/client-manager`, which `ubuntu` owns. That protects them from the API
and the dashboard, which run as `ubuntu` but sandboxed (`NoNewPrivileges`, no
sudo), and from anything that gets only their privileges.

It does **not** protect them from anything that can open a shell as
`ubuntu` — this repository's CI deploy key included — as long as the
Communication app's old deploy rules exist. What `ubuntu` had, as checked
with `sudo -n -l` on 13 Nov 2026:

- `(ALL : ALL) ALL`, **with** its password: `ubuntu` is the admin account.
- **Without** password (`NOPASSWD`):
  - `systemctl restart client-manager-api.service` and
    `client-manager-web.service` (`/etc/sudoers.d/client-manager`, this
    repository);
  - `systemctl restart` of `saas-web` and of `skalable-web`;
  - for Communication (`/etc/sudoers.d/communication-deploy`):
    `systemctl restart` / `status` of `communication-web`,
    `systemctl daemon-reload`, `systemctl enable --now` and `restart` of
    `communication-scheduler.timer` and `communication-metrics.timer`, and
    `install -m 644 -o root -g root /srv/communication/units/<unit> /etc/systemd/system/<unit>`
    for its five units (`communication-web.service`,
    `communication-scheduler.{service,timer}`,
    `communication-metrics.{service,timer}`).

`/srv/communication/units/` is writable by `ubuntu`. With those rules any
shell as `ubuntu` can write a unit with `User=root` there, install it, run
`daemon-reload` and restart it: root, without the password. The fix is on the
Communication side: its deploy no longer installs units, and its
`provision.sh` narrows `/etc/sudoers.d/communication-deploy` to
`systemctl restart communication-web` alone. While those old rules are on the
box, treat every key that logs in as `ubuntu` as a root key.

Once Communication's deploy no longer installs units and its `provision.sh`
has been re-run on the box, the expected `sudo -l -U ubuntu` is (`Defaults`
lines omitted; the order follows the files in `/etc/sudoers.d`):

```
    (ALL : ALL) ALL
    (root) NOPASSWD: /usr/bin/systemctl restart client-manager-api.service, /usr/bin/systemctl restart client-manager-web.service
    (root) NOPASSWD: /usr/bin/systemctl restart communication-web
    (root) NOPASSWD: /usr/bin/systemctl restart saas-web, /usr/bin/systemctl status saas-web
    (root) NOPASSWD: /usr/bin/systemctl restart skalable-web, /usr/bin/systemctl status skalable-web
```

— no `install`, `daemon-reload`, `enable` or timer rule left. What sudo
allows is the whole protection (Communication's `provision.sh` also removes
`/srv/communication/units`, as housekeeping only). From then on the
password-free path to root through those rules is closed. If the list still
shows the `install` lines, the old rules are still there and the paragraph
above still applies. The `status` rules of `saas-web` and `skalable-web` are
not used by their deploys either (`systemctl status` runs a pager as root):
the portal's `provision.sh` drops its own, leaving `restart saas-web` alone,
once re-run with that change; `skalable-web`'s is removed by hand, from the
vitrine's side.

Also checked on the box, read-only, on 13 Nov 2026: `id ubuntu` lists the
groups `ubuntu` and `sudo` only (no `lxd`, `docker` or `disk`); systemd 259;
`skalable-web` runs as `User=ubuntu`; nothing in `/etc/systemd/system` is
owned by `ubuntu` or world-writable, and no link there points into `/srv`.

**Root files `ubuntu` could read through systemd -- closed by the move to
`/etc`.** systemd reads every `EnvironmentFile` **as root**, before dropping
to `User=ubuntu`. While the API's was `/srv/client-manager/shared/env` and
the dashboard's `shared/web-env`, under a directory `ubuntu` owns, `ubuntu` --
any shell as it, this repository's CI key included -- could replace one with
a link to a root-only file in `KEY=value` or INI form, restart the service
(or kill it and let it restart), and read the values from the process's
`/proc/<pid>/environ`: `/etc/skalable/backup-remote.env` and
`/etc/skalable/backup-remote/rclone.conf` -- the **off-box backup
credentials** of both apps -- and any other root file of that shape. The
units now read `/etc/client-manager/env` and `web-env`, root:ubuntu 0640 in a
root-owned directory (section 2d): `ubuntu` reads them but cannot replace
them, so it no longer chooses what systemd reads. Until `provision.sh` has
been re-run after this change, the old units are still in place and the hole
is open; Communication and the portal get the same move in their own
repositories, and until each is provisioned the hole stays open through
their units. Give the destination credentials that can only add either way
-- write-only or append-only, no delete, no overwrite ("One credential, both
apps" below) -- so a key read some other way cannot erase or rewrite the
copies already there.

Even then, `ubuntu` stays one step from root through its admin:

- it can plant something in its own `~/.bashrc`, `~/.profile`, `PATH` or
  aliases that the next `sudo` the admin types runs as root (a fake `sudo`
  earlier in `PATH` captures the password too);
- it can change `~/client_manager-git`, which `provision.sh` runs from as root.
  `provision.sh` refuses uncommitted changes and prints the commit it
  installs, but a commit made on the box passes that check. Before running
  it, compare that commit with the one GitHub has — read GitHub's from your
  own machine, not from the box, whose remote-tracking refs `ubuntu` controls:

```bash
# on the server
git -C ~/client_manager-git rev-parse HEAD
# on your machine: must print the same sha
git ls-remote git@github.com:Skalabledev/client_manager.git refs/heads/main
```

To check the sudo rules have not grown:

```bash
sudo -l -U ubuntu      # must list exactly the rules above (the second list once Communication is provisioned)
```

Further hardening, not done yet: a deploy user per app for the CI keys, with
no sudo beyond its own restarts and nothing a root rule installs from that it
can write; `ubuntu` (or a separate admin account) keeping sudo with a
password but no deploy key.

**The deploy does not install or update any of this.** `provision.sh` does,
and only it. After changing `backup.sh` or either unit, pull on the server and
re-run `./deploy/provision.sh` (section 2b).

A run writes to a hidden `.partial` file, checks it (`gzip -t`, plus
pg_dumpall's "dump complete" footer, which a dump that stopped part-way
lacks), fsyncs it, and only then renames it into place. `pipefail` means a
failed `pg_dumpall` fails the run even though `gzip` succeeded. Any failure
exits non-zero, so it shows in `systemctl status` / `systemctl --failed` and
the reason is in the journal; a failed run never rotates out a good dump.
A failed run also mails an alert (`OnFailure=skalable-alert@%n.service`), and
the daily checks mail when no run has succeeded for 36 hours — section 11,
once `ALERT_TO` is filled in.

Why `postgres`: `pg_dumpall` needs a superuser to read the role password
hashes — without them a restore leaves `client_manager` unable to log in with
the password in `/etc/client-manager/env`. `postgres` gets in by peer authentication over
the local socket, so no database password is stored for the backup, and
nothing runs as root. The unit is sandboxed: no capabilities, a system-call
allow-list, `ProtectSystem=strict` with `/var/backups/client-manager` its only
writable path.

**What a dump contains:** personal data of every client and contact (GDPR
applies to every copy, wherever it lives) and the SCRAM hashes of every
Postgres role. Treat a copy like the database itself.

### Run one now, check it

```bash
sudo systemctl start client-manager-backup.service      # blocks until done
systemctl status client-manager-backup.service          # last run: success or the error
journalctl -u client-manager-backup.service -n 50 --no-pager
systemctl list-timers client-manager-backup.timer       # next and last run
sudo ls -lh /var/backups/client-manager/
```

### Restore

A dump restores the **whole cluster**: `--clean` drops and recreates every
database in it, the portal's `saas_portal` too. `DROP DATABASE` refuses while
anyone is connected — and then every statement after it lands in the *old*
database, on top of its data — so stop everything first and cut whatever
connection is left.

```bash
# 0. Pick the dump and set it aside under a name the rotation never touches:
#    the safety copy in step 1 rotates, and with BACKUP_KEEP dumps already
#    there it would delete the oldest — possibly the one you picked.
sudo ls -1t /var/backups/client-manager/
sudo -u postgres cp -p /var/backups/client-manager/client-manager-<stamp>.sql.gz \
  /var/backups/client-manager/restore-source.sql.gz
DUMP=/var/backups/client-manager/restore-source.sql.gz
sudo test -e "$DUMP" && sudo -u postgres gzip -t "$DUMP" && echo ok

# 1. Safety copy of the current state, in case you need to undo the restore.
sudo systemctl start client-manager-backup.service

# 2. Stop the backup timer (stopping the service as well aborts a run the
#    timer might have just started), then everything that talks to Postgres.
sudo systemctl stop client-manager-backup.timer client-manager-backup.service
sudo systemctl stop client-manager-web client-manager-api saas-web

# 3. Cut every connection still open (a psql left somewhere, a cron) — on
#    the `postgres` database too: the dump drops and recreates it as well.
sudo -u postgres psql -X -d postgres -c "SELECT pid, datname, usename, pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname IS NOT NULL;"

# 4. Replay it, connected to the `postgres` maintenance database. No
#    ON_ERROR_STOP on purpose — the dump issues `DROP ROLE postgres` /
#    `CREATE ROLE postgres`, which fail harmlessly while connected as
#    postgres. pipefail so an unreadable or corrupt file fails the command
#    instead of feeding psql nothing. The log can hold row data: umask 077.
LOG=~/client-manager-restore.log
( umask 077; sudo -u postgres bash -c "set -o pipefail; gunzip -c '$DUMP' | psql -X -q -d postgres" 2>&1 | tee "$LOG" )
grep -i error "$LOG"
#    Expect exactly two lines, both about role postgres:
#      ERROR:  current user cannot be dropped
#      ERROR:  role "postgres" already exists
#    Anything else (typically "database ... is being accessed by other
#    users"): fix the cause — repeat step 3 — and replay the WHOLE dump
#    again from step 4. That is safe: --clean drops and recreates
#    everything it contains, so a second pass starts from scratch.

# 5. Check, restart, smoke-test, and turn the backups back on.
sudo -u postgres psql -X -d client -c 'SELECT count(*) FROM clients;'
sudo systemctl start client-manager-api client-manager-web saas-web
curl -s 'http://127.0.0.1:3010/pipeline-stages?limit=1&offset=0'
sudo systemctl start client-manager-backup.timer

# 6. Clean up the set-aside copy and the log.
sudo rm -f /var/backups/client-manager/restore-source.sql.gz
rm -f "$LOG"
```

**Abandoning half-way:** before step 4 nothing has changed — just start
everything again with
`sudo systemctl start client-manager-backup.timer client-manager-api client-manager-web saas-web`.
Once step 4 has begun, the databases may be half-dropped: finish by
replaying a dump (the one you picked, or the safety copy from step 1) rather
than restarting on a broken cluster — and then still restart the timer and
the services as in step 5.

Then open https://clients.skalable.fr and check a client you know.

Restoring only the CRM, leaving `saas_portal` as it is, is not a one-liner
with a cluster dump. Restore it into a scratch cluster (e.g. the dev
`docker-compose.yml`), then `pg_dump -d <db>` the databases you need from
there into the live one.

This procedure was rehearsed against Postgres 18 in throwaway containers —
including with sessions left open on `client` and on `postgres`, which is
what step 3 is for, and with the picked dump the oldest of `BACKUP_KEEP` —
not on the VPS. Do one drill there, into a scratch cluster, before relying on
it.

### Settings

The unit reads two optional files, both systemd `EnvironmentFile` syntax (one
`KEY=value` per line, no `export`; `$`, quotes and backslashes do not survive
intact — sections 3 and 8), the second overriding the first:

1. `/etc/skalable/backup-remote.env` — **shared** with the Communication
   app's backup (`communication-backup.service` reads the same file). Only
   the off-box keys: `BACKUP_REMOTE`, `BACKUP_TOOL`, `BACKUP_AGE_RECIPIENT`,
   `BACKUP_SSH`, `RCLONE_CONFIG`.
2. `/etc/client-manager/backup-env` — **this app's**. `BACKUP_KEEP`,
   `BACKUP_DIR` and `BACKUP_REMOTE_SUBDIR` go here and **only** here (set in
   the shared file, they would apply to every app). Any off-box key from the
   shared file may be repeated here to differ for this app. Leave a key out
   rather than set it empty: `BACKUP_REMOTE=` here turns the shared copy off
   for this app; `provision.sh` warns about empty off-box keys and about any
   left pointing at the old `/etc/client-manager/backup-remote/`.

| variable | set in | default | |
|---|---|---|---|
| `BACKUP_KEEP` | app only | 14 | dumps kept on the box |
| `BACKUP_DIR` | app only | `/var/backups/client-manager` | for tests; leave alone |
| `BACKUP_REMOTE_SUBDIR` | app only | `client-manager` | this app's folder under `BACKUP_REMOTE`: one plain name (letters, digits, `.`, `_`, `-`; not `.` or `..`), anything else fails the copy |
| `BACKUP_REMOTE` | shared | empty | off-box destination; empty = no copy, no error |
| `BACKUP_AGE_RECIPIENT` | shared | empty | age public key; **required** with `BACKUP_REMOTE` |
| `BACKUP_TOOL` | shared | `rclone` | `rclone` or `rsync` |
| `BACKUP_SSH` | shared | `ssh -o BatchMode=yes` | rsync's `-e` |
| `RCLONE_CONFIG` | shared | — | read by rclone itself; the shared file points it at `/etc/skalable/backup-remote/rclone.conf` |

"Shared" keys may be overridden in the app's file; "app only" keys must not
be put in the shared one.

No restart is needed after a change: each run reads the files afresh.

### Off-box copy (off by default, always encrypted)

After a successful local dump, if `BACKUP_REMOTE` is set, the script encrypts
the **new dump only** with [age](https://age-encryption.org) to
`BACKUP_AGE_RECIPIENT` and copies the resulting `<name>.sql.gz.age` to
`<BACKUP_REMOTE>/client-manager/` (with `BACKUP_REMOTE` ending in `:`, such as
`b2:` or `backup@host:`, that is `b2:client-manager`, relative to the remote's
own starting point, not `/client-manager` at its root). The Communication app sends its archives to
`<BACKUP_REMOTE>/communication/`, so one destination in the shared file serves
both, each app in its own folder and every file name prefixed with its app.
The rules:

- `BACKUP_REMOTE` empty or absent: no copy, no error.
- `BACKUP_REMOTE` set without `BACKUP_AGE_RECIPIENT`, or `age` not installed:
  the copy is **refused** and the unit fails. A dump never leaves in clear.
- The copy fails: the unit fails. The local dump is kept in every case.
- Nothing is ever deleted at the destination; retention there is the
  destination's own (bucket lifecycle rule, a cron on the other host).
- No credential is in the repository: they live in
  `/etc/skalable/backup-remote/`, on the server only.
- **One credential, both apps.** The `rclone.conf` or SSH key in
  `/etc/skalable/backup-remote/` can write *and* delete or overwrite in both
  apps' folders (and anywhere else its account may). Whoever gets the use of
  it — root on the box, or either app's backup job turned against it — can
  wipe the off-box history of both. Limit what it can do at the destination:
  - a bucket with **versioning** (deleted or overwritten objects are kept for
    a lifecycle period) or **object lock**, and an access key without
    delete rights where the provider allows it (B2 application keys, S3
    policies);
  - over SSH, force the key to write-only `rrsync` in the target's
    `authorized_keys`, e.g.
    `command="rrsync -wo -no-del /backups/skalable",restrict ssh-ed25519 AAAA...`
    (see `rrsync(1)`; the backup never needs to read or delete);
  - or one key per app: put a second key or `rclone.conf` in
    `/etc/skalable/backup-remote/` and point this app's `BACKUP_SSH` /
    `RCLONE_CONFIG` at it in `/etc/client-manager/backup-env`.
- **Never put a secret in `BACKUP_REMOTE`** (no password or key in an URL or
  an rclone connection string): it is printed in the journal on every run.
  Credentials go in `rclone.conf` or the SSH key.

**The age key.** Generate it *off* the server, keep the private half off the
server (password manager plus an offline copy), and give the server only the
public half. Without the private key the off-box copies are unreadable — by
an attacker, and by you. One key pair for both apps is the simple choice (one
recipient in the shared file); a separate one per app means setting
`BACKUP_AGE_RECIPIENT` in each app's own `backup-env`.

```bash
# on your laptop
age-keygen -o skalable-backup.key      # prints "Public key: age1..."
```

With **rclone** (S3, Backblaze B2, an SFTP box, …). The config is read-only
to the job, so pick a backend authenticated by a static key (S3/B2 access
key, SFTP key) rather than an OAuth one whose token rclone would need to
rewrite. For S3/B2, `sudo rclone config --config
/etc/skalable/backup-remote/rclone.conf` writes it interactively. For
SFTP, write it by hand — rclone otherwise probes the server for its shell and
checksum commands and tries to save what it found, which fails with « Failed
to save config » on a read-only file:

```bash
sudo apt-get install -y rclone age
sudo ssh-keygen -t ed25519 -N '' -C skalable-backup -f /etc/skalable/backup-remote/id_ed25519
# no -t here: rclone checks whichever host key type the server offers
ssh-keyscan <host> | sudo tee /etc/skalable/backup-remote/known_hosts
sudoedit /etc/skalable/backup-remote/rclone.conf
#   [offsite]
#   type = sftp
#   host = <host>
#   user = <user>
#   key_file = /etc/skalable/backup-remote/id_ed25519
#   known_hosts_file = /etc/skalable/backup-remote/known_hosts
#   shell_type = unix
#   md5sum_command = none
#   sha1sum_command = none
sudoedit /etc/skalable/backup-remote.env
#   BACKUP_REMOTE=<remote-name>:<bucket-or-path>/skalable
#   BACKUP_AGE_RECIPIENT=age1...
#   BACKUP_TOOL=rclone
#   RCLONE_CONFIG=/etc/skalable/backup-remote/rclone.conf
cd ~/client_manager-git && ./deploy/provision.sh     # re-asserts root:skalable-backup 0640 on the new files
sudo systemctl start client-manager-backup.service && journalctl -u client-manager-backup.service -n 20 --no-pager
```

With **rsync over SSH** to another host:

```bash
sudo apt-get install -y rsync age
sudo ssh-keygen -t ed25519 -N '' -C skalable-backup -f /etc/skalable/backup-remote/id_ed25519
ssh-keyscan -t ed25519 <host> | sudo tee /etc/skalable/backup-remote/known_hosts
# put id_ed25519.pub in the target account's authorized_keys (ideally a
# dedicated account, restricted to write-only in that directory with
# rrsync -wo -no-del, see "One credential, both apps" above), and
# create /backups/skalable there: rsync creates the client-manager/ folder
# in it, not the folders above
sudoedit /etc/skalable/backup-remote.env
#   BACKUP_REMOTE=backup@<host>:/backups/skalable
#   BACKUP_AGE_RECIPIENT=age1...
#   BACKUP_TOOL=rsync
#   BACKUP_SSH=ssh -i /etc/skalable/backup-remote/id_ed25519 -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/skalable/backup-remote/known_hosts
cd ~/client_manager-git && ./deploy/provision.sh     # re-asserts root:skalable-backup 0640 on the new files
sudo systemctl start client-manager-backup.service && journalctl -u client-manager-backup.service -n 20 --no-pager
```

The journal should end with `off-box copy done`. Once the shared file is set,
the Communication app's next run uses it too (its own DEPLOYMENT.md, section
6).

**Restoring from an off-box copy** — fetch the `.age` file, then on a machine
that has the private key:

```bash
age -d -i skalable-backup.key client-manager-<stamp>.sql.gz.age > client-manager-<stamp>.sql.gz
gzip -t client-manager-<stamp>.sql.gz
```

and continue with the restore procedure above, putting the decrypted file in
place of step 0's copy:
`sudo install -o postgres -g postgres -m 600 client-manager-<stamp>.sql.gz /var/backups/client-manager/restore-source.sql.gz`.

### Follow-ups

- Choose the off-box destination and turn the copy on (above).
- Once Communication's deploy no longer installs units, re-run its
  `provision.sh`, which closes the `ubuntu` → root path through
  `/srv/communication/units`, and check `sudo -l -U ubuntu` against the list
  in "Who can read the dumps". Later: drop the unused `status` rules of
  `saas-web` (done in its repository) and `skalable-web`; move every app's
  `EnvironmentFile` out of `ubuntu`'s reach (`/etc/<app>/`, done here in
  section 2d, and in Communication's and the portal's repositories:
  re-run each `provision.sh`); then a deploy user per app
  for the CI keys, separate from the admin account `ubuntu`.
- Alerting: in place (section 11); fill in `/etc/skalable/alerts.env` and
  send the test mail.
- A restore drill on the VPS itself.

## 8. The mailbox

The **Messagerie** screen reads and sends `contact@skalable.fr` over IMAP and
SMTP. The dashboard needs the mailbox password for that, and nothing else —
it does not need to know anything about OVH beyond the defaults baked into
`web/src/lib/mail.ts` (`ssl0.ovh.net`, IMAP 993, SMTP 465, TLS from the first
byte).

```bash
ssh ubuntu@51.68.220.148
cd ~/client_manager-git && ./deploy/set-mail.sh
```

It prompts for the password (so it never enters a shell history), writes
`MAIL_ADDRESS` and `MAIL_PASSWORD` into `/etc/client-manager/web-env`,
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
Point it elsewhere by editing that line in `deploy/client-manager-web.service`,
then pull and re-run `./deploy/provision.sh` on the server — a deploy does not
install unit changes (section 2b). The same goes for a development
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
cd ~/client_manager-git && ./deploy/set-agent-token.sh
```

It prompts for the token (so it never enters a shell history), writes
`CLAUDE_CODE_OAUTH_TOKEN` into `/etc/client-manager/web-env`, and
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

## 10. What the API is built from

The API binary is generated at deploy time, so four things decide what ships.
All four are pinned, and each moves only in a commit of its own:

| | pinned in | currently |
|---|---|---|
| the `trust` compiler | `deploy.yml`, *Check out the trust compiler* | `05f5b2c` |
| the Rust toolchain | `deploy.yml`, `dtolnay/rust-toolchain@…` | `1.98.1` |
| `BH-World/common` | `deploy/api.Cargo.lock` | `2e6d95ba` |
| crates.io dependencies | `deploy/api.Cargo.lock` | 211 packages (212 with `common`) |

trust writes `out/` with no `Cargo.lock` and depends on `common` by git URL
with no rev, so left alone every deploy would take `common`'s default-branch
HEAD and the newest compatible release of every crate. The workflow copies
`deploy/api.Cargo.lock` into `out/` after generation and builds with
`cargo build --locked`. The committed lockfile is the 13 Nov 2026 build's
resolution (run 43458177803, the release production runs): same 212
packages, and every crate that run's log names, `common` included, at the
same version — a local build from it compiles the identical 188 crates.

### When the build fails on the lockfile

`--locked` refuses to touch the lockfile, so the build stops with *"cannot
update the lock file … because --locked was passed to prevent this"* (exit
101, then the workflow's own error pointing here, from the *Check the API's
dependencies against the lockfile* step) whenever the generated
`out/main/Cargo.toml` no longer matches the lockfile: a crate added or
dropped, or a version requirement changed. That happens after a trust bump,
or after a `client_manager.tr` change that makes trust emit a different
dependency list. trust adds crates per feature, for instance:

- an authenticated route pulls in `BH-World/auth`;
- a field or route input of type `Uuid` or `Decimal` adds `uuid` or
  `rust_decimal` (and the matching sqlx features);
- a load balancer adds `axum` and `reqwest`;
- another storage kind adds its own client crates.

Entities, fields and routes that use none of these build against the
existing lockfile. Nothing is deployed when the check fails; production
keeps running the previous release.

### Bumping on purpose

Regenerate the lockfile with the **pinned** trust, not a local checkout of
trust master (`dev.sh` uses that one, and its dependency list can differ):

```bash
# in a scratch clone of trust-env/trust, at the rev deploy.yml pins
git checkout 05f5b2c5698cf46b2fc978f20fd0da1a0d2fcfff
cargo build --release --bin trust

# in this repo (needs read access to BH-World/common over ssh). This
# replaces the out/ that dev.sh generated: run ./dev.sh again afterwards.
/path/to/trust/target/release/trust client_manager.tr > /dev/null
cp deploy/api.Cargo.lock out/Cargo.lock

cd out
cargo update --workspace                    # dependency list changed: add what is
                                            # missing, keep every other pin
# or, deliberately, one of:
cargo update -p common                      # common -> its current HEAD
cargo update -p common --precise <full-sha> # common -> a given commit
cargo update                                # everything -> latest compatible
cargo build --release --locked              # must pass before committing
cd ..
cp out/Cargo.lock deploy/api.Cargo.lock
git diff --stat deploy/api.Cargo.lock
```

Commit the lockfile alone (or with the trust bump that required it) and say
in the message which packages moved. Read the `common` diff between the old
and new revs before shipping it — the API links it directly.


---

## 11. Alerts

One mechanism for the whole box, owned by this repository and used by the
Communication app too: a mail to `ALERT_TO` when something needs a human.
Nothing is sent when everything is fine, and nothing at all until
`/etc/skalable/alerts.env` names a recipient (alerts are then only written to
the journal).

### What sends a mail

| when | subject | sent by |
|---|---|---|
| a nightly backup fails (CRM or Communication) | `[Skalable] échec : <unit>` | `OnFailure=skalable-alert@%n.service` in `client-manager-backup.service` and `communication-backup.service`, at once |
| a certificate of `clients.skalable.fr`, `saas.skalable.fr`, `comm.skalable.fr` or `skalable.fr` expires within 21 days, or the site does not answer on 443 with a certificate trusted and valid for its name | `[Skalable] vérifications : N problème(s)` | `skalable-checks`, daily |
| a backup's timer is not active, its last run failed, or no run succeeded for 36 hours (backups not installed are skipped) | same mail | `skalable-checks`, daily |
| the daily checks themselves crash | `[Skalable] échec : skalable-checks.service` | `OnFailure=` |
| a LinkedIn account has expired or expires within 7 days, or that check failed | `[Skalable] LinkedIn : …` | Communication's `communication-linkedin-check` (its DEPLOYMENT.md, section 7) |

Each problem is mailed once per day while it lasts (the checks run daily, at
07:30 + up to 30 min, `Persistent=true`), a failed backup once per failure.
certbot renews 30 days ahead, so 21 days left means renewal has been failing
for over a week. A mail holds names, dates, systemd states and the command to
look further — never a journal excerpt, a secret, a client record or an
account name.

### How it works

| | |
|---|---|
| `/usr/local/sbin/skalable-alert` | `deploy/alert.sh`, root 0755. `skalable-alert "<subject>"` with the body on stdin; `--unit-failed <unit>`; `--test` |
| `/usr/local/sbin/skalable-checks` | `deploy/checks.sh`, root 0755 |
| `skalable-alert@.service` | the `OnFailure=` target: mails the failed unit's result, exit code, start and end times |
| `skalable-alert-test.service` | sends a test mail; **fails** if nothing could be sent, an empty `ALERT_TO` included |
| `skalable-checks.service` / `.timer` | the daily checks |
| `/etc/skalable/alerts.env` | the settings below, root:root 0600 |
| user `skalable-alert` | system user, no login, no home, owns nothing |

`provision.sh` installs all of it (msmtp too: the `msmtp` package alone, not
`msmtp-mta`, so `/usr/sbin/sendmail` is left alone), writes `alerts.env` with
every key empty if it is absent, never overwrites it, and re-asserts its
owner and mode on every run. As with the backup, a deploy installs none of
this; a change lands when `provision.sh` is re-run.

**Who sees the SMTP password.** systemd reads `alerts.env` as root and hands
it to the alert units only, which run as `skalable-alert`. That user exists
for this: no app runs as it, and its units cannot see any app's settings,
data or backups (`InaccessiblePaths=` on `/etc/client-manager`,
`/etc/communication`, `/etc/saas`, `/etc/skalable/backup-remote*`,
`/var/backups`, `/srv`), with the same sandbox as the backup units otherwise.
The password reaches msmtp through its environment (msmtp's `passwordeval`
runs `printenv SMTP_PASSWORD`), and only msmtp's: the scripts take it out of
their own environment first, so `systemctl`, `openssl` or `date` never
inherit it. It is never on a command line (readable by every user in
`/proc`), never in a file — the msmtp configuration, built per run in the
unit's private `/tmp`, holds no password; `LimitCORE=0` rules out a core
dump — and never in the journal. msmtp's own messages are not logged either (a server reply can
quote addresses), only its exit code with a hint, for instance
`alert send failed (msmtp exit 77: authentication refused (SMTP_USER / SMTP_PASSWORD))`.
The Communication app's LinkedIn check reads its database as another user,
that cannot read `alerts.env`; only the mail is sent as `skalable-alert`.

Subject and body are cleaned before sending: control characters (CR and LF
included, so nothing can add a header) and invalid UTF-8 are dropped, the
subject is cut to 120 characters and prefixed with `[Skalable] `, the body to
64 KiB.

### Settings

`/etc/skalable/alerts.env`, systemd `EnvironmentFile` syntax: one `KEY=value`
per line. **Put the password between single quotes**,
`SMTP_PASSWORD='...'`: inside them systemd keeps `$`, `"`, `` ` ``, `\`, `#`
and spaces as they are (checked on systemd 259). The one character it cannot
hold is the single quote itself; change such a password at OVH. Unquoted, a
backslash or a quote would be eaten. The addresses, host and port need no
quotes.

| variable | default | |
|---|---|---|
| `ALERT_TO` | empty | recipient, or several comma-separated. **Empty: no mail**, alerts only logged |
| `ALERT_FROM` | `SMTP_USER` | sender address |
| `SMTP_USER` | `ALERT_FROM` | SMTP login |
| `SMTP_PASSWORD` | — | required once `ALERT_TO` is set; between single quotes |
| `SMTP_HOST` | `ssl0.ovh.net` | |
| `SMTP_PORT` | `465` | 465: TLS from the first byte; any other port: STARTTLS, required. The server's certificate is checked against the system's CAs |

The simplest sender is the contact@ mailbox the dashboard already uses
(section 8): its `MAIL_ADDRESS` in `ALERT_FROM` and `SMTP_USER`, its
`MAIL_PASSWORD` in `SMTP_PASSWORD`. A mailbox created for alerts works the
same, and changing the contact@ password then does not silence the alerts.
Keep `ALERT_FROM` equal to the login: OVH may refuse another sender.

For tests or a new site, the checks also read `CHECK_TLS_HOSTS`
(space-separated), `CHECK_TLS_DAYS` and `CHECK_BACKUP_MAX_AGE` (seconds) from
the same file; leave them out normally.

### Turn it on, test it

```bash
ssh ubuntu@51.68.220.148
sudo grep '^MAIL_ADDRESS=' /etc/client-manager/web-env   # the contact@ login, if you reuse it
sudoedit /etc/client-manager/web-env /etc/skalable/alerts.env
#   both files open in one editor: copy MAIL_PASSWORD's value from the first
#   into SMTP_PASSWORD='...' in the second, without it ever being printed;
#   fill in ALERT_TO, ALERT_FROM, SMTP_USER; leave web-env unchanged
sudo systemctl start skalable-alert-test.service
journalctl -u skalable-alert-test -n 20 --no-pager  # "alert sent: [Skalable] test d'alerte"
```

No restart is needed: every alert reads the file afresh. If the test fails,
the journal line says why (empty `ALERT_TO`, a malformed address, or msmtp's
exit code: 77 is a refused login, 69 a refused sender or recipient, 75 a
network problem).

A backup failure, without breaking a backup — this sends exactly the mail a
failed `client-manager-backup` would, with its real (successful) state in the
body:

```bash
sudo systemctl start skalable-alert@client-manager-backup.service
```

The daily checks, now (nothing is mailed if all is well; the journal says
`all checks OK`):

```bash
sudo systemctl start skalable-checks.service
journalctl -u skalable-checks -n 30 --no-pager
systemctl list-timers skalable-checks.timer
```

### What it does not cover

- The box itself down, or its network: nothing on it can send a mail then.
  An outside uptime monitor (on `https://clients.skalable.fr`, say) is the
  complement.
- A mail that cannot be sent: logged (`alert send failed`), and the alert unit
  fails, but nothing retries it. The next day's checks mail again.
- Disk space, memory, the apps' own health: not checked yet. A new check goes
  in `deploy/checks.sh`, as one more line in the daily mail.

The target is the VPS's Ubuntu 26.04 (systemd 259, uutils coreutils). Tested
in throwaway Ubuntu 26.04 and 24.04 containers against a local SMTPS server:
not yet on the VPS.

**AppArmor.** The `msmtp` package ships an AppArmor profile, off unless
enabled through `dpkg-reconfigure msmtp`. Enforced, it forbids the
`printenv` that `passwordeval` runs, and every alert fails to log in.
`provision.sh` warns when `aa-status` lists an msmtp profile in enforce
mode; to turn it off:

```bash
sudo ln -sf /etc/apparmor.d/usr.bin.msmtp /etc/apparmor.d/disable/
sudo apparmor_parser -R /etc/apparmor.d/usr.bin.msmtp
```
