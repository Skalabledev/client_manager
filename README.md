# Skalable Client Manager

Personal CRM for running Skalable's client side: clients, contacts, a
prospect→client pipeline, a per-client history timeline, and reminders.

Two halves:

- **Backend** — declared entirely in **`client_manager.tr`** and compiled to
  Rust by [Trust](../../trust_env/trust). There is no hand-written backend
  code here; `out/` is generated and is deleted and rebuilt on every compile.
- **Frontend** — `web/`, a Next.js dashboard in French, matching
  `skalable-web-centdeux`'s stack (Next 16, Tailwind 4, shadcn/base-ui,
  Biome, pnpm).

Scope is **V1 (core CRM)** from the plan: clients, contacts, pipeline stages,
tags, timeline, reminders, settings. Projects, invoicing, documents, tasks and
the reminder delivery channels are later phases.

---

## Running it

```bash
./dev.sh up         # postgres + API + dashboard, then prints the URLs
```

Then open **http://localhost:3001**.

| | |
|---|---|
| Dashboard | http://localhost:3001 |
| API | http://localhost:3000 |
| Live API docs | http://localhost:3000/app |
| Postgres | `localhost:5436` |

```bash
./dev.sh status     # what is up right now
./dev.sh logs       # tail the API and dashboard logs
./dev.sh down       # stop API + dashboard, leave postgres running
./dev.sh stop       # stop everything

./dev.sh gen        # recompile client_manager.tr -> out/
./dev.sh api        # run just the API, in the foreground
./dev.sh web        # run just the dashboard, in the foreground
./dev.sh reset      # wipe the database and re-apply schema.sql + seed.sql
./dev.sh demo       # load sample French client data
./dev.sh smoke      # hit every API route and assert its status
./dev.sh check      # verify the dashboard's derived logic against live data
```

To see it with data in it: `./dev.sh reset && ./dev.sh demo`.

**`smoke` and `check` are the two regression checks.** Trust regenerates the
whole adapter on every compile, so `smoke` is the cheapest way to catch a
route that silently vanished or changed shape (it asserts against known ids,
so run it on a freshly `reset` database). `check` covers the ordering,
bucketing and relance rules that the backend cannot do and the frontend
therefore computes itself — a mistake there renders as a plausible-looking
dashboard rather than an error.

Requirements: Docker, Node 20+/pnpm, Rust 1.85+, and the `trust` binary built
at `~/Perso/trust_env/trust/target/debug/trust` (override with `TRUST_BIN=`).
The generated crate depends on the private `BH-World/common` git repo, so
building it needs SSH access (already in the local cargo cache).

### Editing the model

Change `client_manager.tr`, then `./dev.sh gen`. If you added or changed a
field, apply the matching change to `dev-setup/schema.sql` — Trust generates
no migrations, and the generated SQL will fail against a stale table.

---

## Layout

| Path | What it is |
|---|---|
| `client_manager.tr` | The whole backend. The only source of truth. |
| `dev-setup/schema.sql` | Hand-written DDL for the 8 databases. Must match the `.tr` types. |
| `dev-setup/seed.sql` | The six pipeline stages and default settings. |
| `dev-setup/docker-compose.yml` | Local postgres on `:5436`. |
| `web/` | Next.js dashboard. The only hand-written application code. |
| `dev.sh` | Start / stop / reset / test the whole stack. |
| `deploy/` | Server provisioning, systemd units, nginx site, release script, `set-password.sh` / `set-mail.sh` / `set-agent-token.sh`. |
| `.github/workflows/deploy.yml` | Builds both halves and ships them to the VPS. |
| `DEPLOYMENT.md` | How the deploy works, and what to set up once. |
| `scripts/smoke.sh` | Asserts a status code for all 41 routes plus `/app` and a 404 case. |
| `scripts/demo-data.sh` | Sample French client data for a freshly reset database. |
| `web/scripts/check-logic.mjs` | Asserts the dashboard's derived logic against live API data. |
| `out/` | Generated Rust. Disposable, gitignored, never hand-edit. |
| `.cargo-target/` | Build cache, kept outside `out/` so regenerating doesn't force a full rebuild. |

Trust gives each `psql` infra **its own database** (named after the entity,
lowercased), reached through `<INFRA_NAME>_DB_URL` in `out/main/.env`. So
there are eight databases, and no foreign keys, joins or cross-entity
transactions are possible — relationships are plain `*_id` columns that the
caller resolves with a second request.

---

## Data model

Eight entities. Trust's type system has only `String`, `Int` (i64), `Float`,
`Decimal` and `Uuid` — no booleans, no dates, no enums, no optionals, no
arrays — so:

