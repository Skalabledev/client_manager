import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CLIENT_STATES,
  type ClientState,
  type TimelineKind,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const STATE_STYLES: Record<ClientState, string> = {
  prospect: "bg-chart-2/15 text-chart-2 border-chart-2/25",
  active: "bg-success/15 text-success border-success/25",
  dormant: "bg-muted text-muted-foreground border-border",
  lost: "bg-destructive/10 text-destructive border-destructive/25",
};

export function StateBadge({ state }: { state: ClientState }) {
  const label = CLIENT_STATES.find((s) => s.value === state)?.label ?? state;
  return (
    <Badge
      variant="outline"
      className={cn("font-normal", STATE_STYLES[state] ?? STATE_STYLES.dormant)}
    >
      {label}
    </Badge>
  );
}

const KIND_LABELS: Record<TimelineKind, string> = {
  note: "Note",
  call: "Appel",
  meeting: "Rendez-vous",
  email: "E-mail",
  system: "Système",
};

const KIND_STYLES: Record<TimelineKind, string> = {
  note: "bg-muted text-muted-foreground",
  call: "bg-chart-1/15 text-chart-1",
  meeting: "bg-chart-2/15 text-chart-2",
  email: "bg-chart-3/15 text-chart-3",
  system: "bg-secondary text-secondary-foreground",
};

export function KindBadge({ kind }: { kind: TimelineKind }) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[11px] font-medium",
        KIND_STYLES[kind] ?? KIND_STYLES.note,
      )}
    >
      {KIND_LABELS[kind] ?? kind}
    </span>
  );
}

export function ErrorState({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : "Erreur inconnue";
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p className="font-medium text-destructive">Impossible de charger</p>
        <p className="mt-0.5 text-muted-foreground">{message}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          L&apos;API est-elle démarrée sur le port 3000 ? Lancez{" "}
          <code className="rounded bg-muted px-1 py-0.5">./dev.sh run</code> à
          la racine du projet.
        </p>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  hint,
}: {
  title: string;
  hint?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed px-6 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {hint ? (
        <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, i) => `row-${i}`).map((key) => (
        <Skeleton key={key} className="h-12 w-full" />
      ))}
    </div>
  );
}
