"use client";

import { Check, Clock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { effectiveDue } from "@/lib/derive";
import { DAY, formatDate, formatRelativeDays, nowEpoch } from "@/lib/format";
import { K, revalidate } from "@/lib/hooks";
import type { Client, Reminder } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The PUT body is the whole record minus its id — there are no partial
 * updates on the generated API. */
const withoutId = ({ id: _id, ...rest }: Reminder) => rest;

export function ReminderRow({
  reminder,
  client,
  showClient = true,
}: {
  reminder: Reminder;
  client?: Client;
  showClient?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const due = effectiveDue(reminder);
  const overdue = due < nowEpoch() && reminder.state !== "done";

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await revalidate(K.reminders, K.clientReminders(reminder.client_id));
      toast.success(label);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  const complete = () =>
    run("Rappel terminé", () =>
      api.reminders.complete(reminder.id, withoutId(reminder), nowEpoch()),
    );

  const snooze = () =>
    run("Reporté d'une semaine", () =>
      api.reminders.update(reminder.id, {
        ...withoutId(reminder),
        state: "snoozed",
        snoozed_until: nowEpoch() + 7 * DAY,
      }),
    );

  return (
    <li className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{reminder.title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[10.5px] tracking-[0.06em] text-subtle">
          <span className={cn("tnum", overdue && "text-destructive")}>
            {formatDate(due)} · {formatRelativeDays(due)}
          </span>
          {showClient && client ? (
            <>
              <span aria-hidden>·</span>
              <Link
                href={`/clients/${client.id}`}
                className="font-sans text-xs tracking-normal text-muted-foreground transition-colors duration-200 hover:text-accent-tx"
              >
                {client.name}
              </Link>
            </>
          ) : null}
          {reminder.state === "snoozed" ? (
            <>
              <span aria-hidden>·</span>
              <span className="uppercase">reporté</span>
            </>
          ) : null}
        </p>
      </div>

      {reminder.state !== "done" ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            onClick={snooze}
            title="Reporter d'une semaine"
            aria-label="Reporter d'une semaine"
          >
            <Clock />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            onClick={complete}
            title="Marquer comme fait"
            aria-label="Marquer comme fait"
          >
            <Check />
          </Button>
        </div>
      ) : null}
    </li>
  );
}
