"use client";

import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { ClientDialog } from "@/components/clients/client-dialog";
import { StatesHelp } from "@/components/clients/state-help";
import {
  EmptyState,
  ErrorState,
  LoadingRows,
  Panel,
  StateBadge,
} from "@/components/common";
import { Field, SelectField } from "@/components/form";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { lastActivityByClient } from "@/lib/derive";
import { formatDate } from "@/lib/format";
import { useClients, useStages, useTimeline } from "@/lib/hooks";
import { CLIENT_STATES } from "@/lib/types";

export default function ClientsPage() {
  const clients = useClients();
  const stages = useStages();
  const timeline = useTimeline();

  const [query, setQuery] = useState("");
  const [state, setState] = useState("all");
  const [stageId, setStageId] = useState("all");

  const stageName = useMemo(
    () => new Map((stages.data ?? []).map((s) => [s.id, s.name])),
    [stages.data],
  );

  const lastActivity = useMemo(
    () => lastActivityByClient(timeline.data ?? []),
    [timeline.data],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (clients.data ?? [])
      .filter((c) => (state === "all" ? true : c.state === state))
      .filter((c) =>
        stageId === "all" ? true : String(c.stage_id) === stageId,
      )
      .filter((c) =>
        needle
          ? [c.name, c.legal_name, c.sector, c.source]
              .join(" ")
              .toLowerCase()
              .includes(needle)
          : true,
      )
      .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }, [clients.data, query, state, stageId]);

  return (
    <>
      <PageHeader
        eyebrow="Portefeuille"
        title="Clients"
        subtitle={
          clients.data
            ? `${rows.length} sur ${clients.data.length} client${clients.data.length > 1 ? "s" : ""}`
            : undefined
        }
        actions={
          <ClientDialog
            trigger={
              <Button size="sm">
                <Plus />
                Nouveau client
              </Button>
            }
          />
        }
      />

      <div className="px-8 py-6">
        {clients.error ? (
          <ErrorState error={clients.error} />
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-end gap-3">
              <Field label="Recherche" className="min-w-64 flex-1">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-subtle" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Nom, raison sociale, secteur…"
                    className="pl-10"
                  />
                </div>
              </Field>
              <SelectField
                label="Statut"
                value={state}
                onChange={setState}
                className="w-44"
                help={<StatesHelp />}
                options={[
                  { value: "all", label: "Tous les statuts" },
                  ...CLIENT_STATES.map((s) => ({
                    value: s.value,
                    label: s.label,
                  })),
                ]}
              />
              <SelectField
                label="Étape"
                value={stageId}
                onChange={setStageId}
                className="w-52"
                options={[
                  { value: "all", label: "Toutes les étapes" },
                  ...[...(stages.data ?? [])]
                    .sort((a, b) => a.position - b.position)
                    .map((s) => ({ value: String(s.id), label: s.name })),
                ]}
              />
            </div>

            {clients.isLoading ? (
              <LoadingRows rows={6} />
            ) : rows.length === 0 ? (
              <EmptyState
                title="Aucun client"
                hint={
                  clients.data?.length
                    ? "Aucun client ne correspond à ces filtres."
                    : "Créez votre premier client pour commencer."
                }
              />
            ) : (
              <Panel>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Nom</TableHead>
                      <TableHead>Étape</TableHead>
                      <TableHead>Statut</TableHead>
                      <TableHead>Secteur</TableHead>
                      <TableHead className="text-right">
                        Dernière activité
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((client) => (
                      <TableRow key={client.id}>
                        <TableCell>
                          <Link
                            href={`/clients/${client.id}`}
                            className="font-medium transition-colors duration-200 hover:text-accent-tx"
                          >
                            {client.name}
                          </Link>
                          {client.kind === "individual" ? (
                            <span className="ml-2 font-mono text-[10px] tracking-[0.12em] text-subtle uppercase">
                              particulier
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {stageName.get(client.stage_id) ?? "—"}
                        </TableCell>
                        <TableCell>
                          <StateBadge state={client.state} />
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {client.sector || "—"}
                        </TableCell>
                        <TableCell className="tnum text-right font-mono text-[12px] text-muted-foreground">
                          {formatDate(
                            lastActivity.get(client.id) ?? client.created_at,
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Panel>
            )}
          </>
        )}
      </div>
    </>
  );
}
