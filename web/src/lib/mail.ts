import { Resolver } from "node:dns/promises";
import {
  type FetchMessageObject,
  ImapFlow,
  type MessageAddressObject,
  type MessageStructureObject,
} from "imapflow";
import { type AddressObject, type ParsedMail, simpleParser } from "mailparser";
import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

import {
  type DraftRef,
  formatAddress,
  type MailAddress,
  type MailAttachment,
  type MailFolder,
  type MailFolderRole,
  type MailListPage,
  type MailMessage,
  type MailSummary,
  type OutgoingMail,
  type SentDraft,
} from "./mail-types";

// The mailbox lives at OVH (that is where skalable.fr's MX points), so the
// dashboard reads it over IMAP and sends through SMTP like any mail client
// would. There is no provider API and no OAuth: one address, one password,
// both from the environment. Server-only — never import this from a client
// component.
//
// One connection per request, opened and closed inside withImap. A pooled
// connection would save a round trip but OVH drops idle sessions, and a
// stale socket that looks open is a worse failure than a slower request.

export class MailNotConfigured extends Error {
  constructor() {
    super("MAIL_ADDRESS et MAIL_PASSWORD ne sont pas définis");
    this.name = "MailNotConfigured";
  }
}

export class MailNotFound extends Error {
  constructor(message = "Message introuvable") {
    super(message);
    this.name = "MailNotFound";
  }
}

export class MailInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailInputError";
  }
}

export function mailConfig() {
  const address = process.env.MAIL_ADDRESS ?? "";
  const password = process.env.MAIL_PASSWORD ?? "";
  if (!address || !password) throw new MailNotConfigured();

  return {
    address,
    password,
    // OVH logs in with the address itself; a host that uses a separate
    // username sets MAIL_USER.
    user: process.env.MAIL_USER || address,
    fromName: process.env.MAIL_FROM_NAME || "Skalable",
    // OVH's shared mail platform. Override for a mailbox hosted elsewhere.
    imapHost: process.env.MAIL_IMAP_HOST || "ssl0.ovh.net",
    imapPort: Number(process.env.MAIL_IMAP_PORT) || 993,
    smtpHost: process.env.MAIL_SMTP_HOST || "ssl0.ovh.net",
    smtpPort: Number(process.env.MAIL_SMTP_PORT) || 465,
    // TLS from the first byte. "0" means a plain connection, upgraded with
    // STARTTLS when the server offers it — for a local relay or a test
    // server, never for OVH.
    imapTls: process.env.MAIL_IMAP_TLS !== "0",
    smtpTls: process.env.MAIL_SMTP_TLS !== "0",
  };
}

async function withImap<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const cfg = mailConfig();
  const client = new ImapFlow({
    host: cfg.imapHost,
    port: cfg.imapPort,
    secure: cfg.imapTls,
    auth: { user: cfg.user, pass: cfg.password },
    logger: false,
    // Nothing here waits for new mail, so IDLE would only hold a socket.
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 90_000,
  });
  // An unhandled 'error' event would take the whole server down.
  client.on("error", (error) => console.error("imap:", error.message));

  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}

// --- folders -----------------------------------------------------------------

const ROLE_OF: Record<string, MailFolderRole> = {
  "\\Inbox": "inbox",
  "\\Sent": "sent",
  "\\Drafts": "drafts",
  "\\Trash": "trash",
  "\\Junk": "junk",
  "\\Archive": "archive",
};

const ROLE_ORDER: MailFolderRole[] = [
  "inbox",
  "sent",
  "drafts",
  "archive",
  "junk",
  "trash",
  "other",
];

export async function listFolders(): Promise<MailFolder[]> {
  return withImap(async (client) => {
    const entries = await client.list({
      statusQuery: { messages: true, unseen: true },
    });

    return entries
      .filter((e) => !e.flags.has("\\Noselect"))
      .map<MailFolder>((e) => ({
        path: e.path,
        name: e.name,
        role:
          e.path.toUpperCase() === "INBOX"
            ? "inbox"
            : (ROLE_OF[e.specialUse ?? ""] ?? "other"),
        total: e.status?.messages ?? 0,
        unseen: e.status?.unseen ?? 0,
      }))
      .sort(
        (a, b) =>
          ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
          a.name.localeCompare(b.name, "fr"),
      );
  });
}

