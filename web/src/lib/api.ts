import type {
  AppSetting,
  Client,
  ClientTag,
  Contact,
  New,
  PipelineStage,
  Reminder,
  Tag,
  TimelineEntry,
} from "./types";

// Two callers, one wire format. From the browser the base is "/api", which
// next.config.ts rewrites to the Trust API — the rewrite exists because the
// generated axum server sends no CORS headers, so the browser can only reach
// it same-origin. From the server (the assistant's tools) there is no rewrite
// and no origin to be same as, so the base is the API's absolute URL.
//
// Everything the backend is strange about is encoded once, here. A second
// implementation of it is the most likely way for a caller to break.
export function createApi(base: string) {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(
        res.status,
        res.status === 404
          ? "Introuvable"
          : `Erreur ${res.status}${body ? ` — ${body.slice(0, 200)}` : ""}`,
      );
    }

    return (await res.json()) as T;
  }

  return {
    stages: {
      list: () =>
        request<{ pipeline_stages: PipelineStage[] }>(
          `/pipeline-stages?${list()}`,
        ).then((r) => r.pipeline_stages),
      create: (data: New<PipelineStage>) =>
        request<{ pipeline_stage: PipelineStage }>("/pipeline-stages", {
          method: "POST",
          body: created(data),
        }),
      update: (id: number, data: New<PipelineStage>) =>
        request<{ pipeline_stage: PipelineStage }>(`/pipeline-stages/${id}`, {
          method: "PUT",
          body: replaced(data),
        }),
      remove: (id: number) =>
        request<unknown>(`/pipeline-stages/${id}`, { method: "DELETE" }),
    },

    clients: {
      // `deleted=0` is a filter the caller must remember: nothing server-side
      // hides archived clients, so omitting it silently includes them.
      list: () =>
        request<{ clients: Client[] }>(`/clients?${list({ deleted: 0 })}`).then(
          (r) => r.clients,
        ),
      archived: () =>
        request<{ clients: Client[] }>(`/clients?${list({ deleted: 1 })}`).then(
          (r) => r.clients,
        ),
      byState: (state: string) =>
        request<{ clients: Client[] }>(
          `/clients/by-state?${list({ state, deleted: 0 })}`,
        ).then((r) => r.clients),
      byStage: (stageId: number) =>
        request<{ clients: Client[] }>(
          `/clients/by-stage?${list({ stage_id: stageId, deleted: 0 })}`,
        ).then((r) => r.clients),
      get: (id: number) =>
        request<{ client: Client }>(`/clients/${id}`).then((r) => r.client),
      create: (data: New<Client>) =>
        request<{ client: Client }>("/clients", {
          method: "POST",
          body: created(data),
        }).then((r) => r.client),
      update: (id: number, data: New<Client>) =>
        request<{ client: Client }>(`/clients/${id}`, {
          method: "PUT",
          body: replaced(data),
        }).then((r) => r.client),
      archive: (id: number, data: New<Client>) =>
        request<{ client: Client }>(`/clients/${id}/archive`, {
          method: "PUT",
          body: replaced({ ...data, deleted: 1 }),
        }).then((r) => r.client),
    },

    contacts: {
      forClient: (clientId: number) =>
        request<{ contacts: Contact[] }>(
          `/clients/${clientId}/contacts?${list()}`,
        ).then((r) => r.contacts),
      get: (id: number) =>
        request<{ contact: Contact }>(`/contacts/${id}`).then((r) => r.contact),
      create: (data: New<Contact>) =>
        request<{ contact: Contact }>("/contacts", {
          method: "POST",
          body: created(data),
        }).then((r) => r.contact),
      update: (id: number, data: New<Contact>) =>
        request<{ contact: Contact }>(`/contacts/${id}`, {
          method: "PUT",
          body: replaced(data),
        }).then((r) => r.contact),
      remove: (id: number) =>
        request<unknown>(`/contacts/${id}`, { method: "DELETE" }),
    },

    tags: {
      list: () =>
        request<{ tags: Tag[] }>(`/tags?${list()}`).then((r) => r.tags),
      create: (data: New<Tag>) =>
        request<{ tag: Tag }>("/tags", { method: "POST", body: created(data) }),
      remove: (id: number) =>
        request<unknown>(`/tags/${id}`, { method: "DELETE" }),
      forClient: (clientId: number) =>
        request<{ client_tags: ClientTag[] }>(
          `/clients/${clientId}/tags?${list()}`,
        ).then((r) => r.client_tags),
      attach: (data: New<ClientTag>) =>
        request<{ client_tag: ClientTag }>("/client-tags", {
          method: "POST",
          body: created(data),
        }),
      detach: (clientTagId: number) =>
        request<unknown>(`/client-tags/${clientTagId}`, { method: "DELETE" }),
    },

    timeline: {
      // Note the field name: Trust pluralises by appending a flat "s", so the
      // collection really is `timeline_entrys`.
      all: () =>
        request<{ timeline_entrys: TimelineEntry[] }>(
          `/timeline-entries?${list()}`,
        ).then((r) => r.timeline_entrys),
      forClient: (clientId: number) =>
        request<{ timeline_entrys: TimelineEntry[] }>(
          `/clients/${clientId}/timeline-entries?${list()}`,
        ).then((r) => r.timeline_entrys),
      create: (data: New<TimelineEntry>) =>
        request<{ timeline_entry: TimelineEntry }>("/timeline-entries", {
          method: "POST",
          body: created(data),
        }).then((r) => r.timeline_entry),
      update: (id: number, data: New<TimelineEntry>) =>
        request<{ timeline_entry: TimelineEntry }>(`/timeline-entries/${id}`, {
          method: "PUT",
          body: replaced(data),
        }),
      remove: (id: number) =>
        request<unknown>(`/timeline-entries/${id}`, { method: "DELETE" }),
    },

    reminders: {
      all: () =>
        request<{ reminders: Reminder[] }>(`/reminders?${list()}`).then(
          (r) => r.reminders,
        ),
      byState: (state: string) =>
        request<{ reminders: Reminder[] }>(
          `/reminders/by-state?${list({ state })}`,
        ).then((r) => r.reminders),
      forClient: (clientId: number) =>
        request<{ reminders: Reminder[] }>(
          `/clients/${clientId}/reminders?${list()}`,
        ).then((r) => r.reminders),
      get: (id: number) =>
        request<{ reminder: Reminder }>(`/reminders/${id}`).then(
          (r) => r.reminder,
        ),
      create: (data: New<Reminder>) =>
        request<{ reminder: Reminder }>("/reminders", {
          method: "POST",
          body: created(data),
        }).then((r) => r.reminder),
      update: (id: number, data: New<Reminder>) =>
        request<{ reminder: Reminder }>(`/reminders/${id}`, {
          method: "PUT",
          body: replaced(data),
        }).then((r) => r.reminder),
      complete: (id: number, data: New<Reminder>, at: number) =>
        request<{ reminder: Reminder }>(`/reminders/${id}/complete`, {
          method: "PUT",
          body: replaced({
            ...data,
            state: "done" as const,
            completed_at: at,
          }),
        }).then((r) => r.reminder),
      remove: (id: number) =>
        request<unknown>(`/reminders/${id}`, { method: "DELETE" }),
    },

    settings: {
      list: () =>
        request<{ app_settings: AppSetting[] }>(`/settings?${list()}`).then(
          (r) => r.app_settings,
        ),
      create: (data: New<AppSetting>) =>
        request<{ app_setting: AppSetting }>("/settings", {
          method: "POST",
          body: created(data),
        }),
      update: (id: number, data: New<AppSetting>) =>
        request<{ app_setting: AppSetting }>(`/settings/${id}`, {
          method: "PUT",
          body: replaced(data),
        }),
    },
  };
}

/** What every caller passes around. Identical for the browser and the server. */
export type CrmApi = ReturnType<typeof createApi>;

// The backend has no ORDER BY and no LIMIT-less list route, so every list
// call must pass a bound. Single-user data volumes stay far below this.
export const PAGE = 500;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const qs = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") q.set(k, String(v));
  }
  return q.toString();
};

const list = (extra: Record<string, string | number | undefined> = {}) =>
  qs({ limit: PAGE, offset: 0, ...extra });

// A POST body must carry an `id` field: the generated deserializer requires
// it, and the INSERT then ignores it because Postgres assigns the real id.
const created = <T>(data: New<T>) => JSON.stringify({ ...data, id: 0 });

// A PUT body carries every field except `id`, which comes from the path.
// There are no partial updates — always send the whole record back.
const replaced = <T>(data: New<T>) => JSON.stringify(data);

/** The browser's instance. Goes through the /api/* rewrite. */
export const api = createApi("/api");
