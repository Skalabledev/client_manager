"use client";

import { type ReactElement, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form";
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
import { DAY, nowEpoch } from "@/lib/format";
import { K, revalidate } from "@/lib/hooks";
import type { Client, New, Reminder } from "@/lib/types";

const blank = (clientId: number): New<Reminder> => ({
  client_id: clientId,
  contact_id: 0,
  title: "",
  notes: "",
  due_at: nowEpoch() + 7 * DAY,
  state: "pending",
  snoozed_until: 0,
  recurrence: "",
  created_at: nowEpoch(),
  completed_at: 0,
});

export function ReminderDialog({
  clientId,
  clients,
  reminder,
  trigger,
}: {
  clientId?: number;
  clients?: Client[];
  reminder?: Reminder;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<New<Reminder>>(blank(clientId ?? 0));

  useEffect(() => {
    if (!open) return;
    if (reminder) {
      const { id: _id, ...rest } = reminder;
      setForm(rest);
    } else {
      setForm(blank(clientId ?? 0));
    }
  }, [open, reminder, clientId]);

  const set = <K extends keyof New<Reminder>>(
    key: K,
    value: New<Reminder>[K],
  ) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async () => {
    if (!form.title.trim()) {
      toast.error("Donnez un titre au rappel");
      return;
    }

    setBusy(true);
    try {
      if (reminder) {
        await api.reminders.update(reminder.id, form);
        toast.success("Rappel mis à jour");
      } else {
        await api.reminders.create(form);
        toast.success("Rappel créé");
      }
      await revalidate(K.reminders, K.clientReminders(form.client_id));
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {reminder ? "Modifier le rappel" : "Nouveau rappel"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <TextField
            label="Titre"
            value={form.title}
            onChange={(v) => set("title", v)}
            placeholder="Relancer la proposition"
          />

          {clients ? (
            <SelectField
              label="Client"
              value={String(form.client_id)}
              onChange={(v) => set("client_id", Number(v))}
              options={[
                { value: "0", label: "Aucun client" },
                ...[...clients]
                  .sort((a, b) => a.name.localeCompare(b.name, "fr"))
                  .map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
          ) : null}

          <DateField
            label="Échéance"
            value={form.due_at}
            onChange={(v) => set("due_at", v)}
          />
          <TextAreaField
            label="Notes"
            rows={3}
            value={form.notes}
            onChange={(v) => set("notes", v)}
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
            {reminder ? "Enregistrer" : "Créer le rappel"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
