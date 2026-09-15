"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Eyebrow, LoadingRows } from "@/components/common";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { revalidateMail, useClients } from "@/lib/hooks";
import { mailbox } from "@/lib/mailbox";
import {
  type ProspectTemplate,
  pickGreetingName,
  pickRecipient,
  pickTemplate,
  renderTemplate,
} from "@/lib/prospect-templates";
import type { Client, Contact } from "@/lib/types";
import { cn } from "@/lib/utils";

/** One row of the plan: a client, who the mail goes to, and the mail. */
type Planned = {
  client: Client;
  contact: Contact;
  template: ProspectTemplate;
  subject: string;
  text: string;
};

const contactLabel = (c: Contact) =>
  `${c.first_name} ${c.last_name}`.trim() || c.email;

/** "Mikael Quenin <m@ex.fr>", or the bare address for a generic inbox —
 * "Contact général <contact@ex.fr>" is not a name anyone wants on a To. */
const toAddress = (c: Contact) => {
  const name = `${c.first_name} ${c.last_name}`.trim();
  const generic = /contact|adresse|generi/i.test(`${name} ${c.role}`);
  return name && !generic ? `${name} <${c.email.trim()}>` : c.email.trim();
};

/**
 * Writes one prospecting draft per client into « Brouillons », from the
 * templates in prospect-templates.ts. Nothing is sent: each draft is
 * reviewed and sent from the composer like any other. Clients without a
 * contact address are listed so they can be fixed, then skipped.
 */
