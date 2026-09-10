"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Eyebrow, Panel } from "@/components/common";
import {
  DateField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { nowEpoch } from "@/lib/format";
import { K, revalidate } from "@/lib/hooks";
import type { Contact, TimelineKind } from "@/lib/types";

// "system" is deliberately absent: those entries are written by the app when
// something changes, never typed by hand.
const MANUAL_KINDS: { value: TimelineKind; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "call", label: "Appel" },
  { value: "meeting", label: "Rendez-vous" },
  { value: "email", label: "E-mail" },
];

export function TimelineComposer({
  clientId,
  contacts,
}: {
  clientId: number;
  contacts: Contact[];
}) {
  const [kind, setKind] = useState<TimelineKind>("note");
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");
  const [contactId, setContactId] = useState("0");
  const [duration, setDuration] = useState(0);
  const [occurredAt, setOccurredAt] = useState(nowEpoch());
  const [busy, setBusy] = useState(false);

  const timed = kind === "call" || kind === "meeting";

  const submit = async () => {
    if (!subject.trim() && !content.trim()) {
      toast.error("Écrivez au moins un objet ou un contenu");
      return;
    }

    setBusy(true);
    try {
      await api.timeline.create({
        client_id: clientId,
        contact_id: Number(contactId) || 0,
        kind,
        source: "manual",
        subject: subject.trim(),
        content: content.trim(),
        duration_minutes: timed ? duration : 0,
        occurred_at: occurredAt || nowEpoch(),
        created_at: nowEpoch(),
        external_ref: "",
      });
      await revalidate(K.clientTimeline(clientId), K.timeline);
      setSubject("");
      setContent("");
      setDuration(0);
      toast.success("Entrée ajoutée");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-5">
      <Eyebrow className="mb-4">Nouvelle entrée</Eyebrow>
      <div className="grid gap-4 sm:grid-cols-4">
        <SelectField
          label="Type"
          value={kind}
          onChange={(v) => setKind(v as TimelineKind)}
          options={MANUAL_KINDS.map((k) => ({
            value: k.value,
            label: k.label,
          }))}
        />
        <DateField label="Date" value={occurredAt} onChange={setOccurredAt} />
        <SelectField
          label="Contact"
          value={contactId}
          onChange={setContactId}
          options={[
            { value: "0", label: "Aucun" },
            ...contacts.map((c) => ({
              value: String(c.id),
              label: `${c.first_name} ${c.last_name}`.trim() || "Sans nom",
            })),
          ]}
        />
        {timed ? (
          <NumberField
            label="Durée (min)"
            value={duration}
            onChange={setDuration}
          />
        ) : (
          <div />
        )}

        <TextField
          label="Objet"
          value={subject}
          onChange={setSubject}
          placeholder="Appel de suivi"
          className="sm:col-span-4"
        />
        <TextAreaField
          label="Détail"
          rows={3}
          value={content}
          onChange={setContent}
          className="sm:col-span-4"
        />
      </div>

      <div className="mt-4 flex justify-end">
        <Button onClick={submit} disabled={busy} size="sm">
          Ajouter à l&apos;historique
        </Button>
      </div>
    </Panel>
  );
}
