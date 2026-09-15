"use client";

import {
  Archive,
  ArrowLeft,
  Mail,
  Pencil,
  Phone,
  Plus,
  Star,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ClientDialog } from "@/components/clients/client-dialog";
import { ContactDialog } from "@/components/clients/contact-dialog";
import { StateHelp, StatesHelp } from "@/components/clients/state-help";
import { TimelineComposer } from "@/components/clients/timeline-composer";
import {
  EmptyState,
  ErrorState,
  Eyebrow,
  KindBadge,
  LoadingRows,
  Panel,
  StateBadge,
} from "@/components/common";
import { SelectField } from "@/components/form";
import { PageHeader } from "@/components/layout/page-header";
import { ComposeDialog } from "@/components/mail/compose-dialog";
import { ReminderDialog } from "@/components/reminders/reminder-dialog";
import { ReminderRow } from "@/components/reminders/reminder-row";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { changeClientState, moveClientToStage } from "@/lib/actions";
import { api } from "@/lib/api";
import { byDueAsc, byOccurredDesc } from "@/lib/derive";
import { formatDate, formatDateTime, nowEpoch } from "@/lib/format";
import {
  revalidateClient,
  useClient,
  useClientContacts,
  useClientReminders,
  useClientTimeline,
  useStages,
} from "@/lib/hooks";
import { CLIENT_STATES, type ClientState, type Contact } from "@/lib/types";

const labelOf = (state: ClientState) =>
  CLIENT_STATES.find((s) => s.value === state)?.label ?? state;

/** `Marie Dupont <marie@ex.fr>` for the composer's "À" field. */
const addressOf = (contact: Contact) => {
  const name = `${contact.first_name} ${contact.last_name}`.trim();
  return name ? `${name} <${contact.email}>` : contact.email;
};