export function ProspectDraftsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const clients = useClients();
  const [onlyProspects, setOnlyProspects] = useState(true);
  const [contacts, setContacts] = useState<Map<number, Contact[]> | null>(null);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const candidates = useMemo(
    () =>
      (clients.data ?? [])
        .filter((c) => !onlyProspects || c.state === "prospect")
        .sort((a, b) => a.name.localeCompare(b.name, "fr")),
    [clients.data, onlyProspects],
  );

  // The API has no "all contacts" route, so fetch them per client once the
  // dialog opens. A CRM this size makes that a handful of requests.
  const clientKey = (clients.data ?? []).map((c) => c.id).join(",");
  useEffect(() => {
    if (!open) return;
    setContacts(null);
    setExcluded(new Set());
    setPreviewId(null);
    let cancelled = false;
    const ids = clientKey ? clientKey.split(",").map(Number) : [];
    Promise.all(ids.map((id) => api.contacts.forClient(id)))
      .then((lists) => {
        if (cancelled) return;
        setContacts(new Map(ids.map((id, i) => [id, lists[i]])));
      })
      .catch((error) => {
        if (!cancelled) toast.error(error.message ?? "Contacts inaccessibles");
      });
    return () => {
      cancelled = true;
    };
  }, [open, clientKey]);

  const { planned, missing } = useMemo(() => {
    const planned: Planned[] = [];
    const missing: Client[] = [];
    if (!contacts) return { planned, missing };
    for (const client of candidates) {
      const list = contacts.get(client.id) ?? [];
      const contact = pickRecipient(list);
      if (!contact) {
        missing.push(client);
        continue;
      }
      const template = pickTemplate(client);
      planned.push({
        client,
        contact,
        template,
        ...renderTemplate(template, client, pickGreetingName(list)),
      });
    }
    return { planned, missing };
  }, [candidates, contacts]);

  const selected = planned.filter((p) => !excluded.has(p.client.id));
  const preview =
    planned.find((p) => p.client.id === previewId) ?? planned[0] ?? null;

  const toggle = (id: number) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const create = async () => {
    if (selected.length === 0) return;
    setProgress(0);
    let done = 0;
    const failed: string[] = [];
    // One at a time: each save is its own IMAP session, and OVH is not
    // fond of a dozen opened at once.
    for (const p of selected) {
      try {
        await mailbox.saveDraft({
          to: toAddress(p.contact),
          subject: p.subject,
          text: p.text,
          clientId: p.client.id,
          contactId: p.contact.id,
        });
        done += 1;
      } catch {
        failed.push(p.client.name);
      }
      setProgress(done + failed.length);
    }
    setProgress(null);
    await revalidateMail();
    if (failed.length === 0) {
      toast.success(
        `${done} brouillon${done > 1 ? "s" : ""} créé${done > 1 ? "s" : ""} dans « Brouillons »`,
      );
      onOpenChange(false);
    } else {
      toast.error(
        `${done} créé${done > 1 ? "s" : ""}, ${failed.length} en échec : ${failed.join(", ")}`,
      );
    }
  };

  const busy = progress !== null;
  const loading = clients.isLoading || (open && contacts === null);

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Brouillons de prospection</DialogTitle>
          <DialogDescription>
            Un brouillon par client, adressé à son contact principal, avec le
            modèle qui correspond à son secteur. Rien n&apos;est envoyé : chaque
            brouillon se relit et part depuis « Brouillons ». Relancer
            l&apos;action crée de nouveaux brouillons, elle ne remplace pas les
            anciens.
          </DialogDescription>
        </DialogHeader>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--primary)]"
            checked={onlyProspects}
            onChange={(e) => setOnlyProspects(e.target.checked)}
            disabled={busy}
          />
          Uniquement les prospects
        </label>

        {clients.error ? (
          <p className="text-sm text-destructive">
            Clients inaccessibles :{" "}
            {clients.error instanceof Error ? clients.error.message : "erreur"}
          </p>
        ) : loading ? (
          <LoadingRows rows={6} />
        ) : (
          <div className="grid gap-4 md:grid-cols-[minmax(280px,2fr)_3fr]">
            <div className="min-h-0">
              <Eyebrow className="mb-2">
                {selected.length} sur {planned.length} sélectionné
                {selected.length > 1 ? "s" : ""}
              </Eyebrow>
              <ul className="max-h-[50vh] divide-y overflow-y-auto shadow-[inset_0_0_0_1px_var(--input)]">
                {planned.map((p) => {
                  const on = !excluded.has(p.client.id);
                  return (
                    <li
                      key={p.client.id}
                      className={cn(
                        "flex items-start gap-3 px-3 py-2.5 transition-colors duration-200",
                        preview?.client.id === p.client.id
                          ? "bg-[var(--fill-1)]"
                          : "hover:bg-[var(--fill-3)]",
                        !on && "opacity-50",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-1 size-3.5 shrink-0 accent-[var(--primary)]"
                        checked={on}
                        onChange={() => toggle(p.client.id)}
                        disabled={busy}
                        aria-label={`Inclure ${p.client.name}`}
                      />
                      <button
                        type="button"
                        onClick={() => setPreviewId(p.client.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">
                            {p.client.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] tracking-[0.12em] text-subtle uppercase">
                            {p.template.label}
                          </span>
                        </div>
                        <div className="truncate text-[13px] text-muted-foreground">
                          {contactLabel(p.contact)} &lt;{p.contact.email}&gt;
                        </div>
                      </button>
                    </li>
                  );
                })}
                {planned.length === 0 ? (
                  <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                    Aucun client avec un contact joignable.
                  </li>
                ) : null}
              </ul>
              {missing.length > 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  Sans adresse e-mail, ignoré
                  {missing.length > 1 ? "s" : ""} :{" "}
                  {missing.map((c) => c.name).join(", ")}
                </p>
              ) : null}
            </div>

            <div className="min-h-0">
              <Eyebrow className="mb-2">Aperçu</Eyebrow>
              {preview ? (
                <div className="max-h-[50vh] overflow-y-auto bg-[var(--fill-1)] px-4 py-3 shadow-[inset_0_0_0_1px_var(--input)]">
                  <p className="text-sm">
                    <span className="text-muted-foreground">À : </span>
                    {contactLabel(preview.contact)} &lt;{preview.contact.email}
                    &gt;
                  </p>
                  <p className="mt-1 text-sm font-medium">{preview.subject}</p>
                  <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed">
                    {preview.text}
                  </pre>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">—</p>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Annuler
          </Button>
          <Button
            onClick={create}
            disabled={busy || loading || selected.length === 0}
          >
            <Sparkles />
            {busy
              ? `Création… ${progress}/${selected.length}`
              : `Créer ${selected.length} brouillon${selected.length > 1 ? "s" : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
