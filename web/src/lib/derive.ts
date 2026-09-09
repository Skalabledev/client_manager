// Four things the plan asks for that the backend cannot do, computed here
// instead.
//
// Trust's generated `list` has no ORDER BY, and its `filters {}` are
// equality-only — there is no `due_at <= now` and no cross-entity query. So
// ordering, due-date bucketing and the "clients à relancer" rule are all
// client-side. Everything below is a pure function over already-fetched
// rows, which keeps it testable and keeps the components dumb.

import { DAY, daysBetween, nowEpoch, startOfDay } from "./format";
import type { Client, PipelineStage, Reminder, TimelineEntry } from "./types";

export const byOccurredDesc = (entries: TimelineEntry[]) =>
  [...entries].sort((a, b) => b.occurred_at - a.occurred_at || b.id - a.id);

export const byDueAsc = (reminders: Reminder[]) =>
  [...reminders].sort((a, b) => a.due_at - b.due_at || a.id - b.id);

export type ReminderBuckets = {
  overdue: Reminder[];
  today: Reminder[];
  week: Reminder[];
  later: Reminder[];
};

/**
 * Splits pending reminders by due date. A snoozed reminder is treated as
 * due at `snoozed_until`, which is the whole point of snoozing it.
 */
export function bucketReminders(
  reminders: Reminder[],
  now = nowEpoch(),
): ReminderBuckets {
  const today = startOfDay(now);
  const buckets: ReminderBuckets = {
    overdue: [],
    today: [],
    week: [],
    later: [],
  };

  for (const reminder of reminders) {
    if (reminder.state === "done") continue;
    const due = startOfDay(effectiveDue(reminder));
    if (due < today) buckets.overdue.push(reminder);
    else if (due === today) buckets.today.push(reminder);
    else if (due <= today + 7 * DAY) buckets.week.push(reminder);
    else buckets.later.push(reminder);
  }

  for (const key of Object.keys(buckets) as (keyof ReminderBuckets)[]) {
    buckets[key] = byDueAsc(buckets[key]);
  }
  return buckets;
}

export const effectiveDue = (reminder: Reminder) =>
  reminder.state === "snoozed" && reminder.snoozed_until > 0
    ? reminder.snoozed_until
    : reminder.due_at;

/** client_id → epoch of its most recent timeline entry. */
export function lastActivityByClient(entries: TimelineEntry[]) {
  const last = new Map<number, number>();
  for (const entry of entries) {
    const current = last.get(entry.client_id) ?? 0;
    if (entry.occurred_at > current)
      last.set(entry.client_id, entry.occurred_at);
  }
  return last;
}

export type Relance = { client: Client; lastActivity: number; days: number };

/**
 * Clients with no timeline entry in the last `thresholdDays`. A client that
 * has never been touched counts from its creation date, otherwise every new
 * client would look neglected the moment it is created.
 */
export function clientsToRelance(
  clients: Client[],
  entries: TimelineEntry[],
  thresholdDays: number,
  now = nowEpoch(),
): Relance[] {
  const last = lastActivityByClient(entries);

  return clients
    .filter((c) => c.deleted === 0 && c.state !== "lost")
    .map((client) => {
      const lastActivity = last.get(client.id) ?? client.created_at;
      return { client, lastActivity, days: daysBetween(lastActivity, now) };
    })
    .filter((r) => r.days >= thresholdDays)
    .sort((a, b) => b.days - a.days);
}

export type StageSummary = {
  stage: PipelineStage;
  clients: Client[];
};

/** Groups active clients by pipeline stage, in stage order. */
export function summariseByStage(
  clients: Client[],
  stages: PipelineStage[],
): StageSummary[] {
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  return ordered.map((stage) => ({
    stage,
    clients: clients.filter((c) => c.deleted === 0 && c.stage_id === stage.id),
  }));
}

export const settingValue = (
  settings: { key: string; value: string }[] | undefined,
  key: string,
  fallback: string,
) => settings?.find((s) => s.key === key)?.value ?? fallback;
