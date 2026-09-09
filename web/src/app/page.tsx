"use client";

import { ArrowRight, Bell, Clock, TrendingUp } from "lucide-react";
import Link from "next/link";

import {
  EmptyState,
  ErrorState,
  KindBadge,
  LoadingRows,
} from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { ReminderRow } from "@/components/reminders/reminder-row";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={formatLongDate(now)} />

      <div className="px-8 py-6">
        {error ? (
          <ErrorState error={error} />
        ) : (
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Bell className="size-4" />À faire
                    {dueNow.length > 0 ? (
                      <Badge variant="outline" className="ml-1 font-normal">
                        {dueNow.length}
                      </Badge>
                    ) : null}
                  </CardTitle>
                  <Link
                    href="/rappels"
                    className="text-sm text-muted-foreground hover:text-foreground"
                  >
                    Tous les rappels
                  </Link>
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
                    <ul className="divide-y">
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
                    <p className="mt-3 text-xs text-muted-foreground">
                      + {buckets.week.length} rappel
                      {buckets.week.length > 1 ? "s" : ""} dans les 7 prochains
                      jours
                    </p>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Clock className="size-4" />
                    Activité récente
                  </CardTitle>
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
                    <ul className="divide-y">
                      {recent.map((entry) => {
                        const client = byId.get(entry.client_id);
                        return (
                          <li key={entry.id} className="flex gap-3 py-2.5">
                            <span className="tnum w-20 shrink-0 pt-0.5 text-xs text-muted-foreground">
                              {formatDate(entry.occurred_at)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <KindBadge kind={entry.kind} />
                                <span className="truncate text-sm font-medium">
                                  {entry.subject || "(sans objet)"}
                                </span>
                              </div>
                              {client ? (
                                <Link
                                  href={`/clients/${client.id}`}
                                  className="text-xs text-muted-foreground hover:text-foreground"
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
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <TrendingUp className="size-4" />
                    Pipeline
                  </CardTitle>
                  <Link
                    href="/pipeline"
                    className="text-sm text-muted-foreground hover:text-foreground"
                  >
                    Voir
                  </Link>
                </CardHeader>
                <CardContent>
                  {stages.isLoading ? (
                    <LoadingRows rows={5} />
                  ) : (
                    <ul className="space-y-1.5">
                      {byStage.map(({ stage, clients: inStage }) => (
                        <li key={stage.id}>
                          <Link
                            href={`/pipeline#stage-${stage.id}`}
                            className="flex items-center justify-between rounded px-2 py-1.5 text-sm hover:bg-accent/60"
                          >
                            <span>{stage.name}</span>
                            <span className="tnum text-muted-foreground">
                              {inStage.length}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Clients à relancer
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Sans activité depuis {threshold} jours ou plus
                  </p>
                </CardHeader>
                <CardContent>
                  {clients.isLoading || timeline.isLoading ? (
                    <LoadingRows rows={3} />
                  ) : relance.length === 0 ? (
                    <EmptyState title="Tout le monde a été contacté" />
                  ) : (
                    <ul className="divide-y">
                      {relance.slice(0, 8).map(({ client, days }) => (
                        <li key={client.id}>
                          <Link
                            href={`/clients/${client.id}`}
                            className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary"
                          >
                            <span className="truncate">{client.name}</span>
                            <span className="tnum flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                              {days} j<ArrowRight className="size-3" />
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
        )}
      </div>
    </>
  );
}
