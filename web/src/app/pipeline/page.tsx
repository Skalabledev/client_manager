"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { ErrorState, LoadingRows, StateBadge } from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { HelpBubble } from "@/components/ui/help-bubble";
import { moveClientToStage } from "@/lib/actions";
import { summariseByStage } from "@/lib/derive";
import { formatDate } from "@/lib/format";
import { useClients, useStages } from "@/lib/hooks";
import { stageHelp } from "@/lib/stage-help";
import { cn } from "@/lib/utils";

/** The « ? » next to a column title. Nothing for a stage without a
 * definition in stage-help.ts. */
function StageHelp({ name }: { name: string }) {
  const help = stageHelp(name);
  if (!help) return null;
  return (
    <HelpBubble label={`étape ${name}`} title={name}>
      <p>{help.what}</p>
      <p className="mt-2">
        <span className="font-medium">On y entre quand :</span> {help.enter}
      </p>
      <p className="mt-2">
        <span className="font-medium">Et ensuite :</span> {help.next}
      </p>
    </HelpBubble>
  );
}

export default function PipelinePage() {
  const clients = useClients();
  const stages = useStages();

  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const columns = summariseByStage(clients.data ?? [], stages.data ?? []);

  const drop = async (stageId: number) => {
    const clientId = dragging;
    setDragging(null);
    setOver(null);
    if (!clientId) return;

    const client = (clients.data ?? []).find((c) => c.id === clientId);
    if (!client || client.stage_id === stageId) return;

    setBusy(true);
    try {
      const to = await moveClientToStage(client, stages.data ?? [], stageId);
      if (to) toast.success(`${client.name} → ${to}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Suivi commercial"
        title="Pipeline"
        subtitle="Glissez une fiche d'une colonne à l'autre pour changer son étape. Chaque déplacement est enregistré dans l'historique du client."
      />

      <div className="px-8 py-6">
        {clients.error || stages.error ? (
          <ErrorState error={clients.error ?? stages.error} />
        ) : stages.isLoading || clients.isLoading ? (
          <LoadingRows rows={4} />
        ) : (
          <div className="overflow-x-auto pb-4">
            {/* The board is a hairline grid: 1px gaps over the border colour
                are the column rules, so no column carries its own border. */}
            <div
              className={cn(
                "hairline-grid min-h-[60vh] w-max min-w-full grid-flow-col auto-cols-[minmax(15rem,1fr)] transition-opacity duration-200",
                busy && "opacity-70",
              )}
            >
              {columns.map(({ stage, clients: inStage }) => (
                // A drop target is inherently pointer-only. The keyboard route
                // to the same operation is the stage <select> on the client
                // detail page, which calls the same moveClientToStage helper.
                // biome-ignore lint/a11y/noStaticElementInteractions: pointer-only by nature, keyboard equivalent exists elsewhere
                <section
                  key={stage.id}
                  id={`stage-${stage.id}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(stage.id);
                  }}
                  onDragLeave={() =>
                    setOver((s) => (s === stage.id ? null : s))
                  }
                  onDrop={() => drop(stage.id)}
                  className={cn(
                    "flex flex-col bg-background transition-[box-shadow,background-color] duration-200",
                    over === stage.id &&
                      "bg-[color-mix(in_oklab,var(--primary)_6%,var(--background))] shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_55%,transparent)]",
                  )}
                >
                  <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
                    <h2 className="flex items-center gap-2 font-mono text-[11px] font-medium tracking-[0.12em] uppercase">
                      {stage.name}
                      {stage.is_won === 1 ? (
                        <span className="text-[10px] text-success">gagné</span>
                      ) : null}
                      {stage.is_lost === 1 ? (
                        <span className="text-[10px] text-destructive">
                          perdu
                        </span>
                      ) : null}
                      <StageHelp name={stage.name} />
                    </h2>
                    <span className="tnum font-mono text-[11px] text-subtle">
                      {inStage.length}
                    </span>
                  </header>

                  <div className="flex flex-1 flex-col gap-2 p-2">
                    {inStage.length === 0 ? (
                      <p className="px-2 py-8 text-center font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
                        Vide
                      </p>
                    ) : (
                      inStage
                        .sort((a, b) => a.name.localeCompare(b.name, "fr"))
                        .map((client) => (
                          <article
                            key={client.id}
                            draggable
                            onDragStart={() => setDragging(client.id)}
                            onDragEnd={() => setDragging(null)}
                            className={cn(
                              // The board card hover from skalable.fr: a
                              // physical nudge with a slight tilt, and the one
                              // drop shadow the system allows.
                              "group cursor-grab bg-card p-3 ring-1 ring-foreground/5 transition-[transform,box-shadow,opacity] duration-200 ease-[var(--ease)] hover:translate-x-0.5 hover:-translate-y-1 hover:-rotate-[0.5deg] hover:shadow-[-4px_8px_22px_-10px_rgb(0_0_0/55%)] active:cursor-grabbing",
                              dragging === client.id && "opacity-40",
                            )}
                          >
                            <Link
                              href={`/clients/${client.id}`}
                              className="block truncate text-sm font-medium transition-colors duration-200 hover:text-accent-tx"
                            >
                              {client.name}
                            </Link>
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <StateBadge state={client.state} />
                              <span className="tnum font-mono text-[10.5px] text-subtle">
                                {formatDate(client.updated_at)}
                              </span>
                            </div>
                          </article>
                        ))
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