// Names OVH and most other hosts use when the server does not advertise
// SPECIAL-USE. Checked in order.
const SENT_CANDIDATES = [
  "Sent",
  "INBOX.Sent",
  "Envoyés",
  "INBOX.Envoyés",
  "Sent Items",
  "Sent Messages",
];
const DRAFTS_CANDIDATES = [
  "Drafts",
  "INBOX.Drafts",
  "Brouillons",
  "INBOX.Brouillons",
];

async function findSpecialFolder(
  client: ImapFlow,
  use: "\\Sent" | "\\Drafts",
  candidates: string[],
): Promise<string | undefined> {
  const entries = await client.list();
  const flagged = entries.find((e) => e.specialUse === use);
  if (flagged) return flagged.path;
  const paths = new Set(entries.map((e) => e.path));
  return candidates.find((p) => paths.has(p));
}

const findSentFolder = (client: ImapFlow) =>
  findSpecialFolder(client, "\\Sent", SENT_CANDIDATES);

/** The Drafts folder, created if the mailbox has none — a fresh OVH box
 * has one, but a draft must have somewhere to go regardless. */
async function ensureDraftsFolder(client: ImapFlow): Promise<string> {
  const found = await findSpecialFolder(client, "\\Drafts", DRAFTS_CANDIDATES);
  if (found) return found;
  const created = await client.mailboxCreate(DRAFTS_CANDIDATES[0]);
  return created.path;
}

/** SELECT, with a folder that does not exist reported as such rather than
 * as a generic IMAP failure. */
async function openFolder(client: ImapFlow, folder: string, readOnly: boolean) {
  try {
    return await client.mailboxOpen(folder, { readOnly });
  } catch (error) {
    const code = (error as { responseStatus?: string }).responseStatus;
    if (code === "NO") throw new MailNotFound("Dossier introuvable");
    throw error;
  }
}

// --- listing ---------------------------------------------------------------

const toAddress = (a: MessageAddressObject): MailAddress => ({
  name: a.name ?? "",
  address: a.address ?? "",
});

const toEpoch = (d: Date | string | undefined) => {
  if (!d) return 0;
  const ms = d instanceof Date ? d.getTime() : Date.parse(d);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
};

/** True when any leaf of the MIME tree is a real attachment — a named part
 * or one the sender flagged as such. Inline images in HTML mail do not
 * count; they render inside the body. */
function hasAttachmentParts(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  if (node.disposition?.toLowerCase() === "attachment") return true;
  if (
    node.dispositionParameters?.filename ||
    (node.parameters?.name && !node.type.startsWith("text/"))
  ) {
    return node.disposition?.toLowerCase() !== "inline";
  }
  return (node.childNodes ?? []).some(hasAttachmentParts);
}

function toSummary(m: FetchMessageObject): MailSummary {
  return {
    uid: m.uid,
    subject: m.envelope?.subject ?? "",
    from: (m.envelope?.from ?? []).map(toAddress),
    to: (m.envelope?.to ?? []).map(toAddress),
    date: toEpoch(m.envelope?.date) || toEpoch(m.internalDate),
    seen: m.flags?.has("\\Seen") ?? false,
    hasAttachments: hasAttachmentParts(m.bodyStructure),
    size: m.size ?? 0,
  };
}

export const LIST_LIMIT = 50;

/**
 * The newest `limit` messages of a folder, skipping `offset` from the top.
 * Pages by sequence number, which IMAP assigns in arrival order, so the last
 * window is the most recent mail — no sort needed and no full-folder fetch.
 */
export async function listMessages(
  folder: string,
  offset = 0,
  limit = LIST_LIMIT,
): Promise<MailListPage> {
  return withImap(async (client) => {
    const box = await openFolder(client, folder, true);
    const total = box.exists;

    const end = total - offset;
    const start = Math.max(1, end - limit + 1);
    if (end < 1) return { folder, total, offset, messages: [] };

    const rows = await client.fetchAll(`${start}:${end}`, {
      uid: true,
      envelope: true,
      flags: true,
      size: true,
      bodyStructure: true,
    });

    return {
      folder,
      total,
      offset,
      messages: rows.map(toSummary).sort((a, b) => b.uid - a.uid),
    };
  });
}

// --- reading ---------------------------------------------------------------

const addressesOf = (
  value: AddressObject | AddressObject[] | undefined,
): MailAddress[] =>
  (Array.isArray(value) ? value : value ? [value] : []).flatMap((v) =>
    v.value.map((a) => ({ name: a.name ?? "", address: a.address ?? "" })),
  );

// Signature logos and the like. Anything bigger stays a plain attachment
// rather than being base64-inlined into the JSON response.
const INLINE_IMAGE_MAX = 2 * 1024 * 1024;