- **Timestamps are `Int`**, Unix epoch seconds (`created_at`, `due_at`, …).
- **Booleans are `Int`**, 0 or 1 (`is_primary`, `is_won`, `deleted`).
- **Enums are `String`**, validated by convention only (`kind`, `state`, `source`).
- **Absence is a zero value**: `contact_id: 0` means "no contact", `""` means
  "not filled in". There is no `null`.

| Entity | Table | Fields |
|---|---|---|
| `PipelineStage` | `pipeline_stages` | `name`, `position`, `is_won`, `is_lost` |
| `Client` | `clients` | `kind` (`company`\|`individual`), `name`, `legal_name`, `siret`, `website`, `sector`, `address`, `stage_id`, `state` (`prospect`\|`active`\|`dormant`\|`lost`), `source`, `notes`, `created_at`, `updated_at`, `deleted` |
| `Contact` | `contacts` | `client_id`, `first_name`, `last_name`, `role`, `email`, `phone`, `is_primary`, `notes`, `created_at` |
| `Tag` | `tags` | `name` |
| `ClientTag` | `client_tags` | `client_id`, `tag_id` |
| `TimelineEntry` | `timeline_entrys` | `client_id`, `contact_id`, `kind` (`note`\|`call`\|`meeting`\|`email`\|`system`), `source` (`manual`\|`system`\|`gmail`), `subject`, `content`, `duration_minutes`, `occurred_at`, `created_at`, `external_ref` |
| `Reminder` | `reminders` | `client_id`, `contact_id`, `title`, `notes`, `due_at`, `state` (`pending`\|`done`\|`snoozed`), `snoozed_until`, `recurrence`, `created_at`, `completed_at` |
| `AppSetting` | `app_settings` | `key`, `value` |

Every entity also has `id: Int`, assigned by Postgres.

Three field names are worth explaining, because they read as arbitrary:
`state` rather than `status` and `content` rather than `body` because
`status` and `body` are reserved words in the Trust lexer and cannot be
field names; and the timeline's table is `timeline_entrys`, not
`timeline_entries`, because Trust pluralises by appending a flat `s`.

---

## API

Base URL `http://localhost:3000`. All JSON.

**Response envelopes.** A single record comes back wrapped in the entity's
name, a collection in its pluralised name:

```json
{ "client":  { "id": 1, ... } }
{ "clients": [ { "id": 1, ... } ] }
```

**Request bodies.** Two quirks inherited from the generated code, both real:

- `POST` bodies must include `"id": 0`. The field is required by the
  generated deserializer and then ignored — the `INSERT` never lists it, so
  Postgres assigns the real id.
- `PUT` bodies must include **every** field *except* `id`, which comes from
  the path. There is no partial update: send the full record back.

**List parameters.** `limit` and `offset` are required on every list route
and arrive in the **query string** (a `GET` cannot carry a body). Filter
values arrive the same way.

### Routes

| Method | Path | Notes |
|---|---|---|
| `POST` | `/pipeline-stages` | |
| `GET` | `/pipeline-stages` | `?limit&offset` |
| `PUT` | `/pipeline-stages/:id` | |
| `DELETE` | `/pipeline-stages/:id` | |
| `POST` | `/clients` | |
| `GET` | `/clients` | `?limit&offset&deleted=0` |
| `GET` | `/clients/by-state` | `?limit&offset&state&deleted=0` |
| `GET` | `/clients/by-stage` | `?limit&offset&stage_id&deleted=0` |
| `GET` | `/clients/:id` | |
| `PUT` | `/clients/:id` | |
| `PUT` | `/clients/:id/archive` | soft delete: same body with `deleted: 1` |
| `POST` | `/contacts` | |
| `GET` | `/contacts/:id` | |
| `GET` | `/clients/:client_id/contacts` | `?limit&offset` |
| `PUT` | `/contacts/:id` | |
| `DELETE` | `/contacts/:id` | hard delete |
| `POST` | `/tags` | |
| `GET` | `/tags` | `?limit&offset` |
| `DELETE` | `/tags/:id` | |
| `POST` | `/client-tags` | attach a tag to a client |
| `GET` | `/clients/:client_id/tags` | `?limit&offset` — returns join rows, not tag names |
| `DELETE` | `/client-tags/:id` | |
| `POST` | `/timeline-entries` | |
| `GET` | `/timeline-entries` | `?limit&offset` — recent activity, all clients |
| `GET` | `/timeline-entries/:id` | |
| `GET` | `/clients/:client_id/timeline-entries` | `?limit&offset` |
| `GET` | `/clients/:client_id/timeline-entries/by-kind` | `?limit&offset&kind` |
| `PUT` | `/timeline-entries/:id` | |
| `DELETE` | `/timeline-entries/:id` | |
| `POST` | `/reminders` | |
| `GET` | `/reminders` | `?limit&offset` |
| `GET` | `/reminders/by-state` | `?limit&offset&state` |
| `GET` | `/reminders/:id` | |
| `GET` | `/clients/:client_id/reminders` | `?limit&offset` |
| `PUT` | `/reminders/:id` | |
| `PUT` | `/reminders/:id/complete` | same body with `state: "done"` and `completed_at` |
| `DELETE` | `/reminders/:id` | |
| `POST` | `/settings` | |
| `GET` | `/settings` | `?limit&offset` |
| `PUT` | `/settings/:id` | |
| `GET` | `/app` | dev-mode live API docs page |

