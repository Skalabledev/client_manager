// Mirrors the entities declared in ../../client_manager.tr.
//
// Trust's type system has no booleans, dates, enums or nulls, so the wire
// format uses Int for all three: 0/1 for flags, Unix epoch seconds for
// timestamps, and plain strings for enums. The literal unions below are a
// frontend-only convention — the backend accepts any string.

export type ClientKind = "company" | "individual";
export type ClientState = "prospect" | "active" | "dormant" | "lost";
export type TimelineKind = "note" | "call" | "meeting" | "email" | "system";
// "mailbox" marks entries written from the Messagerie screen — a mail sent
// from a contact card, or a received one filed against a client. Their
// external_ref holds the Message-ID.
export type TimelineSource = "manual" | "system" | "gmail" | "mailbox";
export type ReminderState = "pending" | "done" | "snoozed";

export const CLIENT_KINDS: { value: ClientKind; label: string }[] = [
  { value: "company", label: "Entreprise" },
  { value: "individual", label: "Particulier" },
];

export const CLIENT_STATES: { value: ClientState; label: string }[] = [
  { value: "prospect", label: "Prospect" },
  { value: "active", label: "Client actif" },
  { value: "dormant", label: "En sommeil" },
  { value: "lost", label: "Perdu" },
];

export const TIMELINE_KINDS: { value: TimelineKind; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "call", label: "Appel" },
  { value: "meeting", label: "Rendez-vous" },
  { value: "email", label: "E-mail" },
  { value: "system", label: "Système" },
];

export type PipelineStage = {
  id: number;
  name: string;
  position: number;
  is_won: number;
  is_lost: number;
};

export type Client = {
  id: number;
  kind: ClientKind;
  name: string;
  legal_name: string;
  siret: string;
  website: string;
  sector: string;
  address: string;
  stage_id: number;
  state: ClientState;
  source: string;
  notes: string;
  created_at: number;
  updated_at: number;
  deleted: number;
};

export type Contact = {
  id: number;
  client_id: number;
  first_name: string;
  last_name: string;
  role: string;
  email: string;
  phone: string;
  is_primary: number;
  notes: string;
  created_at: number;
};

export type Tag = { id: number; name: string };

export type ClientTag = { id: number; client_id: number; tag_id: number };

export type TimelineEntry = {
  id: number;
  client_id: number;
  contact_id: number;
  kind: TimelineKind;
  source: TimelineSource;
  subject: string;
  content: string;
  duration_minutes: number;
  occurred_at: number;
  created_at: number;
  external_ref: string;
};

export type Reminder = {
  id: number;
  client_id: number;
  contact_id: number;
  title: string;
  notes: string;
  due_at: number;
  state: ReminderState;
  snoozed_until: number;
  recurrence: string;
  created_at: number;
  completed_at: number;
};

export type AppSetting = { id: number; key: string; value: string };

/** Every entity is created without an id and updated without one too. */
export type New<T> = Omit<T, "id">;