/** Rewrites `cid:` image references to data URIs so the body is
 * self-contained; the reader renders it in a sandboxed frame that cannot
 * fetch anything from us. */
function embedInlineImages(html: string, parsed: ParsedMail): string {
  let out = html;
  for (const a of parsed.attachments) {
    if (!a.cid || !a.contentType.startsWith("image/")) continue;
    if (a.size > INLINE_IMAGE_MAX) continue;
    const uri = `data:${a.contentType};base64,${a.content.toString("base64")}`;
    out = out.split(`cid:${a.cid}`).join(uri);
  }
  return out;
}

/** Good enough for a timeline snippet of an HTML-only mail. Not a renderer. */
function htmlToPlain(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

async function fetchSource(
  client: ImapFlow,
  folder: string,
  uid: number,
): Promise<Buffer> {
  await openFolder(client, folder, false);
  const row = await client.fetchOne(
    String(uid),
    { source: true },
    { uid: true },
  );
  if (!row || !row.source) throw new MailNotFound();
  return row.source;
}

/** A private header we set on drafts, as a non-negative integer. */
function headerInt(parsed: ParsedMail, name: string): number {
  const v = parsed.headers.get(name.toLowerCase());
  const n = typeof v === "string" ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function toMessage(
  folder: string,
  uid: number,
  parsed: ParsedMail,
): MailMessage {
  const rawHtml = parsed.html || parsed.textAsHtml || "";
  const references = Array.isArray(parsed.references)
    ? parsed.references
    : parsed.references
      ? [parsed.references]
      : [];

  return {
    uid,
    folder,
    clientId: headerInt(parsed, CLIENT_HEADER),
    contactId: headerInt(parsed, CONTACT_HEADER),
    messageId: parsed.messageId ?? "",
    inReplyTo: parsed.inReplyTo ?? "",
    references,
    subject: parsed.subject ?? "",
    from: addressesOf(parsed.from),
    replyTo: addressesOf(parsed.replyTo),
    to: addressesOf(parsed.to),
    cc: addressesOf(parsed.cc),
    date: toEpoch(parsed.date),
    text: parsed.text ?? (parsed.html ? htmlToPlain(parsed.html) : ""),
    html: rawHtml ? embedInlineImages(rawHtml, parsed) : "",
    attachments: parsed.attachments.map<MailAttachment>((a, index) => ({
      index,
      filename: a.filename || `piece-jointe-${index + 1}`,
      contentType: a.contentType,
      size: a.size,
      inline: Boolean(a.cid) && a.contentDisposition !== "attachment",
    })),
  };
}

/** Fetches and parses one message, and marks it read — opening it in the
 * dashboard is reading it, the same as in any other client. */
export async function getMessage(
  folder: string,
  uid: number,
): Promise<MailMessage> {
  return withImap(async (client) => {
    const source = await fetchSource(client, folder, uid);
    const parsed = await simpleParser(source);
    await client
      .messageFlagsAdd(String(uid), ["\\Seen"], { uid: true })
      .catch(() => false);
    return toMessage(folder, uid, parsed);
  });
}

export async function getAttachment(
  folder: string,
  uid: number,
  index: number,
): Promise<{ filename: string; contentType: string; content: Buffer }> {
  return withImap(async (client) => {
    const source = await fetchSource(client, folder, uid);
    const parsed = await simpleParser(source);
    const a = parsed.attachments[index];
    if (!a) throw new MailNotFound("Pièce jointe introuvable");
    return {
      filename: a.filename || `piece-jointe-${index + 1}`,
      contentType: a.contentType || "application/octet-stream",
      content: a.content,
    };
  });
}

export async function setSeen(
  folder: string,
  uid: number,
  seen: boolean,
): Promise<void> {
  await withImap(async (client) => {
    await openFolder(client, folder, false);
    const op = seen ? client.messageFlagsAdd : client.messageFlagsRemove;
    await op.call(client, String(uid), ["\\Seen"], { uid: true });
  });
}

// --- sending ---------------------------------------------------------------

const ADDRESS_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Accepts "a@b.fr, Nom <c@d.fr>" and returns the list, or throws. */
function parseRecipients(raw: string | undefined, field: string): string[] {
  if (!raw?.trim()) return [];
  return raw.split(/[,;]/).map((part) => {
    const s = part.trim();
    if (!ADDRESS_RE.test(bareAddress(s))) {
      throw new MailInputError(`Adresse invalide dans « ${field} » : ${s}`);
    }
    return s;
  });
}

/** The bare address out of "Nom <a@b.fr>" or "a@b.fr". */
function bareAddress(recipient: string): string {
  const m = recipient.match(/<([^>]+)>\s*$/);
  return (m ? m[1] : recipient).trim();
}

// Recipient addresses are mostly guessed — contact@<slug>.fr from a company
// name — and a wrong guess is cheap to make. OVH refuses a domain with no
// mail routing at RCPT TO ("450 4.1.2 Domain not found"), which is the right
// outcome but a poor experience: the draft looks sent until the request
// fails, and in a bulk send the failures are buried in one toast. So ask
// DNS first and refuse with the domain named.
//
// Deliverable means an MX record, or — RFC 5321's implicit MX — an A or
// AAAA record. A "null MX" (RFC 7505, the single record "." at priority 0)
// is the domain saying it never takes mail. Only a definite "no such name"
// answer blocks the send; a resolver timeout or SERVFAIL lets it through,
// because a DNS hiccup on the box must not read as a bad address.

const NXDOMAIN_CODES = new Set(["ENOTFOUND", "ENODATA"]);

const dnsCode = (error: unknown) => (error as { code?: string })?.code ?? "";

/** True when the domain accepts mail, false when DNS says it cannot, and
 * null when DNS did not answer either way. */
async function domainAcceptsMail(
  resolver: Resolver,
  domain: string,
): Promise<boolean | null> {
  const lookups = [
    async () => {
      const mx = await resolver.resolveMx(domain);
      if (mx.length === 1 && mx[0].exchange === "" && mx[0].priority === 0) {
        return "refused";
      }
      return mx.length > 0;
    },
    async () => (await resolver.resolve4(domain)).length > 0,
    async () => (await resolver.resolve6(domain)).length > 0,
  ];
  for (const lookup of lookups) {
    try {
      const found = await lookup();
      if (found === "refused") return false;
      if (found) return true;
    } catch (error) {
      if (!NXDOMAIN_CODES.has(dnsCode(error))) return null;
    }
  }
  return false;
}

/** Refuses a send whose recipients include a domain with no mail routing. */
async function assertDeliverable(recipients: string[]): Promise<void> {
  const domains = new Set(
    recipients.map((r) => bareAddress(r).split("@")[1].toLowerCase()),
  );
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  const verdicts = await Promise.all(
    [...domains].map(
      async (domain) =>
        [domain, await domainAcceptsMail(resolver, domain)] as const,
    ),
  );
  const dead = verdicts.filter(([, ok]) => ok === false).map(([d]) => d);
  for (const [domain, ok] of verdicts) {
    if (ok === null) console.warn(`mailbox: DNS did not answer for ${domain}`);
  }
  if (dead.length === 1) {
    throw new MailInputError(
      `Le domaine « ${dead[0]} » n'existe pas ou ne reçoit pas de courrier — vérifiez l'adresse`,
    );
  }
  if (dead.length > 1) {
    throw new MailInputError(
      `Ces domaines n'existent pas ou ne reçoivent pas de courrier : ${dead.join(", ")} — vérifiez les adresses`,
    );
  }
}

// A draft written from a client card remembers which one, as private
// headers, so that sending it a week later still files it in that client's
// timeline. Only drafts carry them; the sent mail is built without.
const CLIENT_HEADER = "X-Skalable-Client";
const CONTACT_HEADER = "X-Skalable-Contact";

type Recipients = {
  to?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
};

function compose(
  mail: OutgoingMail,
  recipients: Recipients,
  headers?: Record<string, string>,
) {
  const cfg = mailConfig();
  return new MailComposer({
    from: { name: cfg.fromName, address: cfg.address },
    ...recipients,
    subject: mail.subject,
    text: mail.text,
    inReplyTo: mail.inReplyTo || undefined,
    references: mail.references?.length ? mail.references : undefined,
    headers,
  }).compile();
}

/** Deletes one message for good — no Trash detour. Only drafts go this
 * way; the check keeps a wrong uid from taking a real mail with it. */
async function deleteDraftIn(client: ImapFlow, ref: DraftRef): Promise<void> {
  await openFolder(client, ref.folder, false);
  const row = await client.fetchOne(
    String(ref.uid),
    { flags: true },
    { uid: true },
  );
  if (!row) throw new MailNotFound("Brouillon introuvable");
  if (!row.flags?.has("\\Draft")) {
    throw new MailInputError("Ce message n'est pas un brouillon");
  }
  await client.messageDelete(String(ref.uid), { uid: true });
}

/**
 * Files the mail in Drafts, replacing the previous version when there is
 * one. IMAP cannot edit a message in place, so a re-save is append-then-
 * delete and the draft gets a new uid every time; the returned ref is the
 * one to use from then on. Recipients are not validated the way a send
 * validates them, but the MIME builder keeps only what parses as an
 * address — a bare "paul" typed as a placeholder does not survive.
 */
export async function saveDraft(
  mail: OutgoingMail,
  replace?: DraftRef,
): Promise<DraftRef> {
  const filled = [mail.to, mail.cc, mail.bcc, mail.subject, mail.text].some(
    (v) => v?.trim(),
  );
  if (!filled) {
    throw new MailInputError("Le brouillon est vide");
  }

  const headers: Record<string, string> = {};
  if (mail.clientId) headers[CLIENT_HEADER] = String(mail.clientId);
  if (mail.contactId) headers[CONTACT_HEADER] = String(mail.contactId);

  const composed = compose(
    mail,
    {
      to: mail.to || undefined,
      cc: mail.cc || undefined,
      bcc: mail.bcc || undefined,
    },
    headers,
  );
  const bytes = await composed.build();
  const messageId = composed.messageId();

  return withImap(async (client) => {
    const folder = await ensureDraftsFolder(client);
    const appended = await client.append(
      folder,
      bytes,
      ["\\Draft", "\\Seen"],
      new Date(),
    );

    // UIDPLUS servers (OVH included) return the uid; otherwise find the
    // message we just wrote by its Message-ID.
    let uid = appended ? (appended.uid ?? 0) : 0;
    if (!uid) {
      await openFolder(client, folder, true);
      const found = await client.search(
        { header: { "message-id": messageId } },
        { uid: true },
      );
      if (Array.isArray(found) && found.length > 0) uid = found.at(-1) ?? 0;
    }
    if (!uid) throw new Error("Brouillon enregistré mais introuvable");

    if (replace && !(replace.folder === folder && replace.uid === uid)) {
      // The old version is superseded; if it is already gone, so much the
      // better.
      await deleteDraftIn(client, replace).catch((error) =>
        console.error("previous draft not removed:", error),
      );
    }
    return { folder, uid };
  });
}

export async function deleteDraft(ref: DraftRef): Promise<void> {
  await withImap((client) => deleteDraftIn(client, ref));
}

/**
 * Sends a saved draft as it stands: read back, rebuilt the way the
 * composer sends (plain text, no private headers, a fresh Date), sent,
 * filed in Sent and removed from Drafts. The bulk "Envoyer" in
 * « Brouillons » is a loop over this.
 */
export async function sendDraft(ref: DraftRef): Promise<SentDraft> {
  const parsed = await withImap(async (client) => {
    await openFolder(client, ref.folder, true);
    const row = await client.fetchOne(
      String(ref.uid),
      { source: true, flags: true },
      { uid: true },
    );
    if (!row || !row.source) throw new MailNotFound("Brouillon introuvable");
    if (!row.flags?.has("\\Draft")) {
      throw new MailInputError("Ce message n'est pas un brouillon");
    }
    return simpleParser(row.source);
  });

  const m = toMessage(ref.folder, ref.uid, parsed);
  const join = (list: MailAddress[]) => list.map(formatAddress).join(", ");
  const mail: OutgoingMail = {
    to: join(m.to),
    cc: join(m.cc),
    bcc: join(addressesOf(parsed.bcc)),
    subject: m.subject,
    text: m.text,
    inReplyTo: m.inReplyTo,
    references: m.references,
  };

  const sent = await sendMail(mail, ref);
  return {
    ...sent,
    clientId: m.clientId,
    contactId: m.contactId,
    subject: m.subject,
    to: mail.to,
    text: m.text,
  };
}

/**
 * Sends over SMTP, then files a copy in the Sent folder over IMAP — SMTP
 * alone leaves no trace, and a CRM whose "Envoyés" is empty is lying. The
 * copy is best-effort: the mail has gone by then, and failing the request
 * would make the caller send it again. The same goes for removing the
 * draft it was sent from.
 */
export async function sendMail(
  mail: OutgoingMail,
  draft?: DraftRef,
): Promise<{ messageId: string; filed: boolean }> {
  const cfg = mailConfig();

  const to = parseRecipients(mail.to, "À");
  const cc = parseRecipients(mail.cc, "Cc");
  const bcc = parseRecipients(mail.bcc, "Cci");
  if (to.length === 0)
    throw new MailInputError("Indiquez au moins un destinataire");
  if (!mail.subject.trim() && !mail.text.trim()) {
    throw new MailInputError("Le message est vide");
  }
  await assertDeliverable([...to, ...cc, ...bcc]);

  // Build the MIME once so the bytes sent and the bytes filed are identical.
  const composed = compose(mail, { to, cc, bcc });
  const raw = await composed.build();
  const envelope = composed.getEnvelope();
  const messageId = composed.messageId();

  const transport = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpTls,
    auth: { user: cfg.user, pass: cfg.password },
    connectionTimeout: 15_000,
  });
  await transport.sendMail({
    // getEnvelope() types `from` as possibly false; ours always has one.
    envelope: { from: envelope.from || cfg.address, to: envelope.to },
    raw,
  });

  let filed = false;
  try {
    await withImap(async (client) => {
      const sent = await findSentFolder(client);
      if (sent) {
        await client.append(sent, raw, ["\\Seen"], new Date());
        filed = true;
      }
      if (draft) {
        await deleteDraftIn(client, draft).catch((error) =>
          console.error("mail sent but draft not removed:", error),
        );
      }
    });
  } catch (error) {
    console.error("mail sent but not filed in Sent:", error);
  }

  return { messageId, filed };
}

