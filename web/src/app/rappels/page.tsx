"use client";

import { Plus } from "lucide-react";
import { useMemo } from "react";

import {
  EmptyState,
  ErrorState,
  Eyebrow,
  LoadingRows,
  Panel,
} from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { ReminderDialog } from "@/components/reminders/reminder-dialog";
import { ReminderRow } from "@/components/reminders/reminder-row";
import { Button } from "@/components/ui/button";
import { bucketReminders, byDueAsc } from "@/lib/derive";
import { nowEpoch } from "@/lib/format";
import { useClients, useReminders } from "@/lib/hooks";
import type { Reminder } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function RemindersPage() {
  const reminders = useReminders();
  const clients = useClients();

  const byId = useMemo(
    () => new Map((clients.data ?? []).map((c) => [c.id, c])),
    [clients.data],
  );

  const buckets = bucketReminders(reminders.data ?? [], nowEpoch());
  const done = byDueAsc(
    (reminders.data ?? []).filter((r) => r.state === "done"),
  ).reverse();

  const sections: { title: string; items: Reminder[]; tone?: string }[] = [
    { title: "En retard", items: buckets.overdue, tone: "text-destructive" },
    { title: "Aujourd'hui", items: buckets.today, tone: "text-accent-tx" },
    { title: "Cette semaine", items: buckets.week },
    { title: "Plus tard", items: buckets.later },
  ];

  const total = sections.reduce((n, s) => n + s.items.length, 0);

  return (
    <>
      <PageHeader
        eyebrow="Relances"
        title="Rappels"
        subtitle={`${total} rappel${total > 1 ? "s" : ""} en cours`}
        actions={
          <ReminderDialog
            clients={clients.data ?? []}
            trigger={
              <Button size="sm">
                <Plus />
                Nouveau rappel
              </Button>
            }
          />
        }
      />

      <div className="max-w-3xl px-8 py-6">
        {reminders.error ? (
          <ErrorState error={reminders.error} />
        ) : reminders.isLoading ? (
          <LoadingRows rows={5} />
        ) : total === 0 ? (
          <EmptyState
            title="Aucun rappel en cours"
            hint="Créez un rappel pour ne pas laisser un client sans nouvelles."
          />
        ) : (
          <div className="space-y-8">
            {sections
              .filter((section) => section.items.length > 0)
              .map((section) => (
                <section key={section.title}>
                  <Eyebrow
                    className={cn(
                      "mb-2 flex items-baseline gap-2",
                      section.tone,
                    )}
                  >
                    {section.title}
                    <span className="tnum text-subtle">
                      {section.items.length}
                    </span>
                  </Eyebrow>
                  <Panel>
                    <ul className="divide-y px-4">
                      {section.items.map((reminder) => (
                        <ReminderRow
                          key={reminder.id}
                          reminder={reminder}
                          client={byId.get(reminder.client_id)}
                        />
                      ))}
                    </ul>
                  </Panel>
                </section>
              ))}
          </div>
        )}

        {done.length > 0 ? (
          <details className="group/done mt-10">
            <summary className="cursor-pointer list-none font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase transition-colors duration-200 hover:text-foreground">
              <span className="mr-2 inline-block transition-transform duration-200 ease-[var(--ease)] group-open/done:rotate-90">
                ›
              </span>
              {done.length} rappel{done.length > 1 ? "s" : ""} terminé
              {done.length > 1 ? "s" : ""}
            </summary>
            <Panel className="mt-3 opacity-70">
              <ul className="divide-y px-4">
                {done.slice(0, 20).map((reminder) => (
                  <ReminderRow
                    key={reminder.id}
                    reminder={reminder}
                    client={byId.get(reminder.client_id)}
                  />
                ))}
              </ul>
            </Panel>
          </details>
        ) : null}
      </div>
    </>
  );
}
