"use client";

import { type ReactElement, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { SelectField } from "@/components/form";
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
import { K, revalidate, useClientContacts, useClients } from "@/lib/hooks";
import type { MailMessage } from "@/lib/mail-types";

// A timeline entry holds the gist, not the mail: enough to read the
// exchange from the client's history, short enough that a newsletter does
// not become the whole page.
const CONTENT_MAX = 4000;

/** Files a received mail as an "E-mail" entry in a client's history. */
export function FileToClientDialog({
  message,
  trigger,
}: {
  message: MailMessage;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState("");
  const [contactId, setContactId] = useState("0");

  const clients = useClients();
  const contacts = useClientContacts(Number(clientId) || 0);

  const clientOptions = useMemo(
    () =>
      [...(clients.data ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name, "fr"))
        .map((c) => ({ value: String(c.id), label: c.name })),
    [clients.data],
  );

  useEffect(() => {
    if (!open) return;
    setClientId("");
    setContactId("0");
  }, [open]);

  // Once a client is picked, pre-select the contact the mail came from —
  // the common case is filing a reply from someone already on the card.
  const senderKey = message.from.map((a) => a.address.toLowerCase()).join(",");
  useEffect(() => {
    const senders = senderKey.split(",");
    const list = contacts.data ?? [];
    const match = list.find((c) => senders.includes(c.email.toLowerCase()));
    setContactId(match ? String(match.id) : "0");
  }, [contacts.data, senderKey]);

  const submit = async () => {
    const id = Number(clientId);
    if (!id) {
      toast.error("Choisissez un client");
      return;
    }

    setBusy(true);
    try {
      const from = message.from[0];
      const header = from
        ? `De : ${from.name ? `${from.name} <${from.address}>` : from.address}\n\n`
        : "";
      await api.timeline.create({
        client_id: id,
        contact_id: Number(contactId) || 0,
        kind: "email",
        source: "mailbox",
        subject: message.subject || "(sans objet)",
        content: (header + message.text).slice(0, CONTENT_MAX),
        duration_minutes: 0,
        occurred_at: message.date || nowEpoch(),
        created_at: nowEpoch(),
        external_ref: message.messageId,
      });
      await revalidate(K.clientTimeline(id), K.timeline, K.clients);
      const name = clientOptions.find((c) => c.value === clientId)?.label;
      toast.success(`Ajouté à l'historique de ${name ?? "ce client"}`);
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enregistrer dans l&apos;historique</DialogTitle>
          <DialogDescription>
            Le message apparaîtra comme un e-mail reçu dans la fiche du client.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <SelectField
            label="Client"
            value={clientId}
            onChange={setClientId}
            placeholder="Choisir un client"
            options={clientOptions}
          />
          <SelectField
            label="Contact"
            value={contactId}
            onChange={setContactId}
            options={[
              { value: "0", label: "Aucun" },
              ...(contacts.data ?? []).map((c) => ({
                value: String(c.id),
                label: `${c.first_name} ${c.last_name}`.trim() || c.email,
              })),
            ]}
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
          <Button onClick={submit} disabled={busy || !clientId}>
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