// --- route helpers -----------------------------------------------------------

/** Folder names come from the query string; keep them to what IMAP accepts. */
export function folderParam(value: string | null): string {
  const folder = (value ?? "INBOX").trim();
  if (!folder || folder.length > 200 || /[\r\n\0"]/.test(folder)) {
    throw new MailInputError("Dossier invalide");
  }
  return folder;
}

const str = (v: unknown, max: number, name: string): string => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") {
    throw new MailInputError(`Champ « ${name} » invalide`);
  }
  if (v.length > max) throw new MailInputError(`Champ « ${name} » trop long`);
  return v;
};

const optionalId = (v: unknown, name: string): number | undefined => {
  if (v === undefined || v === null || v === 0) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
    throw new MailInputError(`Champ « ${name} » invalide`);
  }
  return v;
};

/** The composer's payload, as POSTed to /mailbox/send and /mailbox/drafts. */
export function outgoingFromBody(body: Record<string, unknown>): OutgoingMail {
  return {
    to: str(body.to, 2000, "À"),
    cc: str(body.cc, 2000, "Cc"),
    bcc: str(body.bcc, 2000, "Cci"),
    subject: str(body.subject, 998, "Objet"),
    text: str(body.text, 200_000, "Message"),
    inReplyTo: str(body.inReplyTo, 998, "In-Reply-To"),
    references: Array.isArray(body.references)
      ? body.references
          .filter((r: unknown): r is string => typeof r === "string")
          .slice(0, 50)
      : [],
    clientId: optionalId(body.clientId, "clientId"),
    contactId: optionalId(body.contactId, "contactId"),
  };
}

