"use client";

import { Plus } from "lucide-react";
import { useMemo } from "react";

import { EmptyState, ErrorState, LoadingRows } from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { ReminderDialog } from "@/components/reminders/reminder-dialog";
import { ReminderRow } from "@/components/reminders/reminder-row";
import { Button } from "@/components/ui/button";
import { bucketReminders, byDueAsc } from "@/lib/derive";
import { nowEpoch } from "@/lib/format";
import { useClients, useReminders } from "@/lib/hooks";
import type { Reminder } from "@/lib/types";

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
    { title: "Aujourd'hui", items: buckets.today },
    { title: "Cette semaine", items: buckets.week },
    { title: "Plus tard", items: buckets.later },
  ];

  const total = sections.reduce((n, s) => n + s.items.length, 0);

  return (
    <>
      <PageHeader
        title="Rappels"
        subtitle={`${total} rappel${total > 1 ? "s" : ""} en cours`}
        actions={
          <ReminderDialog
            clients={clients.data ?? []}
            trigger={
              <Button>
                <Plus className="size-4" />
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
          <div className="space-y-6">
            {sections
              .filter((section) => section.items.length > 0)
              .map((section) => (
                <section key={section.title}>
                  <h2
                    className={`mb-1 text-xs font-medium tracking-wide uppercase ${section.tone ?? "text-muted-foreground"}`}
                  >
                    {section.title} ({section.items.length})
                  </h2>
                  <ul className="divide-y rounded-lg border bg-card px-4">
                    {section.items.map((reminder) => (
                      <ReminderRow
                        key={reminder.id}
                        reminder={reminder}
                        client={byId.get(reminder.client_id)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
          </div>
        )}

        {done.length > 0 ? (
          <details className="mt-8">
            <summary className="cursor-pointer text-sm text-muted-foreground">
              {done.length} rappel{done.length > 1 ? "s" : ""} terminé
              {done.length > 1 ? "s" : ""}
            </summary>
            <ul className="mt-2 divide-y rounded-lg border bg-card px-4 opacity-70">
              {done.slice(0, 20).map((reminder) => (
                <ReminderRow
                  key={reminder.id}
                  reminder={reminder}
                  client={byId.get(reminder.client_id)}
                />
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </>
  );
}
