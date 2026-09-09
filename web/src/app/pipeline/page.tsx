"use client";

import { GripVertical } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { ErrorState, LoadingRows, StateBadge } from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { moveClientToStage } from "@/lib/actions";
import { summariseByStage } from "@/lib/derive";
import { formatDate } from "@/lib/format";
import { useClients, useStages } from "@/lib/hooks";
import { cn } from "@/lib/utils";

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
        title="Pipeline"
        subtitle="Glissez une fiche d'une colonne à l'autre pour changer son étape. Chaque déplacement est enregistré dans l'historique du client."
      />

      <div className="px-8 py-6">
        {clients.error || stages.error ? (
          <ErrorState error={clients.error ?? stages.error} />
        ) : stages.isLoading || clients.isLoading ? (
          <LoadingRows rows={4} />
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-4">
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
                onDragLeave={() => setOver((s) => (s === stage.id ? null : s))}
                onDrop={() => drop(stage.id)}
                className={cn(
                  "flex w-72 shrink-0 flex-col rounded-lg border bg-muted/40 transition-colors",
                  over === stage.id && "border-primary bg-primary/5",
                  busy && "opacity-70",
                )}
              >
                <header className="flex items-center justify-between border-b px-3 py-2.5">
                  <h2 className="text-sm font-medium">
                    {stage.name}
                    {stage.is_won === 1 ? (
                      <span className="ml-1.5 text-xs text-success">gagné</span>
                    ) : null}
                    {stage.is_lost === 1 ? (
                      <span className="ml-1.5 text-xs text-destructive">
                        perdu
                      </span>
                    ) : null}
                  </h2>
                  <span className="tnum text-xs text-muted-foreground">
                    {inStage.length}
                  </span>
                </header>

                <div className="flex flex-1 flex-col gap-2 p-2">
                  {inStage.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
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
                            "group cursor-grab rounded-md border bg-card p-3 shadow-xs active:cursor-grabbing",
                            dragging === client.id && "opacity-40",
                          )}
                        >
                          <div className="flex items-start gap-2">
                            <GripVertical className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/50" />
                            <div className="min-w-0 flex-1">
                              <Link
                                href={`/clients/${client.id}`}
                                className="block truncate text-sm font-medium hover:text-primary"
                              >
                                {client.name}
                              </Link>
                              <div className="mt-1.5 flex items-center justify-between gap-2">
                                <StateBadge state={client.state} />
                                <span className="tnum text-[11px] text-muted-foreground">
                                  {formatDate(client.updated_at)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </article>
                      ))
                  )}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
