"use client";

import { type ReactElement, useEffect, useState } from "react";
import { toast } from "sonner";

import { SelectField, TextAreaField, TextField } from "@/components/form";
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
import { K, revalidate } from "@/lib/hooks";
import type { Contact, New } from "@/lib/types";

const blank = (clientId: number): New<Contact> => ({
  client_id: clientId,
  first_name: "",
  last_name: "",
  role: "",
  email: "",
  phone: "",
  is_primary: 0,
  notes: "",
  created_at: nowEpoch(),
});

export function ContactDialog({
  clientId,
  contact,
  trigger,
}: {
  clientId: number;
  contact?: Contact;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<New<Contact>>(blank(clientId));

  useEffect(() => {
    if (!open) return;
    if (contact) {
      const { id: _id, ...rest } = contact;
      setForm(rest);
    } else {
      setForm(blank(clientId));
    }
  }, [open, contact, clientId]);

  const set = <K extends keyof New<Contact>>(key: K, value: New<Contact>[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async () => {
    if (!form.first_name.trim() && !form.last_name.trim()) {
      toast.error("Indiquez au moins un nom");
      return;
    }

    setBusy(true);
    try {
      if (contact) {
        await api.contacts.update(contact.id, form);
        toast.success("Contact mis à jour");
      } else {
        await api.contacts.create(form);
        toast.success("Contact ajouté");
      }
      await revalidate(K.clientContacts(clientId));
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
            {contact ? "Modifier le contact" : "Nouveau contact"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Prénom"
            value={form.first_name}
            onChange={(v) => set("first_name", v)}
          />
          <TextField
            label="Nom"
            value={form.last_name}
            onChange={(v) => set("last_name", v)}
          />
          <TextField
            label="Fonction"
            value={form.role}
            onChange={(v) => set("role", v)}
            placeholder="Gérante, DAF…"
          />
          <SelectField
            label="Contact principal"
            value={String(form.is_primary)}
            onChange={(v) => set("is_primary", Number(v))}
            options={[
              { value: "0", label: "Non" },
              { value: "1", label: "Oui" },
            ]}
          />
          <TextField
            label="E-mail"
            type="email"
            value={form.email}
            onChange={(v) => set("email", v)}
          />
          <TextField
            label="Téléphone"
            value={form.phone}
            onChange={(v) => set("phone", v)}
          />
          <TextAreaField
            label="Notes"
            rows={3}
            value={form.notes}
            onChange={(v) => set("notes", v)}
            className="sm:col-span-2"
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
            {contact ? "Enregistrer" : "Ajouter"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