Errors: `404` when a record isn't found, `500` on a storage failure. Those
two are hardcoded by Trust and can't be remapped.

### Example

```bash
curl -X POST localhost:3000/clients -H 'content-type: application/json' -d '{
  "id": 0, "kind": "company", "name": "Boulangerie Martin",
  "legal_name": "SARL Martin", "siret": "81234567800017",
  "website": "https://martin.fr", "sector": "Commerce",
  "address": "12 rue des Lilas, Lyon", "stage_id": 3,
  "state": "prospect", "source": "Recommandation", "notes": "",
  "created_at": 1757404800, "updated_at": 1757404800, "deleted": 0
}'

curl 'localhost:3000/clients?limit=20&offset=0&deleted=0'
```

---

## The dashboard

`web/` is a Next.js app in French. Screens: **Tableau de bord** (rappels du
jour, pipeline, activité récente, clients à relancer), **Clients** (list with
search and filters), **fiche client** (aperçu / historique / contacts /
rappels), **Pipeline** (kanban, drag to move), **Rappels**, **Messagerie**
(the `contact@skalable.fr` inbox — read, reply, send), **Assistant** (a chat
that reads and writes the CRM through tools), **Réglages**.

The browser never talks to `:3000` directly. The generated axum server sends
no CORS headers, so `web/next.config.ts` rewrites `/api/*` to it and every
request stays same-origin. `API_ORIGIN` overrides the target.

### What it has to do itself

Trust generates storage plumbing, not business logic. Four things the plan
asks for cannot come from the backend, so the frontend does them — all four
live in `web/src/lib/derive.ts` and `web/src/lib/actions.ts`, covered by
`./dev.sh check`:

1. **System timeline entries.** Nothing runs server-side when a stage
   changes, so `moveClientToStage` does two writes: the client row, then a
   `kind: "system"` timeline entry recording the move. The client detail page
   and the pipeline board both go through that one helper so they can't
   drift.
2. **Ordering.** Trust's `list` has no `ORDER BY`, so `byOccurredDesc` /
   `byDueAsc` sort after fetching.
3. **Reminders due today or overdue.** Filters are equality-only — there is
   no `due_at <= now` — so `bucketReminders` splits pending reminders into
   overdue / today / this week / later in the browser.
4. **"Clients à relancer".** Same reason, plus it spans two entities.
   `clientsToRelance` joins clients against the timeline and applies
   `relance_threshold_days` from `/settings`.

### Backend quirks the API client absorbs

`web/src/lib/api.ts` is the only place that knows about them, so no component
deals with any of this: `POST` bodies need a throwaway `"id": 0`; `PUT` needs
every field except `id`; lists need explicit `limit`/`offset`; the timeline
collection really is called `timeline_entrys`; and `deleted=0` has to be
passed or archived clients come back too.

Two smaller consequences: `GET /clients/:client_id/tags` returns join rows
(`{client_id, tag_id}`), so the client resolves names against `/tags`; and
`deleted=0` is a filter the caller must remember to pass — nothing enforces
it, so a list route called without it will include archived clients.

### The mailbox

**Messagerie** reads and sends `contact@skalable.fr` — a real mailbox at OVH,
reached over IMAP and SMTP the way any mail client would, not through a
provider API. Nothing about it touches the Trust backend: the whole thing is
`web/src/lib/mail.ts` (server-only: `imapflow`, `nodemailer`, `mailparser`)
behind eight route handlers under `/mailbox/*`, and the components in
`web/src/components/mail/`.

`/mailbox/*` rather than `/api/*` because that prefix is rewritten wholesale
to the Trust API; the auth proxy gates it like any page and answers XHRs with
a JSON 401.

