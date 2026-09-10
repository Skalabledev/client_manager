"use client";

import { Send } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { TextAreaField, TextField } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { nowEpoch } from "@/lib/format";
import { K, revalidate, revalidateMail } from "@/lib/hooks";
import { mailbox } from "@/lib/mailbox";

export type ComposeDraft = {
  to?: string;
  cc?: string;
  subject?: string;
  text?: string;
  inReplyTo?: string;
  references?: string[];
};

/**
 * Writes a mail from contact@. Two ways to open it: hand it a `trigger`
 * and it manages itself, or drive `open` / `onOpenChange` from a parent
 * (the reader does this for "Répondre").
 *
 * With a `clientId`, the sent mail is also written to that client's
 * timeline — the CRM half of the feature. Without one it is just mail.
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
}: {
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  draft?: ComposeDraft;
  title?: string;
  clientId?: number;
  contactId?: number;
  onSent?: () => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");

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
  }, [isOpen]);

  const submit = async () => {
    if (!to.trim()) {
      toast.error("Indiquez au moins un destinataire");
      return;
    }
    if (!subject.trim() && !text.trim()) {
      toast.error("Le message est vide");
      return;
    }

    setBusy(true);
    try {
      const { messageId, filed } = await mailbox.send({
        to,
        cc,
        subject,
        text,
        inReplyTo: draft?.inReplyTo,
        references: draft?.references,
      });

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
      onSent?.();
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec de l'envoi");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger render={trigger} /> : null}
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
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
          <Button
            variant="ghost"
            onClick={() => setOpen(false)}
            disabled={busy}
          >
            Annuler
          </Button>
          <Button onClick={submit} disabled={busy}>
            <Send />
            {busy ? "Envoi…" : "Envoyer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
