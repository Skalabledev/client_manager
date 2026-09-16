// The SWR cache keys, kept out of hooks.ts because that file is "use client"
// and the assistant's tools — which run on the server — need to name the same
// keys when they report what a turn wrote.
//
// Trust gives each entity its own database with no cascade, so a write to one
// entity never invalidates another's list, except through the derived
// dashboard views that read several at once. Hence keys this granular.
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

/**
 * Not an SWR key: the marker a tool uses to say "some mail view changed".
 * Which one depends on the folder and the offset the user happens to be
 * looking at, so the browser answers it with revalidateMail() rather than
 * trying to name a key the server cannot know.
 */
export const MAIL_TOUCH = "mail";