| Method | Path | |
|---|---|---|
| `GET` | `/mailbox/folders` | folders with unread counts, plus the address |
| `GET` | `/mailbox/messages` | `?folder&offset` — 50 envelopes, newest first |
| `GET` | `/mailbox/messages/:uid` | `?folder` — parsed message; marks it read |
| `PATCH` | `/mailbox/messages/:uid` | `{ folder, seen }` |
| `GET` | `/mailbox/messages/:uid/attachments/:index` | `?folder` — always a download |
| `POST` | `/mailbox/send` | `{ to, cc, bcc, subject, text, inReplyTo, references, draft? }` |
| `POST` | `/mailbox/drafts` | same fields plus `replace?: { folder, uid }` — answers the new `{ folder, uid }` |
| `DELETE` | `/mailbox/drafts/:uid` | `?folder` — refuses anything not flagged `\Draft` |
| `POST` | `/mailbox/drafts/:uid/send` | `{ folder }` — sends the draft as saved, files it, removes it; answers with the CRM link it carried |

Things worth knowing:

- **One IMAP session per request**, opened and closed. OVH drops idle
  connections, and a pooled socket that looks open is a worse failure than a
  slower request. Lists poll every minute.
- **Sent mail is copied to the Sent folder over IMAP** after SMTP accepts
  it — SMTP alone leaves no trace. The copy is best-effort (`filed: false`
  in the response) so a failure there never makes you send twice.
- **Drafts live in the mailbox's « Brouillons » folder**, so a mail parked
  from the dashboard is also there in Thunderbird and vice versa. IMAP has
  no in-place edit: a re-save appends the new version and deletes the old
  one, so the uid changes every time and the composer follows the ref the
  server answers with. Sending from a draft removes it (best-effort, like
  the Sent copy). A draft started from a fiche client carries the client
  and contact ids as `X-Skalable-Client` / `X-Skalable-Contact` headers so
  it still lands in the timeline when sent later; the sent mail itself is
  built without them. In « Brouillons » rows can be ticked and sent or
  deleted in bulk: one request per draft, run in sequence, behind a
  confirmation that lists them.
- **« Prospection » writes one cold-outreach draft per client** from the
  templates in `web/src/lib/prospect-templates.ts` — cabinet comptable,
  agence de communication, or a generic one, picked from the client's
  sector and name — addressed to the primary contact with an address and
  linked to the client like any composer draft. It only ever creates
  drafts; each one is reviewed and sent from « Brouillons ». Two modes:
  **Premier contact** for clients never written to from here, and
  **Relance** for those written to at least N days ago (7 by default)
  with nothing on their timeline since — a filed reply, a call or a note
  all count as movement, and a second sent mail means it was relanced
  already. The relance threads under the first mail via the Message-ID
  the timeline entry keeps in `external_ref`.
- **HTML bodies render in a sandboxed iframe** with a per-render CSP nonce:
  no scripts but our own height reporter, no remote images until you click
  « Afficher les images » (that is what a tracking pixel needs), inline
  `cid:` images embedded server-side as data URIs. Attachments are served
  `Content-Disposition: attachment`, never inline, so an HTML attachment
  cannot run in the dashboard's origin.
- **CRM hooks.** A contact's address on the fiche client opens the composer
  instead of `mailto:`, and the sent mail lands in that client's history as a
  `kind: "email", source: "mailbox"` entry; a received mail can be filed to
  a client with « Enregistrer dans l'historique », which pre-selects the
  contact whose address matches the sender. `external_ref` holds the
  Message-ID in both cases.

Configuration is two environment variables, `MAIL_ADDRESS` and
`MAIL_PASSWORD` (`web/.env.local` locally, `/etc/client-manager/web-env` on the server —
see [DEPLOYMENT.md](DEPLOYMENT.md) section 8). Unset, the screen explains
what to add and everything else is unaffected.

### The assistant

**Assistant** is a chat that does the CRM's work by calling tools rather than
by generating SQL or driving the UI. « Ajoute Boulangerie Martin à Lyon,
cherche ce qu'ils font, et prépare un premier contact » is three tool calls and
a web search.

Each turn is a **`claude -p` subprocess** — the same binary the CLI is, in
print mode, streaming `stream-json` back on stdout. Nothing is bundled and no
API key is involved: the subprocess resolves its own credentials, so the whole
thing is paid for by the Claude subscription. The tools reach it the other way
round. The subprocess is handed `--mcp-config` pointing at **this server's own
`/agent/mcp` endpoint** over loopback, so the tools still run in-process —
`crm_draft_mail` calls `saveDraft()` from `mail.ts` directly — and the only
thing that crosses a process boundary is JSON.

