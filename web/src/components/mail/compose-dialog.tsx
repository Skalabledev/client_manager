"use client";

import { Save, Send, Trash2 } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { TextAreaField, TextField } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { nowEpoch } from "@/lib/format";
import { K, revalidate, revalidateMail } from "@/lib/hooks";
import type { DraftRef } from "@/lib/mail-types";
import { mailbox } from "@/lib/mailbox";

export type ComposeDraft = {
  to?: string;
  cc?: string;
  subject?: string;
  text?: string;
  inReplyTo?: string;
  references?: string[];
  /** Set when resuming a saved draft: saving again replaces it, sending
   * removes it. */
  existing?: DraftRef;
};

type Busy = "send" | "save" | "delete" | null;

/**
 * Writes a mail from contact@. Two ways to open it: hand it a `trigger`
 * and it manages itself, or drive `open` / `onOpenChange` from a parent
 * (the reader does this for "Répondre" and for resuming a draft).
 *
 * With a `clientId`, the sent mail is also written to that client's
 * timeline — the CRM half of the feature. Without one it is just mail.
 * A draft keeps that link, so the timeline entry still lands when the
 * mail is finished and sent later.
 *
 * "Brouillon" parks the mail in the mailbox's « Brouillons » folder and
 * closes; "Annuler" drops what was typed and leaves any saved draft as it
 * was; "Supprimer" removes the saved draft for good.
 */
export function ComposeDialog({
  trigger,
  open,
  onOpenChange,
  draft,
  title = "Nouveau message",
  clientId,
  contactId = 0,
  onSent,
  onDraftChange,
}: {
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  draft?: ComposeDraft;
  title?: string;
  clientId?: number;
  contactId?: number;
  onSent?: () => void;
  /** The saved draft moved (new ref) or is gone (null): sent or deleted. */
  onDraftChange?: (ref: DraftRef | null) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  const [busy, setBusy] = useState<Busy>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<DraftRef | null>(null);

  // Reset from the draft each time the dialog opens, never while typing:
  // callers pass `draft` as an inline object, so it changes identity on
  // every render and must not be a dependency of this effect.
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  useEffect(() => {
    if (!isOpen) return;
    const d = latestDraft.current;
    setTo(d?.to ?? "");
    setCc(d?.cc ?? "");
    setSubject(d?.subject ?? "");
    setText(d?.text ?? "");
    setSaved(d?.existing ?? null);
  }, [isOpen]);

  const outgoing = () => ({
    to,
    cc,
    subject,
    text,
    inReplyTo: draft?.inReplyTo,
    references: draft?.references,
    clientId,
    contactId: contactId || undefined,
  });

  const fail = (error: unknown, fallback: string) =>
    toast.error(error instanceof Error ? error.message : fallback);

  const send = async () => {
    if (!to.trim()) {
      toast.error("Indiquez au moins un destinataire");
      return;
    }
    if (!subject.trim() && !text.trim()) {
      toast.error("Le message est vide");
      return;
    }

    setBusy("send");
    try {
      const { messageId, filed } = await mailbox.send(
        outgoing(),
        saved ?? undefined,
      );

      if (clientId) {
        const now = nowEpoch();
        await api.timeline.create({
          client_id: clientId,
          contact_id: contactId,
          kind: "email",
          source: "mailbox",
          subject: subject.trim() || "(sans objet)",
          content: `À : ${to.trim()}\n\n${text.trim()}`,
          duration_minutes: 0,
          occurred_at: now,
          created_at: now,
          external_ref: messageId,
        });
        await revalidate(K.clientTimeline(clientId), K.timeline);
      }

      await revalidateMail();
      toast.success(
        filed
          ? "Message envoyé"
          : "Message envoyé — mais pas copié dans « Envoyés »",
      );
      if (saved) onDraftChange?.(null);
      onSent?.();
      setOpen(false);
    } catch (error) {
      fail(error, "Échec de l'envoi");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!to.trim() && !cc.trim() && !subject.trim() && !text.trim()) {
      toast.error("Le brouillon est vide");
      return;
    }

    setBusy("save");
    try {
      const ref = await mailbox.saveDraft(outgoing(), saved ?? undefined);
      setSaved(ref);
      await revalidateMail();
      toast.success("Brouillon enregistré");
      onDraftChange?.(ref);
      setOpen(false);
    } catch (error) {
      fail(error, "Échec de l'enregistrement");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!saved) return;
    setBusy("delete");
    try {
      await mailbox.deleteDraft(saved);
      setSaved(null);
      await revalidateMail();
      toast.success("Brouillon supprimé");
      onDraftChange?.(null);
      setOpen(false);
    } catch (error) {
      fail(error, "Échec de la suppression");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger render={trigger} /> : null}
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {saved ? (
            <DialogDescription>
              Brouillon enregistré dans la boîte — « Enregistrer » le met à
              jour, « Envoyer » l&apos;envoie et le retire.
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <div className="grid gap-4">
          <TextField
            label="À"
            value={to}
            onChange={setTo}
            placeholder="marie@exemple.fr, Paul Martin <paul@exemple.fr>"
          />
          <TextField label="Cc" value={cc} onChange={setCc} />
          <TextField label="Objet" value={subject} onChange={setSubject} />
          <TextAreaField
            label="Message"
            rows={12}
            value={text}
            onChange={setText}
          />
        </div>

        <DialogFooter>
          {saved ? (
            <Button
              variant="ghost"
              onClick={remove}
              disabled={busy !== null}
              className="text-destructive sm:mr-auto"
            >
              <Trash2 />
              {busy === "delete" ? "Suppression…" : "Supprimer"}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            onClick={() => setOpen(false)}
            disabled={busy !== null}
          >
            Annuler
          </Button>
          <Button variant="outline" onClick={save} disabled={busy !== null}>
            <Save />
            {busy === "save"
              ? "Enregistrement…"
              : saved
                ? "Enregistrer"
                : "Brouillon"}
          </Button>
          <Button onClick={send} disabled={busy !== null}>
            <Send />
            {busy === "send" ? "Envoi…" : "Envoyer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
