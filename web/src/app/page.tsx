"use client";

import Link from "next/link";

import {
  EmptyState,
  ErrorState,
  Eyebrow,
  KindBadge,
  LoadingRows,
  MoreLink,
  Stat,
} from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { ReminderRow } from "@/components/reminders/reminder-row";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  bucketReminders,
  byOccurredDesc,
  clientsToRelance,
  summariseByStage,
} from "@/lib/derive";
import { formatDate, formatLongDate, nowEpoch } from "@/lib/format";
import {
  useClients,
  useRelanceThreshold,
  useReminders,
  useStages,
  useTimeline,
} from "@/lib/hooks";

export default function DashboardPage() {
  const clients = useClients();
  const stages = useStages();
  const timeline = useTimeline();
  const reminders = useReminders();
  const threshold = useRelanceThreshold();

  const error =
    clients.error ?? stages.error ?? timeline.error ?? reminders.error;

  const now = nowEpoch();
  const buckets = bucketReminders(reminders.data ?? [], now);
  const dueNow = [...buckets.overdue, ...buckets.today];
  const byStage = summariseByStage(clients.data ?? [], stages.data ?? []);
  const recent = byOccurredDesc(timeline.data ?? []).slice(0, 8);
  const relance = clientsToRelance(
    clients.data ?? [],
    timeline.data ?? [],
    threshold,
    now,
  );

  const byId = new Map((clients.data ?? []).map((c) => [c.id, c]));
  const activeClients = (clients.data ?? []).filter(
    (c) => c.state === "active",
  ).length;
  const openStages = byStage.filter(
    ({ stage }) => stage.is_won !== 1 && stage.is_lost !== 1,
  );
  const inPipeline = openStages.reduce((n, s) => n + s.clients.length, 0);

  // Numbers only once everything they depend on has arrived.
  const ready = !(
    clients.isLoading ||
    stages.isLoading ||
    timeline.isLoading ||
    reminders.isLoading
  );
  const num = (n: number) => (ready ? n : "—");

  return (
    <>
      <PageHeader
        eyebrow={formatLongDate(now)}
        title="Tableau de bord"
        subtitle="Ce qui attend aujourd'hui, et ce qui bouge."
      />

      {error ? (
        <div className="px-8 py-6">
          <ErrorState error={error} />
        </div>
      ) : (
        <>
          {/* Stats band: a hairline grid where the gaps are the rules. */}
          <div className="hairline-grid grid-cols-2 border-x-0 lg:grid-cols-4">
            <Stat
              label="À faire"
              value={num(dueNow.length)}
              hint="En retard ou aujourd'hui"
              tone={ready && dueNow.length > 0 ? "destructive" : "default"}
              href="/rappels"
            />
            <Stat
              label="À relancer"
              value={num(relance.length)}
              hint={`Sans activité depuis ${threshold} j`}
              tone={ready && relance.length > 0 ? "accent" : "default"}
              href="/clients"
            />
            <Stat
              label="En pipeline"
              value={num(inPipeline)}
              hint={`Sur ${openStages.length} étape${openStages.length > 1 ? "s" : ""} ouverte${openStages.length > 1 ? "s" : ""}`}
              href="/pipeline"
            />
            <Stat
              label="Clients actifs"
              value={num(activeClients)}
              hint={`${clients.data?.length ?? 0} au total`}
              tone={ready && activeClients > 0 ? "success" : "default"}
              href="/clients"
            />
          </div>

          <div className="grid gap-6 px-8 py-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card size="sm">
                <CardHeader>
                  <CardTitle>À faire</CardTitle>
                  <CardDescription>
                    Les rappels en retard et ceux du jour.
                  </CardDescription>
                  <CardAction>
                    <MoreLink href="/rappels">Tous les rappels</MoreLink>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  {reminders.isLoading ? (
                    <LoadingRows rows={3} />
                  ) : dueNow.length === 0 ? (
                    <EmptyState
                      title="Rien à faire aujourd'hui"
                      hint="Les rappels en retard et ceux du jour apparaissent ici."
                    />
                  ) : (
                    <ul className="divide-y border-t">
                      {dueNow.map((reminder) => (
                        <ReminderRow
                          key={reminder.id}
                          reminder={reminder}
                          client={byId.get(reminder.client_id)}
                        />
                      ))}
                    </ul>
                  )}

                  {buckets.week.length > 0 ? (
                    <Eyebrow className="mt-4">
                      + {buckets.week.length} rappel
                      {buckets.week.length > 1 ? "s" : ""} dans les 7 prochains
                      jours
                    </Eyebrow>
                  ) : null}
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardTitle>Activité récente</CardTitle>
                  <CardDescription>
                    Les dernières notes, appels et rendez-vous.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {timeline.isLoading ? (
                    <LoadingRows rows={4} />
                  ) : recent.length === 0 ? (
                    <EmptyState
                      title="Aucune activité"
                      hint="Les notes, appels et rendez-vous s'affichent ici."
                    />
                  ) : (
                    <ul className="divide-y border-t">
                      {recent.map((entry) => {
                        const client = byId.get(entry.client_id);
                        return (
                          <li key={entry.id} className="flex gap-4 py-3">
                            <span className="tnum w-20 shrink-0 pt-0.5 font-mono text-[11px] text-subtle">
                              {formatDate(entry.occurred_at)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2.5">
                                <KindBadge kind={entry.kind} />
                                <span className="truncate text-sm font-medium">
                                  {entry.subject || "(sans objet)"}
                                </span>
                              </div>
                              {client ? (
                                <Link
                                  href={`/clients/${client.id}`}
                                  className="text-xs text-muted-foreground transition-colors duration-200 hover:text-accent-tx"
                                >
                                  {client.name}
                                </Link>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-6">
              <Card size="sm">
                <CardHeader>
                  <CardTitle>Pipeline</CardTitle>
                  <CardDescription>Clients par étape.</CardDescription>
                  <CardAction>
                    <MoreLink href="/pipeline">Voir</MoreLink>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  {stages.isLoading ? (
                    <LoadingRows rows={5} />
                  ) : (
                    <ul className="divide-y border-t">
                      {byStage.map(({ stage, clients: inStage }) => (
                        <li key={stage.id}>
                          <Link
                            href={`/pipeline#stage-${stage.id}`}
                            className="flex items-center justify-between gap-3 py-2.5 text-sm transition-colors duration-200 hover:text-accent-tx"
                          >
                            <span className="truncate">{stage.name}</span>
                            <span className="tnum font-mono text-[11px] text-subtle">
                              {inStage.length}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardTitle>À relancer</CardTitle>
                  <CardDescription>
                    Sans activité depuis {threshold} jours ou plus.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {clients.isLoading || timeline.isLoading ? (
                    <LoadingRows rows={3} />
                  ) : relance.length === 0 ? (
                    <EmptyState title="Tout le monde a été contacté" />
                  ) : (
                    <ul className="divide-y border-t">
                      {relance.slice(0, 8).map(({ client, days }) => (
                        <li key={client.id}>
                          <Link
                            href={`/clients/${client.id}`}
                            className="flex items-center justify-between gap-3 py-2.5 text-sm transition-colors duration-200 hover:text-accent-tx"
                          >
                            <span className="truncate">{client.name}</span>
                            <span className="tnum shrink-0 font-mono text-[11px] text-subtle">
                              {days} j
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
