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
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{reminder.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span
            className={cn("tnum", overdue && "font-medium text-destructive")}
          >
            {formatDate(due)} · {formatRelativeDays(due)}
          </span>
          {showClient && client ? (
            <>
              <span aria-hidden>·</span>
              <Link
                href={`/clients/${client.id}`}
                className="hover:text-foreground"
              >
                {client.name}
              </Link>
            </>
          ) : null}
          {reminder.state === "snoozed" ? (
            <>
              <span aria-hidden>·</span>
              <span>reporté</span>
            </>
          ) : null}
        </p>
      </div>

      {reminder.state !== "done" ? (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={snooze}
            title="Reporter d'une semaine"
          >
            <Clock className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={complete}
            title="Marquer comme fait"
          >
            <Check className="size-4" />
          </Button>
        </div>
      ) : null}
    </li>
  );
}
