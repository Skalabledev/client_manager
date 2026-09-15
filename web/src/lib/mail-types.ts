// Wire types for the mailbox, shared by the /mailbox/* route handlers and the
// components that call them. Nothing here touches IMAP — that lives in
// mail.ts, which must never be imported from a client component.
//
// Dates are Unix epoch seconds, like everything else in the app, so the
// helpers in format.ts apply unchanged.

export type MailAddress = { name: string; address: string };

export type MailFolderRole =
  | "inbox"
  | "sent"
  | "drafts"
  | "trash"
  | "junk"
  | "archive"
  | "other";

export type MailFolder = {
  path: string;
  name: string;
  role: MailFolderRole;
  total: number;
  unseen: number;
};

/** One row of a folder listing — the envelope only, no body. */
export type MailSummary = {
  uid: number;
  subject: string;
  from: MailAddress[];
  to: MailAddress[];
  date: number;
  seen: boolean;
  hasAttachments: boolean;
  size: number;
};

export type MailListPage = {
  folder: string;
  total: number;
  offset: number;
  messages: MailSummary[];
};

export type MailAttachment = {
  index: number;
  filename: string;
  contentType: string;
  size: number;
  /** Inline images referenced by `cid:` are already embedded in `html`. */
  inline: boolean;
};

export type MailMessage = {
  uid: number;
  folder: string;
  messageId: string;
  inReplyTo: string;
  references: string[];
  subject: string;
  from: MailAddress[];
  replyTo: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  date: number;
  text: string;
  html: string;
  attachments: MailAttachment[];
  /** The CRM link a draft was saved with (see OutgoingMail); 0 otherwise. */
  clientId: number;
  contactId: number;
};

/** Where a saved draft sits in the mailbox. A re-save moves it to a new
 * uid (IMAP has no in-place update), so callers must keep the latest. */
export type DraftRef = { folder: string; uid: number };

/** What /mailbox/drafts/:uid/send answers: the send result plus what went
 * out and the CRM link the draft carried. */
export type SentDraft = {
  messageId: string;
  filed: boolean;
  clientId: number;
  contactId: number;
  subject: string;
  to: string;
  text: string;
};

export type OutgoingMail = {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  /** The client card the mail is written from, so that sending it — even
   * days later, from a draft — files it in that client's timeline. */
  clientId?: number;
  contactId?: number;
};

export const FOLDER_LABELS: Record<MailFolderRole, string> = {
  inbox: "Boîte de réception",
  sent: "Envoyés",
  drafts: "Brouillons",
  trash: "Corbeille",
  junk: "Indésirables",
  archive: "Archives",
  other: "",
};

export const folderLabel = (folder: MailFolder) =>
  FOLDER_LABELS[folder.role] || folder.name;

/** "Marie Dupont" when there is a name, the bare address otherwise. */
export const displayAddress = (a: MailAddress) => a.name || a.address;

/** `Marie Dupont <marie@ex.fr>` — the form the composer's "À" field takes. */
export const formatAddress = (a: MailAddress) =>
  a.name ? `${a.name} <${a.address}>` : a.address;