export default function ClientDetailPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const router = useRouter();

  const client = useClient(id);
  const contacts = useClientContacts(id);
  const timeline = useClientTimeline(id);
  const reminders = useClientReminders(id);
  const stages = useStages();

  const [busy, setBusy] = useState(false);

  if (client.error) {
    return (
      <div className="px-8 py-6">
        <ErrorState error={client.error} />
      </div>
    );
  }

  if (!client.data) {
    return (
      <div className="px-8 py-6">
        <LoadingRows rows={5} />
      </div>
    );
  }

  const c = client.data;
  const { id: _id, ...withoutId } = c;
  const stageList = [...(stages.data ?? [])].sort(
    (a, b) => a.position - b.position,
  );
  const currentStage = stageList.find((s) => s.id === c.stage_id);
  const entries = byOccurredDesc(timeline.data ?? []);
  const openReminders = byDueAsc(
    (reminders.data ?? []).filter((r) => r.state !== "done"),
  );
  const doneReminders = (reminders.data ?? []).filter(
    (r) => r.state === "done",
  );
  // The header's "E-mail" goes to the primary contact, or the first one
  // with an address; each card has its own link for the others.
  const withEmail = (contacts.data ?? []).filter((x) => x.email);
  const mailTo = withEmail.find((x) => x.is_primary === 1) ?? withEmail[0];

  const changeStage = async (nextStageId: number) => {
    setBusy(true);
    try {
      const to = await moveClientToStage(c, stageList, nextStageId);
      if (to) toast.success(`Déplacé vers « ${to} »`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  const changeState = async (next: ClientState) => {
    const label = `${labelOf(c.state)} → ${labelOf(next)}`;
    setBusy(true);
    try {
      await changeClientState(c, next, label);
      toast.success("Statut mis à jour");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    setBusy(true);
    try {
      await api.clients.archive(c.id, { ...withoutId, updated_at: nowEpoch() });
      await revalidateClient(c.id);
      toast.success("Client archivé — son historique est conservé");
      router.push("/clients");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link
              href="/clients"
              className="inline-flex items-center gap-1 transition-colors duration-200 hover:text-accent-tx"
            >
              <ArrowLeft className="size-3" />
              Clients
            </Link>
            <span aria-hidden>/</span>
            <span>{c.kind === "company" ? "Entreprise" : "Particulier"}</span>
            {c.sector ? (
              <>
                <span aria-hidden>·</span>
                <span>{c.sector}</span>
              </>
            ) : null}
            {c.deleted === 1 ? (
              <span className="text-destructive">· archivé</span>
            ) : null}
          </span>
        }
        title={c.name}
        subtitle={
          <span className="inline-flex items-center gap-2">
            <StateBadge state={c.state} />
            <StateHelp state={c.state} />
          </span>
        }
        actions={
          <>
            {mailTo ? (
              <ComposeDialog
                clientId={c.id}
                contactId={mailTo.id}
                draft={{ to: addressOf(mailTo) }}
                trigger={
                  <Button variant="outline" size="sm">
                    <Mail />
                    E-mail
                  </Button>
                }
              />
            ) : null}
            <ReminderDialog
              clientId={c.id}
              trigger={
                <Button variant="outline" size="sm">
                  <Plus />
                  Rappel
                </Button>
              }
            />
            <ClientDialog
              client={c}
              trigger={
                <Button size="sm">
                  <Pencil />
                  Modifier
                </Button>
              }
            />
          </>
        }
      />

      <div className="px-8 py-6">
        <Panel className="mb-6 flex flex-wrap items-end gap-4 p-4">
          <SelectField
            label="Étape du pipeline"
            value={String(c.stage_id)}
            onChange={(v) => changeStage(Number(v))}
            className="w-56"
            options={stageList.map((s) => ({
              value: String(s.id),
              label: s.name,
            }))}
          />
          <SelectField
            label="Statut"
            value={c.state}
            onChange={(v) => changeState(v as ClientState)}
            className="w-44"
            help={<StatesHelp />}
            options={CLIENT_STATES.map((s) => ({
              value: s.value,
              label: s.label,
            }))}
          />
          <div className="flex-1" />
          {c.deleted === 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={archive}
              disabled={busy}
              className="text-muted-foreground"
            >
              <Archive />
              Archiver
            </Button>
          ) : null}
        </Panel>

        <Tabs defaultValue="apercu">
          <TabsList>
            <TabsTrigger value="apercu">Aperçu</TabsTrigger>
            <TabsTrigger value="historique">
              Historique ({entries.length})
            </TabsTrigger>
            <TabsTrigger value="contacts">
              Contacts ({contacts.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="rappels">
              Rappels ({openReminders.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="apercu">
            <div className="grid gap-6 lg:grid-cols-2">
              <Panel as="dl" className="divide-y px-5 text-sm">
                <Row label="Étape" value={currentStage?.name ?? "—"} />
                <Row label="Raison sociale" value={c.legal_name || "—"} />
                <Row label="SIRET" value={c.siret || "—"} />
                <Row label="Secteur" value={c.sector || "—"} />
                <Row label="Adresse" value={c.address || "—"} />
                <Row
                  label="Site web"
                  value={
                    c.website ? (
                      <a
                        href={c.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent-tx underline-offset-4 hover:underline"
                      >
                        {c.website}
                      </a>
                    ) : (
                      "—"
                    )
                  }
                />
                <Row label="Source" value={c.source || "—"} />
                <Row label="Client depuis" value={formatDate(c.created_at)} />
                <Row
                  label="Dernière modification"
                  value={formatDateTime(c.updated_at)}
                />
              </Panel>

              <Panel className="p-5">
                <Eyebrow className="mb-3">Notes</Eyebrow>
                <p className="whitespace-pre-wrap text-sm leading-relaxed">
                  {c.notes || (
                    <span className="text-muted-foreground">
                      Aucune note pour l&apos;instant.
                    </span>
                  )}
                </p>
              </Panel>
            </div>
          </TabsContent>

          <TabsContent value="historique" className="space-y-6">
            <TimelineComposer clientId={c.id} contacts={contacts.data ?? []} />

            {timeline.isLoading ? (
              <LoadingRows rows={4} />
            ) : entries.length === 0 ? (
              <EmptyState
                title="Historique vide"
                hint="Ajoutez une note, un appel ou un rendez-vous ci-dessus."
              />
            ) : (
              // The ledger: one hairline per entry, the date column in mono.
              <Panel as="ol" className="divide-y px-5">
                {entries.map((entry) => (
                  <li key={entry.id} className="flex gap-5 py-4">
                    <div className="tnum w-24 shrink-0 pt-0.5 font-mono text-[11px] text-subtle">
                      {formatDate(entry.occurred_at)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <KindBadge kind={entry.kind} />
                        <span className="text-sm font-medium">
                          {entry.subject || "(sans objet)"}
                        </span>
                        {entry.duration_minutes > 0 ? (
                          <span className="tnum font-mono text-[10.5px] tracking-[0.08em] text-subtle">
                            {entry.duration_minutes} min
                          </span>
                        ) : null}
                      </div>
                      {entry.content ? (
                        <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                          {entry.content}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </Panel>
            )}
          </TabsContent>

          <TabsContent value="contacts" className="space-y-4">
            <div className="flex justify-end">
              <ContactDialog
                clientId={c.id}
                trigger={
                  <Button size="sm">
                    <Plus />
                    Nouveau contact
                  </Button>
                }
              />
            </div>

            {contacts.isLoading ? (
              <LoadingRows rows={2} />
            ) : (contacts.data ?? []).length === 0 ? (
              <EmptyState title="Aucun contact" />
            ) : (
              <ul className="hairline-grid sm:grid-cols-2">
                {(contacts.data ?? [])
                  .sort((a, b) => b.is_primary - a.is_primary)
                  .map((contact) => (
                    <li key={contact.id} className="bg-card p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 font-heading text-[15px] font-bold tracking-tight">
                            {`${contact.first_name} ${contact.last_name}`.trim() ||
                              "Sans nom"}
                            {contact.is_primary === 1 ? (
                              <Star
                                className="size-3 fill-current text-primary"
                                aria-label="Contact principal"
                              />
                            ) : null}
                          </p>
                          {contact.role ? (
                            <Eyebrow className="mt-1">{contact.role}</Eyebrow>
                          ) : null}
                        </div>
                        <ContactDialog
                          clientId={c.id}
                          contact={contact}
                          trigger={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Modifier le contact"
                            >
                              <Pencil />
                            </Button>
                          }
                        />
                      </div>

                      <div className="mt-4 space-y-1.5 text-sm">
                        {contact.email ? (
                          <ComposeDialog
                            clientId={c.id}
                            contactId={contact.id}
                            draft={{ to: addressOf(contact) }}
                            trigger={
                              <button
                                type="button"
                                className="flex items-center gap-2 text-muted-foreground transition-colors duration-200 hover:text-accent-tx"
                              >
                                <Mail className="size-3.5" />
                                {contact.email}
                              </button>
                            }
                          />
                        ) : null}
                        {contact.phone ? (
                          <a
                            href={`tel:${contact.phone}`}
                            className="flex items-center gap-2 text-muted-foreground transition-colors duration-200 hover:text-accent-tx"
                          >
                            <Phone className="size-3.5" />
                            {contact.phone}
                          </a>
                        ) : null}
                      </div>
                    </li>
                  ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="rappels" className="space-y-4">
            <div className="flex justify-end">
              <ReminderDialog
                clientId={c.id}
                trigger={
                  <Button size="sm">
                    <Plus />
                    Nouveau rappel
                  </Button>
                }
              />
            </div>

            {reminders.isLoading ? (
              <LoadingRows rows={2} />
            ) : openReminders.length === 0 ? (
              <EmptyState title="Aucun rappel en cours" />
            ) : (
              <Panel as="ul" className="divide-y px-4">
                {openReminders.map((reminder) => (
                  <ReminderRow
                    key={reminder.id}
                    reminder={reminder}
                    showClient={false}
                  />
                ))}
              </Panel>
            )}

            {doneReminders.length > 0 ? (
              <details className="group/done pt-2">
                <summary className="cursor-pointer list-none font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase transition-colors duration-200 hover:text-foreground">
                  <span className="mr-2 inline-block transition-transform duration-200 ease-[var(--ease)] group-open/done:rotate-90">
                    ›
                  </span>
                  {doneReminders.length} rappel
                  {doneReminders.length > 1 ? "s" : ""} terminé
                  {doneReminders.length > 1 ? "s" : ""}
                </summary>
                <Panel as="ul" className="mt-3 divide-y px-4 opacity-70">
                  {doneReminders.map((reminder) => (
                    <ReminderRow
                      key={reminder.id}
                      reminder={reminder}
                      showClient={false}
                    />
                  ))}
                </Panel>
              </details>
            ) : null}
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
        {label}
      </dt>
      <dd className="min-w-0 text-right">{value}</dd>
    </div>
  );
}
