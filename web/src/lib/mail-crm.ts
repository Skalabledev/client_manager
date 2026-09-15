"use client";

import { api } from "./api";
import { nowEpoch } from "./format";
import { K, revalidate } from "./hooks";

/**
 * The CRM half of sending a mail: an "E-mail" entry in the client's
 * history, holding the gist and the Message-ID. Both the composer and the
 * bulk send in « Brouillons » go through here so the entries look alike.
 */
export async function fileSentMail(sent: {
  clientId: number;
  contactId: number;
  subject: string;
  to: string;
  text: string;
  messageId: string;
}): Promise<void> {
  if (!sent.clientId) return;
  const now = nowEpoch();
  await api.timeline.create({
    client_id: sent.clientId,
    contact_id: sent.contactId,
    kind: "email",
    source: "mailbox",
    subject: sent.subject.trim() || "(sans objet)",
    content: `À : ${sent.to.trim()}\n\n${sent.text.trim()}`,
    duration_minutes: 0,
    occurred_at: now,
    created_at: now,
    external_ref: sent.messageId,
  });
  await revalidate(K.clientTimeline(sent.clientId), K.timeline);
}