| Path | |
|---|---|
| `web/src/lib/agent/crm-tools.ts` | the 25 tools |
| `web/src/lib/agent/run.ts` | spawns `claude -p`, parses its stream — **the seam** |
| `web/src/lib/agent/tool.ts` | `tool()`, the schema and the validation |
| `web/src/lib/agent/config.ts` | credentials, the subprocess environment |
| `web/src/lib/agent/prompt.ts` | the French system prompt |
| `web/src/lib/agent/events.ts` | `AgentEvent`, the contract with the route and the UI |
| `web/src/app/agent/chat/route.ts` | `POST`, answers Server-Sent Events |
| `web/src/app/agent/mcp/route.ts` | the MCP server the subprocess calls into |
| `web/src/app/agent/approve/route.ts` | answers one confirmation |
| `web/src/components/agent/` | the chat |

`run.ts` is a seam on purpose. Everything else speaks `AgentEvent`, so a
different runtime — the Agent SDK, say, which is what the first version used —
is a rewrite of that one file.

**What it may do.** Reads are free. Creating a client, a contact, a note, a
reminder or a tag happens directly. Archiving and the three deletes stop and
ask, in the chat, before anything is written: Claude Code is started with
`--permission-prompt-tool` naming an MCP tool of ours, which pushes an
`approval` event onto the stream and waits for `/agent/approve`. And **it
cannot send mail** — `crm_draft_mail` writes into « Brouillons » and there is
no send tool at all, which is the same rule « Prospection » already follows.

Five things about it are worth knowing before changing it:

- **Stage and state changes go through `actions-core.ts`**, not
  `crm_update_client`, because they owe the paired `kind: "system"` timeline
  entry. Nothing runs server-side when a row changes, so an agent that writes
  the client row alone leaves no trace of the decision. That is why
  `actions.ts` was split: the writes are shared with the pipeline board, the
  SWR invalidation is not.
- **The four destructive tools are absent from `--allowedTools`.** An entry
  there is approved *before* the permission prompt is consulted, so a
  `mcp__crm__*` wildcard silently turns every confirmation into a yes. For the
  same reason the permission mode is `default` and not `dontAsk` — `dontAsk`
  denies anything that would prompt, and the confirmation *is* the prompt.
- **`/agent/mcp` has no cookie.** The caller is a subprocess. It authenticates
  with a 192-bit secret minted per turn — which is also how a request finds
  *its* run, and with it the tool set whose `touched` collector belongs to this
  turn — and it refuses any request whose `X-Forwarded-For` chain names an
  address that is not loopback, which is every request from outside the box.
- **Every write tool records what it touched**, and the turn ends with one
  `invalidate` event naming the SWR keys. Without it the agent adds a client
  and the list beside the chat keeps showing the old one, which reads as the
  agent having failed.
- **`--restricted`** is what keeps a hook or an MCP server in `~/.claude`
  from steering this: it ignores the user's settings files and removes every
  code-running tool. `WebSearch` and `WebFetch` are named back in with
  `--tools`.

Configuration is the `claude` binary on the machine and one environment
variable, `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` (`web/.env.local`
locally, `/etc/client-manager/web-env` on the server — see [DEPLOYMENT.md](DEPLOYMENT.md)
section 9). Unset, the screen says so and everything else is unaffected.
Locally it is not even needed: an interactive `claude` login leaves
credentials the subprocess finds on its own.

## Deliberate gaps

- **The API itself is unauthenticated.** Every Trust route is open; the gate
  is in the dashboard (`web/src/proxy.ts`, a signed session cookie) and it
  covers `/api/*` because that prefix is a Next rewrite. In production the API
  binds to `127.0.0.1` and is only reachable through the dashboard. Locally,
  do not expose it beyond localhost. It is still one shared password — see
  [DEPLOYMENT.md](DEPLOYMENT.md) section 3.
- **One email and one phone per contact.** The plan wanted lists; Trust has
  no array type. Additional addresses would need a `contact_channels` entity.
- **No cascade.** Deleting a client's row does not touch its contacts,
  timeline or reminders — separate databases, no foreign keys. Archiving
  (`deleted: 1`) is the intended path and leaves everything in place.
- **The assistant's conversations are not in the CRM.** The transcript is the
  CLI's, on disk under `CLAUDE_CONFIG_DIR`; the browser keeps only the session
  id, so a reload starts a fresh chat. Anything worth keeping is written to the
  client's timeline, which is where this app says the record lives. A
  `conversations` entity would mean a `.tr` change and a `schema.sql`
  migration.
