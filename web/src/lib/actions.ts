import * as core from "./actions-core";
import { api } from "./api";
import { revalidateClient } from "./hooks";
import type { Client, PipelineStage } from "./types";

// The browser's half of the two-write stage/state changes: run the writes
// against the rewrite-backed api, then refresh everything that shows them.
// The writes themselves live in actions-core.ts, which the assistant's tools
// share — so an agent-driven stage change produces the same pair of rows as a
// drag on the pipeline board.

export async function moveClientToStage(
  client: Client,
  stages: PipelineStage[],
  nextStageId: number,
) {
  const to = await core.moveClientToStage(api, client, stages, nextStageId);
  if (to === undefined) return;
  await revalidateClient(client.id);
  return to;
}

export async function changeClientState(
  client: Client,
  nextState: Client["state"],
  label: string,
) {
  if (nextState === client.state) return;
  await core.changeClientState(api, client, nextState, label);
  await revalidateClient(client.id);
}
