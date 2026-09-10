import { AlertTriangle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { type ComponentProps, createElement, type ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import {
  CLIENT_STATES,
  type ClientState,
  type TimelineKind,
} from "@/lib/types";
import { cn } from "@/lib/utils";

/** The mono metadata line: section labels, field captions, numerals' units. */
export function Eyebrow({
  className,
  ...props
}: ComponentProps<"p"> & { className?: string }) {
  return (
    <p
      className={cn(
        "font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase",
        className,
      )}
      {...props}
    />
  );
}

/** A surface that sits a step above the page: card ground plus a hairline
 * ring. No radius, no drop shadow — padding is the caller's. */
export function Panel({
  as = "div",
  className,
  ...props
}: ComponentProps<"div"> & {
  as?: "div" | "ul" | "ol" | "dl" | "section";
  className?: string;
}) {
  return createElement(as, {
    className: cn("bg-card ring-1 ring-foreground/5", className),
    ...props,
  });
}

/** "Voir tout" style navigation inside a card header: mono, with the arrow
 * nudging right on hover. */
export function MoreLink({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group/more inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground uppercase transition-colors duration-200 hover:text-accent-tx",
        className,
      )}
    >
      {children}
      <ArrowRight className="size-3 transition-transform duration-200 ease-[var(--ease)] group-hover/more:translate-x-0.5" />
    </Link>
  );
}

/** One cell of a stats band: a heading-face numeral over a mono caption. */
export function Stat({
  label,
  value,
  hint,
  tone,
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "destructive" | "success" | "accent";
  href?: string;
}) {
  const body = (
    <>
      <Eyebrow>{label}</Eyebrow>
      <p
        className={cn(
          "tnum mt-3 font-heading text-[clamp(1.75rem,2.6vw,2.5rem)] leading-none font-bold tracking-tight",
          tone === "destructive" && "text-destructive",
          tone === "success" && "text-success",
          tone === "accent" && "text-accent-tx",
        )}
      >
        {value}
      </p>
      {hint ? (
        <p className="mt-2 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </>
  );

  const cell = "block bg-background px-6 py-5";
  return href ? (
    <Link
      href={href}
      className={cn(
        cell,
        "transition-colors duration-200 outline-none hover:bg-[var(--fill-3)] focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={cell}>{body}</div>
  );
}

// Colour alone carries the state; the square marker is the only ornament.
const STATE_TONES: Record<ClientState, string> = {
  prospect: "text-brand",
  active: "text-success",
  dormant: "text-muted-foreground",
  lost: "text-destructive",
};

export function StateBadge({ state }: { state: ClientState }) {
  const label = CLIENT_STATES.find((s) => s.value === state)?.label ?? state;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.12em] whitespace-nowrap uppercase",
        STATE_TONES[state] ?? STATE_TONES.dormant,
      )}
    >
      <span aria-hidden className="size-1.5 bg-current" />
      {label}
    </span>
  );
}

const KIND_LABELS: Record<TimelineKind, string> = {
  note: "Note",
  call: "Appel",
  meeting: "Rendez-vous",
  email: "E-mail",
  system: "Système",
};

const KIND_TONES: Record<TimelineKind, string> = {
  note: "text-muted-foreground",
  call: "text-accent-tx",
  meeting: "text-brand",
  email: "text-success",
  system: "text-subtle",
};

export function KindBadge({ kind }: { kind: TimelineKind }) {
  return (
    <span
      className={cn(
        "font-mono text-[10px] font-medium tracking-[0.12em] whitespace-nowrap uppercase",
        KIND_TONES[kind] ?? KIND_TONES.note,
      )}
    >
      {KIND_LABELS[kind] ?? kind}
    </span>
  );
}

export function ErrorState({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : "Erreur inconnue";
  return (
    <div className="flex items-start gap-3 border-l-2 border-destructive bg-destructive/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p className="font-mono text-[11px] tracking-[0.08em] text-destructive uppercase">
          Impossible de charger
        </p>
        <p className="mt-1 text-muted-foreground">{message}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          L&apos;API est-elle démarrée sur le port 3000 ? Lancez{" "}
          <code className="bg-[var(--fill-3)] px-1 py-0.5 font-mono text-[11px]">
            ./dev.sh run
          </code>{" "}
          à la racine du projet.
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
    <div className="border border-dashed border-input px-6 py-10 text-center">
      <p className="font-mono text-[11px] tracking-[0.12em] text-muted-foreground uppercase">
        {title}
      </p>
      {hint ? (
        <p className="mt-2 text-sm text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-px">
      {Array.from({ length: rows }, (_, i) => `row-${i}`).map((key) => (
        <Skeleton key={key} className="h-12 w-full" />
      ))}
    </div>
  );
}
