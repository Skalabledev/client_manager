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
import { formatDate, nowEpoch } from "@/lib/format";
import { revalidateMail, useClients, useTimeline } from "@/lib/hooks";
import { mailbox, replySubject } from "@/lib/mailbox";
import {
  type ProspectTemplate,
  pickGreetingName,
  pickRecipient,
  pickTemplate,
  relanceStatus,
  renderRelance,
  renderTemplate,
} from "@/lib/prospect-templates";
import type { Client, Contact, TimelineEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

type Mode = "first" | "relance";

/** One row of the plan: a client, who the mail goes to, and the mail. */
type Planned = {
  client: Client;
  contact: Contact;
  template: ProspectTemplate;
  subject: string;
  text: string;
  /** Relance only: the first mail it follows up, for the thread. */
  after?: TimelineEntry;
};

/** Why a client is not in the plan, grouped for the footnote. */
type Skipped = Record<string, Client[]>;

const RELANCE_DAYS_DEFAULT = 7;

const contactLabel = (c: Contact) =>
  `${c.first_name} ${c.last_name}`.trim() || c.email;

/** "Mikael Quenin <m@ex.fr>", or the bare address for a generic inbox —
 * "Contact général <contact@ex.fr>" is not a name anyone wants on a To. */
const toAddress = (c: Contact) => {
  const name = `${c.first_name} ${c.last_name}`.trim();
  const generic = /contact|adresse|generi/i.test(`${name} ${c.role}`);
  return name && !generic ? `${name} <${c.email.trim()}>` : c.email.trim();
};

/** A Message-ID as the composer files it; anything else does not thread. */
const messageId = (ref: string) =>
  /^<.+@.+>$/.test(ref.trim()) ? ref.trim() : "";

function pluralize(n: number, one: string, many = `${one}s`) {
  return `${n} ${n > 1 ? many : one}`;
}

/**
 * Writes one prospecting draft per client into « Brouillons », from the
 * templates in prospect-templates.ts. Two modes: the first contact, for
 * clients not yet written to, and the relance, threaded under a first
 * mail sent from here that got no answer. Nothing is sent: each draft is
 * reviewed and sent from the composer like any other.
 */
export function ProspectDraftsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const clients = useClients();
  const timeline = useTimeline();
  const [mode, setMode] = useState<Mode>("first");
  const [onlyProspects, setOnlyProspects] = useState(true);
  const [afterDays, setAfterDays] = useState(RELANCE_DAYS_DEFAULT);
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

  const entriesByClient = useMemo(() => {
    const map = new Map<number, TimelineEntry[]>();
    for (const e of timeline.data ?? []) {
      const list = map.get(e.client_id);
      if (list) list.push(e);
      else map.set(e.client_id, [e]);
    }
    return map;
  }, [timeline.data]);

  const { planned, skipped } = useMemo(() => {
    const planned: Planned[] = [];
    const skipped: Skipped = {};
    const skip = (why: string, c: Client) => {
      skipped[why] = [...(skipped[why] ?? []), c];
    };
    if (!contacts || !timeline.data) return { planned, skipped };
    const now = nowEpoch();

    for (const client of candidates) {
      const list = contacts.get(client.id) ?? [];
      const contact = pickRecipient(list);
      const template = pickTemplate(client);
      const greet = pickGreetingName(list);
      const status = relanceStatus(
        entriesByClient.get(client.id) ?? [],
        afterDays,
        now,
      );

      if (mode === "first") {
        if (status.kind !== "never") {
          skip("Déjà contacté depuis ici", client);
          continue;
        }
        if (!contact) {
          skip("Sans adresse e-mail", client);
          continue;
        }
        planned.push({
          client,
          contact,
          template,
          ...renderTemplate(template, client, greet),
        });
        continue;
      }

      if (status.kind === "never") continue; // first-contact material
      if (status.kind === "recent") {
        skip(`Envoyé il y a moins de ${afterDays} jours`, client);
        continue;
      }
      if (status.kind === "moved") {
        skip("Du nouveau depuis l'envoi", client);
        continue;
      }
      if (status.kind === "relanced") {
        skip("Déjà relancé", client);
        continue;
      }
      if (!contact) {
        skip("Sans adresse e-mail", client);
        continue;
      }
      planned.push({
        client,
        contact,
        template,
        subject: replySubject(status.sent.subject),
        ...renderRelance(template, client, greet, status.sent.occurred_at),
        after: status.sent,
      });
    }
    return { planned, skipped };
  }, [candidates, contacts, mode, afterDays, entriesByClient, timeline.data]);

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
      const ref = p.after ? messageId(p.after.external_ref) : "";
      try {
        await mailbox.saveDraft({
          to: toAddress(p.contact),
          subject: p.subject,
          text: p.text,
          inReplyTo: ref || undefined,
          references: ref ? [ref] : undefined,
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
        `${pluralize(done, "brouillon")} créé${done > 1 ? "s" : ""} dans « Brouillons »`,
      );
      onOpenChange(false);
    } else {
      toast.error(
        `${done} créé${done > 1 ? "s" : ""}, ${failed.length} en échec : ${failed.join(", ")}`,
      );
    }
  };

  const busy = progress !== null;
  const loading =
    clients.isLoading || timeline.isLoading || (open && contacts === null);
  const error = clients.error ?? timeline.error;

  const switchMode = (next: Mode) => {
    setMode(next);
    setExcluded(new Set());
    setPreviewId(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Brouillons de prospection</DialogTitle>
          <DialogDescription>
            {mode === "first"
              ? "Un premier message par client jamais contacté depuis ici, adressé à son contact principal, avec le modèle de son secteur."
              : `Une relance par client écrit depuis ici il y a au moins ${afterDays} jours et resté sans suite, dans le fil du premier message.`}{" "}
            Rien n&apos;est envoyé : chaque brouillon se relit et part depuis «
            Brouillons ».
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div
            role="tablist"
            aria-label="Type de message"
            className="inline-flex shadow-[inset_0_0_0_1px_var(--input)]"
          >
            {(
              [
                ["first", "Premier contact"],
                ["relance", "Relance"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                disabled={busy}
                onClick={() => switchMode(value)}
                className={cn(
                  "px-3 py-1.5 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors duration-200",
                  mode === value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-[var(--fill-3)] hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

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

          {mode === "relance" ? (
            <label className="flex items-center gap-2 text-sm">
              Sans réponse depuis
              <input
                type="number"
                min={1}
                max={90}
                value={afterDays}
                onChange={(e) =>
                  setAfterDays(
                    Math.min(90, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                disabled={busy}
                className="tnum h-7 w-14 bg-[var(--fill-1)] px-2 text-center font-mono text-[12px] shadow-[inset_0_0_0_1px_var(--input)] outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              />
              jours
            </label>
          ) : null}
        </div>

        {error ? (
          <p className="text-sm text-destructive">
            Données inaccessibles :{" "}
            {error instanceof Error ? error.message : "erreur"}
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
                            {p.after
                              ? `Envoyé le ${formatDate(p.after.occurred_at)}`
                              : p.template.label}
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
                    {mode === "first"
                      ? "Aucun client à contacter."
                      : "Aucune relance à faire."}
                  </li>
                ) : null}
              </ul>
              {Object.entries(skipped).map(([why, list]) => (
                <p key={why} className="mt-3 text-xs text-muted-foreground">
                  <span className="text-foreground">{why}</span>
                  {" — "}
                  {list.map((c) => c.name).join(", ")}
                </p>
              ))}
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
              : `Créer ${pluralize(selected.length, mode === "first" ? "brouillon" : "relance")}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
