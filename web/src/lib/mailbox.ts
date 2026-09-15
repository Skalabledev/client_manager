import type {
  DraftRef,
  MailFolder,
  MailListPage,
  MailMessage,
  OutgoingMail,
  SentDraft,
} from "./mail-types";

// The browser half of the mailbox. Talks to the /mailbox/* route handlers,
// which are ours (not the Trust API), so none of api.ts's quirks apply:
// responses are plain objects and errors carry a French `error` string.

export class MailboxError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** False when the server has no MAIL_ADDRESS / MAIL_PASSWORD. */
    readonly configured = true,
  ) {
    super(message);
    this.name = "MailboxError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      configured?: boolean;
    };
    throw new MailboxError(
      res.status,
      body.error ?? `Erreur ${res.status}`,
      body.configured !== false,
    );
  }

  return (await res.json()) as T;
}

const q = (params: Record<string, string | number>) =>
  new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
  ).toString();

export const mailbox = {
  folders: () =>
    request<{ address: string; folders: MailFolder[] }>("/mailbox/folders"),

  list: (folder: string, offset = 0) =>
    request<MailListPage>(`/mailbox/messages?${q({ folder, offset })}`),

  get: (folder: string, uid: number) =>
    request<MailMessage>(`/mailbox/messages/${uid}?${q({ folder })}`),

  setSeen: (folder: string, uid: number, seen: boolean) =>
    request<{ ok: true }>(`/mailbox/messages/${uid}`, {
      method: "PATCH",
      body: JSON.stringify({ folder, seen }),
    }),

  /** Sends, and removes the draft it came from when given one. */
  send: (mail: OutgoingMail, draft?: DraftRef) =>
    request<{ messageId: string; filed: boolean }>("/mailbox/send", {
      method: "POST",
      body: JSON.stringify({ ...mail, draft }),
    }),

  /** Files the mail in « Brouillons ». Pass the previous ref to re-save;
   * the answer is the new ref, which supersedes it. */
  saveDraft: (mail: OutgoingMail, replace?: DraftRef) =>
    request<DraftRef>("/mailbox/drafts", {
      method: "POST",
      body: JSON.stringify({ ...mail, replace }),
    }),

  /** Sends a saved draft as it stands and removes it. */
  sendDraft: (ref: DraftRef) =>
    request<SentDraft>(`/mailbox/drafts/${ref.uid}/send`, {
      method: "POST",
      body: JSON.stringify({ folder: ref.folder }),
    }),

  deleteDraft: (ref: DraftRef) =>
    request<{ ok: true }>(
      `/mailbox/drafts/${ref.uid}?${q({ folder: ref.folder })}`,
      { method: "DELETE" },
    ),

  attachmentUrl: (folder: string, uid: number, index: number) =>
    `/mailbox/messages/${uid}/attachments/${index}?${q({ folder })}`,
};

/** "Re: Devis" — but never "Re: Re: Devis". */
export const replySubject = (subject: string) =>
  /^\s*re\s*:/i.test(subject) ? subject : `Re: ${subject}`.trim();

/** The original, quoted the way every mail client does it. */
export function quoteForReply(m: MailMessage, dateLabel: string): string {
  const who = m.from[0]
    ? m.from[0].name
      ? `${m.from[0].name} <${m.from[0].address}>`
      : m.from[0].address
    : "";
  const quoted = m.text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\n\nLe ${dateLabel}, ${who} a écrit :\n${quoted}\n`;
}
