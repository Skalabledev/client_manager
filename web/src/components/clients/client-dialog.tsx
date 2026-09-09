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
import { nowEpoch } from "@/lib/format";
import { K, revalidate, revalidateClient, useStages } from "@/lib/hooks";
import {
  CLIENT_KINDS,
  CLIENT_STATES,
  type Client,
  type ClientKind,
  type ClientState,
  type New,
} from "@/lib/types";

const blank = (stageId: number): New<Client> => ({
  kind: "company",
  name: "",
  legal_name: "",
  siret: "",
  website: "",
  sector: "",
  address: "",
  stage_id: stageId,
  state: "prospect",
  source: "",
  notes: "",
  created_at: nowEpoch(),
  updated_at: nowEpoch(),
  deleted: 0,
});

export function ClientDialog({
  client,
  trigger,
}: {
  client?: Client;
  trigger: ReactElement;
}) {
  const { data: stages } = useStages();
  const firstStage = [...(stages ?? [])].sort(
    (a, b) => a.position - b.position,
  )[0];

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<New<Client>>(blank(firstStage?.id ?? 1));

  // Re-seed whenever the dialog opens, so editing never shows a stale draft
  // and creating never inherits the previous client's values.
  useEffect(() => {
    if (!open) return;
    if (client) {
      const { id: _id, ...rest } = client;
      setForm(rest);
    } else {
      setForm(blank(firstStage?.id ?? 1));
    }
  }, [open, client, firstStage?.id]);

  const set = <K extends keyof New<Client>>(key: K, value: New<Client>[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error("Le nom est obligatoire");
      return;
    }

    setBusy(true);
    try {
      const payload = { ...form, updated_at: nowEpoch() };
      if (client) {
        await api.clients.update(client.id, payload);
        await revalidateClient(client.id);
        toast.success("Client mis à jour");
      } else {
        const saved = await api.clients.create(payload);
        await revalidate(K.clients);
        toast.success(`${saved.name} créé`);
      }
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  const stageOptions = [...(stages ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((s) => ({ value: String(s.id), label: s.name }));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {client ? "Modifier le client" : "Nouveau client"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Type"
            value={form.kind}
            onChange={(v) => set("kind", v as ClientKind)}
            options={CLIENT_KINDS.map((k) => ({
              value: k.value,
              label: k.label,
            }))}
          />
          <TextField
            label="Nom"
            value={form.name}
            onChange={(v) => set("name", v)}
            placeholder="Boulangerie Martin"
            required
          />

          {form.kind === "company" ? (
            <>
              <TextField
                label="Raison sociale"
                value={form.legal_name}
                onChange={(v) => set("legal_name", v)}
              />
              <TextField
                label="SIRET"
                value={form.siret}
                onChange={(v) => set("siret", v)}
              />
            </>
          ) : null}

          <TextField
            label="Secteur"
            value={form.sector}
            onChange={(v) => set("sector", v)}
          />
          <TextField
            label="Site web"
            value={form.website}
            onChange={(v) => set("website", v)}
            placeholder="https://"
          />
          <TextField
            label="Adresse"
            value={form.address}
            onChange={(v) => set("address", v)}
            className="sm:col-span-2"
          />

          <SelectField
            label="Étape du pipeline"
            value={String(form.stage_id)}
            onChange={(v) => set("stage_id", Number(v))}
            options={stageOptions}
          />
          <SelectField
            label="Statut"
            value={form.state}
            onChange={(v) => set("state", v as ClientState)}
            options={CLIENT_STATES.map((s) => ({
              value: s.value,
              label: s.label,
            }))}
          />

          <TextField
            label="Source"
            value={form.source}
            onChange={(v) => set("source", v)}
            placeholder="Recommandation, LinkedIn…"
          />
          <DateField
            label="Client depuis"
            value={form.created_at}
            onChange={(v) => set("created_at", v)}
          />

          <TextAreaField
            label="Notes"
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
            {client ? "Enregistrer" : "Créer le client"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
