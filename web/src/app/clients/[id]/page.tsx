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
import { TimelineComposer } from "@/components/clients/timeline-composer";
import {
  EmptyState,
  ErrorState,
  KindBadge,
  LoadingRows,
  StateBadge,
} from "@/components/common";
import { SelectField } from "@/components/form";
import { PageHeader } from "@/components/layout/page-header";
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
import { CLIENT_STATES, type ClientState } from "@/lib/types";

const labelOf = (state: ClientState) =>
  CLIENT_STATES.find((s) => s.value === state)?.label ?? state;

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
        title={c.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StateBadge state={c.state} />
            <span>·</span>
            <span>{c.kind === "company" ? "Entreprise" : "Particulier"}</span>
            {c.sector ? (
              <>
                <span>·</span>
                <span>{c.sector}</span>
              </>
            ) : null}
            {c.deleted === 1 ? (
              <span className="font-medium text-destructive">· archivé</span>
            ) : null}
          </span>
        }
        actions={
          <>
            <Button variant="ghost" render={<Link href="/clients" />}>
              <ArrowLeft className="size-4" />
              Clients
            </Button>
            <ClientDialog
              client={c}
              trigger={
                <Button variant="outline">
                  <Pencil className="size-4" />
                  Modifier
                </Button>
              }
            />
          </>
        }
      />

      <div className="px-8 py-6">
        <div className="mb-6 flex flex-wrap items-end gap-4 rounded-lg border bg-card p-4">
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
            options={CLIENT_STATES.map((s) => ({
              value: s.value,
              label: s.label,
            }))}
          />
          <div className="flex-1" />
          <ReminderDialog
            clientId={c.id}
            trigger={
              <Button variant="outline" size="sm">
                <Plus className="size-4" />
                Rappel
              </Button>
            }
          />
          {c.deleted === 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={archive}
              disabled={busy}
              className="text-muted-foreground"
            >
              <Archive className="size-4" />
              Archiver
            </Button>
          ) : null}
        </div>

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

          <TabsContent value="apercu" className="pt-4">
            <div className="grid gap-6 lg:grid-cols-2">
              <dl className="space-y-3 rounded-lg border bg-card p-4 text-sm">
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
                        className="text-primary hover:underline"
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
              </dl>

              <div className="rounded-lg border bg-card p-4">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Notes
                </p>
                <p className="whitespace-pre-wrap text-sm">
                  {c.notes || (
                    <span className="text-muted-foreground">
                      Aucune note pour l&apos;instant.
                    </span>
                  )}
                </p>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="historique" className="space-y-4 pt-4">
            <TimelineComposer clientId={c.id} contacts={contacts.data ?? []} />

            {timeline.isLoading ? (
              <LoadingRows rows={4} />
            ) : entries.length === 0 ? (
              <EmptyState
                title="Historique vide"
                hint="Ajoutez une note, un appel ou un rendez-vous ci-dessus."
              />
            ) : (
              <ol className="space-y-3">
                {entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex gap-4 rounded-lg border bg-card p-3"
                  >
                    <div className="tnum w-24 shrink-0 text-xs text-muted-foreground">
                      {formatDate(entry.occurred_at)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <KindBadge kind={entry.kind} />
                        <span className="text-sm font-medium">
                          {entry.subject || "(sans objet)"}
                        </span>
                        {entry.duration_minutes > 0 ? (
                          <span className="text-xs text-muted-foreground">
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
              </ol>
            )}
          </TabsContent>

          <TabsContent value="contacts" className="space-y-4 pt-4">
            <div className="flex justify-end">
              <ContactDialog
                clientId={c.id}
                trigger={
                  <Button size="sm">
                    <Plus className="size-4" />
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
              <ul className="grid gap-3 sm:grid-cols-2">
                {(contacts.data ?? [])
                  .sort((a, b) => b.is_primary - a.is_primary)
                  .map((contact) => (
                    <li
                      key={contact.id}
                      className="rounded-lg border bg-card p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 font-medium">
                            {`${contact.first_name} ${contact.last_name}`.trim() ||
                              "Sans nom"}
                            {contact.is_primary === 1 ? (
                              <Star className="size-3.5 fill-current text-chart-1" />
                            ) : null}
                          </p>
                          {contact.role ? (
                            <p className="text-sm text-muted-foreground">
                              {contact.role}
                            </p>
                          ) : null}
                        </div>
                        <ContactDialog
                          clientId={c.id}
                          contact={contact}
                          trigger={
                            <Button variant="ghost" size="sm">
                              <Pencil className="size-3.5" />
                            </Button>
                          }
                        />
                      </div>

                      <div className="mt-3 space-y-1 text-sm">
                        {contact.email ? (
                          <a
                            href={`mailto:${contact.email}`}
                            className="flex items-center gap-2 text-muted-foreground hover:text-foreground"
                          >
                            <Mail className="size-3.5" />
                            {contact.email}
                          </a>
                        ) : null}
                        {contact.phone ? (
                          <a
                            href={`tel:${contact.phone}`}
                            className="flex items-center gap-2 text-muted-foreground hover:text-foreground"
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

          <TabsContent value="rappels" className="space-y-4 pt-4">
            <div className="flex justify-end">
              <ReminderDialog
                clientId={c.id}
                trigger={
                  <Button size="sm">
                    <Plus className="size-4" />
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
              <ul className="divide-y rounded-lg border bg-card px-4">
                {openReminders.map((reminder) => (
                  <ReminderRow
                    key={reminder.id}
                    reminder={reminder}
                    showClient={false}
                  />
                ))}
              </ul>
            )}

            {doneReminders.length > 0 ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  {doneReminders.length} rappel
                  {doneReminders.length > 1 ? "s" : ""} terminé
                  {doneReminders.length > 1 ? "s" : ""}
                </summary>
                <ul className="mt-2 divide-y rounded-lg border bg-card px-4">
                  {doneReminders.map((reminder) => (
                    <ReminderRow
                      key={reminder.id}
                      reminder={reminder}
                      showClient={false}
                    />
                  ))}
                </ul>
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
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{value}</dd>
    </div>
  );
}
