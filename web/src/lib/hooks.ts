"use client";

import useSWR, { mutate as globalMutate } from "swr";
import { api } from "./api";
import { settingValue } from "./derive";
import { MailboxError, mailbox } from "./mailbox";

// Cache keys are plain strings so any mutation can invalidate exactly what it
// touched. Trust gives each entity its own database with no cascade, so a
// write to one entity never invalidates another's list — except through the
// derived dashboard views, which read several at once.
export const K = {
  stages: "stages",
  clients: "clients",
  archivedClients: "clients:archived",
  tags: "tags",
  timeline: "timeline",
  reminders: "reminders",
  settings: "settings",
  clientContacts: (id: number) => `client:${id}:contacts`,
  clientTimeline: (id: number) => `client:${id}:timeline`,
  clientReminders: (id: number) => `client:${id}:reminders`,
  clientTags: (id: number) => `client:${id}:tags`,
  mailFolders: "mail:folders",
  mailPage: (folder: string, offset: number) => `mail:${folder}:${offset}`,
  mailMessage: (folder: string, uid: number) => `mail:${folder}:msg:${uid}`,
} as const;

export const useStages = () => useSWR(K.stages, api.stages.list);
export const useClients = () => useSWR(K.clients, api.clients.list);
export const useArchivedClients = () =>
  useSWR(K.archivedClients, api.clients.archived);
export const useTags = () => useSWR(K.tags, api.tags.list);
export const useTimeline = () => useSWR(K.timeline, api.timeline.all);
export const useReminders = () => useSWR(K.reminders, api.reminders.all);
export const useSettings = () => useSWR(K.settings, api.settings.list);

export const useClient = (id: number) =>
  useSWR(id ? `client:${id}` : null, () => api.clients.get(id));

export const useClientContacts = (id: number) =>
  useSWR(id ? K.clientContacts(id) : null, () => api.contacts.forClient(id));

export const useClientTimeline = (id: number) =>
  useSWR(id ? K.clientTimeline(id) : null, () => api.timeline.forClient(id));

export const useClientReminders = (id: number) =>
  useSWR(id ? K.clientReminders(id) : null, () => api.reminders.forClient(id));

export const useClientTags = (id: number) =>
  useSWR(id ? K.clientTags(id) : null, () => api.tags.forClient(id));

// The mailbox is remote and slow-ish (one IMAP session per call), so the
// list polls once a minute rather than on every focus, and a "not
// configured" answer is final — retrying it would only spam the log.
const MAIL_SWR = {
  refreshInterval: 60_000,
  revalidateOnFocus: false,
  shouldRetryOnError: (error: unknown) =>
    !(error instanceof MailboxError && !error.configured),
};

export const useMailFolders = () =>
  useSWR(K.mailFolders, mailbox.folders, MAIL_SWR);

export const useMailPage = (folder: string, offset: number) =>
  useSWR(K.mailPage(folder, offset), () => mailbox.list(folder, offset), {
    ...MAIL_SWR,
    keepPreviousData: true,
  });

export const useMailMessage = (folder: string, uid: number | null) =>
  useSWR(
    uid ? K.mailMessage(folder, uid) : null,
    () => mailbox.get(folder, uid as number),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

/** After a send, a flag change, or a folder switch: every mail view. */
export const revalidateMail = () =>
  globalMutate((key) => typeof key === "string" && key.startsWith("mail:"));

/** The "clients à relancer" threshold, stored in app_settings. */
export function useRelanceThreshold() {
  const { data } = useSettings();
  return Number(settingValue(data, "relance_threshold_days", "30")) || 30;
}

/** Refresh everything a client detail page shows, plus the global rollups. */
export async function revalidateClient(id: number) {
  await Promise.all([
    globalMutate(`client:${id}`),
    globalMutate(K.clientContacts(id)),
    globalMutate(K.clientTimeline(id)),
    globalMutate(K.clientReminders(id)),
    globalMutate(K.clientTags(id)),
    globalMutate(K.clients),
    globalMutate(K.timeline),
    globalMutate(K.reminders),
  ]);
}

export const revalidate = (...keys: string[]) =>
  Promise.all(keys.map((k) => globalMutate(k)));
