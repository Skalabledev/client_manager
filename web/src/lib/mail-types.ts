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
};

export type OutgoingMail = {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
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
