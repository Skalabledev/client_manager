"use client";

import {
  AlertTriangle,
  Check,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";

import { Eyebrow } from "@/components/common";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** One line of the conversation. Tool calls are entries too, in order. */
export type Entry =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | {
      kind: "tool";
      id: string;
      label: string;
      state: "running" | "ok" | "error";
      summary: string;
    }
  | {
      kind: "approval";
      id: string;
      label: string;
      detail: string;
      answer?: "allow" | "deny";
    }
  | { kind: "error"; id: string; text: string };

export function Transcript({
  entries,
  onDecide,
  busy,
}: {
  entries: Entry[];
  onDecide: (id: string, allow: boolean) => void;
  busy: boolean;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-8 py-8">
      {entries.map((entry) => (
        <Row key={entry.id} entry={entry} onDecide={onDecide} />
      ))}
      {busy && entries.at(-1)?.kind !== "tool" ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />…
        </p>
      ) : null}
    </div>
  );
}

function Row({
  entry,
  onDecide,
}: {
  entry: Entry;
  onDecide: (id: string, allow: boolean) => void;
}) {
  if (entry.kind === "user") {
    return (
      <div className="self-end max-w-[85%] bg-[var(--fill-2)] px-4 py-2.5 text-sm whitespace-pre-wrap">
        {entry.text}
      </div>
    );
  }

  if (entry.kind === "assistant") {
    return (
      <div className="flex gap-3">
        <Sparkles
          className="mt-1 size-3.5 shrink-0 text-accent-tx"
          strokeWidth={1.75}
        />
        <div className="min-w-0 text-sm leading-relaxed whitespace-pre-wrap">
          {entry.text}
        </div>
      </div>
    );
  }

  if (entry.kind === "tool") {
    // A tool call is background noise until it fails, so it renders as one
    // dim mono line — the same register as the rest of the app's metadata.
    return (
      <div className="flex items-center gap-2.5 pl-6.5">
        {entry.state === "running" ? (
          <Loader2 className="size-3 shrink-0 animate-spin text-subtle" />
        ) : entry.state === "ok" ? (
          <Check className="size-3 shrink-0 text-success" />
        ) : (
          <AlertTriangle className="size-3 shrink-0 text-destructive" />
        )}
        <span
          className={cn(
            "font-mono text-[10.5px] tracking-[0.12em] uppercase",
            entry.state === "error" ? "text-destructive" : "text-subtle",
          )}
        >
          {entry.label}
        </span>
        {entry.state === "error" && entry.summary ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {entry.summary}
          </span>
        ) : null}
      </div>
    );
  }

  if (entry.kind === "approval") {
    const answered = entry.answer !== undefined;
    return (
      <div
        className={cn(
          "border-l-2 bg-card p-4",
          answered ? "border-border" : "border-destructive",
        )}
      >
        <div className="flex items-start gap-3">
          <ShieldAlert
            className={cn(
              "mt-0.5 size-4 shrink-0",
              answered ? "text-subtle" : "text-destructive",
            )}
          />
          <div className="min-w-0 flex-1">
            <Eyebrow className={answered ? undefined : "text-destructive"}>
              Confirmation requise
            </Eyebrow>
            <p className="mt-1.5 text-sm font-medium">{entry.label}</p>
            <p className="mt-1 text-sm text-muted-foreground">{entry.detail}</p>

            {answered ? (
              <p className="mt-3 font-mono text-[10.5px] tracking-[0.12em] text-subtle uppercase">
                {entry.answer === "allow" ? "Confirmé" : "Refusé"}
              </p>
            ) : (
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => onDecide(entry.id, true)}
                >
                  <Check />
                  Confirmer
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onDecide(entry.id, false)}
                >
                  <X />
                  Annuler
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 border-l-2 border-destructive bg-destructive/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <p className="min-w-0 text-muted-foreground">{entry.text}</p>
    </div>
  );
}
