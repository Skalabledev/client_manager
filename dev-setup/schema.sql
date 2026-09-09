-- Provisions the 8 per-infra databases the generated API expects. Trust
-- creates one database per `psql` infra, named after the entity lowercased,
-- and reaches it through <INFRA_NAME>_DB_URL (see out/main/.env).
--
-- Trust generates no migrations, so this file is hand-written from the
-- domain structs in out/main/src/domains/*.rs. Two things must stay in sync
-- with generated code, or every call against the table fails:
--
--   1. id must be GENERATED ALWAYS AS IDENTITY. The generated save_one
--      INSERT never lists `id` as a column, so Postgres has to assign it.
--   2. Table names come from Trust's flat "snake_case + trailing s" rule,
--      which is why TimelineEntry's table is `timeline_entrys`, not
--      `timeline_entries`. Renaming it here breaks the generated SQL.
--
-- Runs automatically via docker-entrypoint-initdb.d the first time the
-- postgres container initializes its data volume. To re-apply after an
-- edit: docker compose down -v && docker compose up -d

CREATE DATABASE pipelinestage;
\c pipelinestage
CREATE TABLE pipeline_stages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    position BIGINT NOT NULL,
    is_won BIGINT NOT NULL,
    is_lost BIGINT NOT NULL
);

CREATE DATABASE client;
\c client
CREATE TABLE clients (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    legal_name TEXT NOT NULL,
    siret TEXT NOT NULL,
    website TEXT NOT NULL,
    sector TEXT NOT NULL,
    address TEXT NOT NULL,
    stage_id BIGINT NOT NULL,
    state TEXT NOT NULL,
    source TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    deleted BIGINT NOT NULL
);
CREATE INDEX clients_state_idx ON clients (state, deleted);
CREATE INDEX clients_stage_idx ON clients (stage_id, deleted);

CREATE DATABASE contact;
\c contact
CREATE TABLE contacts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    client_id BIGINT NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    is_primary BIGINT NOT NULL,
    notes TEXT NOT NULL,
    created_at BIGINT NOT NULL
);
CREATE INDEX contacts_client_idx ON contacts (client_id);

CREATE DATABASE tag;
\c tag
CREATE TABLE tags (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE DATABASE clienttag;
\c clienttag
CREATE TABLE client_tags (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    client_id BIGINT NOT NULL,
    tag_id BIGINT NOT NULL
);
CREATE INDEX client_tags_client_idx ON client_tags (client_id);

CREATE DATABASE timelineentry;
\c timelineentry
CREATE TABLE timeline_entrys (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    client_id BIGINT NOT NULL,
    contact_id BIGINT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    subject TEXT NOT NULL,
    content TEXT NOT NULL,
    duration_minutes BIGINT NOT NULL,
    occurred_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL,
    external_ref TEXT NOT NULL
);
CREATE INDEX timeline_entrys_client_idx ON timeline_entrys (client_id, occurred_at DESC);
CREATE INDEX timeline_entrys_client_kind_idx ON timeline_entrys (client_id, kind);

CREATE DATABASE reminder;
\c reminder
CREATE TABLE reminders (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    client_id BIGINT NOT NULL,
    contact_id BIGINT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    due_at BIGINT NOT NULL,
    state TEXT NOT NULL,
    snoozed_until BIGINT NOT NULL,
    recurrence TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    completed_at BIGINT NOT NULL
);
CREATE INDEX reminders_state_due_idx ON reminders (state, due_at);
CREATE INDEX reminders_client_idx ON reminders (client_id);

CREATE DATABASE appsetting;
\c appsetting
CREATE TABLE app_settings (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    key TEXT NOT NULL,
    value TEXT NOT NULL
);
CREATE UNIQUE INDEX app_settings_key_idx ON app_settings (key);