/** An optional `{ folder, uid }` in a request body. */
export function draftRefFromBody(value: unknown): DraftRef | undefined {
  if (value === undefined || value === null) return undefined;
  const v = value as { folder?: unknown; uid?: unknown };
  if (typeof v !== "object" || typeof v.folder !== "string") {
    throw new MailInputError("Brouillon invalide");
  }
  return {
    folder: folderParam(v.folder),
    uid: intParam(String(v.uid), "uid"),
  };
}

export function intParam(value: string | null | undefined, name: string) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new MailInputError(`Paramètre « ${name} » invalide`);
  }
  return n;
}

export function mailErrorResponse(error: unknown): NextResponse {
  if (error instanceof MailNotConfigured) {
    return NextResponse.json(
      {
        error: "Messagerie non configurée",
        detail: error.message,
        configured: false,
      },
      { status: 503 },
    );
  }
  if (error instanceof MailInputError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof MailNotFound) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }

  console.error("mailbox:", error);
  const message = error instanceof Error ? error.message : String(error);
  const authFailure =
    (error as { authenticationFailed?: boolean })?.authenticationFailed ===
      true || /auth|login|credentials/i.test(message);
  return NextResponse.json(
    {
      error: authFailure
        ? "La boîte mail refuse les identifiants — vérifiez MAIL_ADDRESS, MAIL_USER et MAIL_PASSWORD"
        : `La boîte mail ne répond pas — ${message.slice(0, 200)}`,
    },
    { status: 502 },
  );
}
