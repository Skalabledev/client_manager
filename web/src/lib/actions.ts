import { api } from "./api";
import { nowEpoch } from "./format";
import { revalidateClient } from "./hooks";
import type { Client, PipelineStage } from "./types";

/**
 * Moving a client through the funnel is two writes: the client row, then a
 * `system` timeline entry recording the move.
 *
 * Trust generates storage plumbing but no business logic — nothing runs
 * server-side when a row changes — so if the caller does not write that
 * second entry, the audit trail the dashboard reads simply never exists.
 * Both the client detail page and the pipeline board go through here so the
 * two can't drift.
 */
export async function moveClientToStage(
  client: Client,
  stages: PipelineStage[],
  nextStageId: number,
) {
  if (nextStageId === client.stage_id) return;

  const { id, ...withoutId } = client;
  const from = stages.find((s) => s.id === client.stage_id)?.name ?? "—";
  const to = stages.find((s) => s.id === nextStageId)?.name ?? "—";
  const at = nowEpoch();

  await api.clients.update(id, {
    ...withoutId,
    stage_id: nextStageId,
    updated_at: at,
  });

  await api.timeline.create({
    client_id: id,
    contact_id: 0,
    kind: "system",
    source: "system",
    subject: "Étape modifiée",
    content: `${from} → ${to}`,
    duration_minutes: 0,
    occurred_at: at,
    created_at: at,
    external_ref: "",
  });

  await revalidateClient(id);
  return to;
}

/** Same two-write shape for a status change. */
export async function changeClientState(
  client: Client,
  nextState: Client["state"],
  label: string,
) {
  if (nextState === client.state) return;

  const { id, ...withoutId } = client;
  const at = nowEpoch();

  await api.clients.update(id, {
    ...withoutId,
    state: nextState,
    updated_at: at,
  });

  await api.timeline.create({
    client_id: id,
    contact_id: 0,
    kind: "system",
    source: "system",
    subject: "Statut modifié",
    content: label,
    duration_minutes: 0,
    occurred_at: at,
    created_at: at,
    external_ref: "",
  });

  await revalidateClient(id);
}
