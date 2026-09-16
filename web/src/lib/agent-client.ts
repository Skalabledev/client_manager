"use client";

import type { AgentEvent } from "./agent/events";
import { revalidate, revalidateClient, revalidateMail } from "./hooks";
import { MAIL_TOUCH } from "./keys";

// The browser's half of the chat: post a turn, read the event stream, and put
// the dashboard back in sync when the turn is over.
//
// Only the event *types* are shared with the server — events.ts is types-only
// on this side, so importing it drags no server code into the bundle.

export type StreamEvent = AgentEvent | { type: "run"; id: string };

export class AgentUnavailable extends Error {}

/**
 * Streams one turn. Yields every event as it arrives, so the caller renders
 * prose and tool calls as they happen rather than at the end.
 */
export async function* streamTurn(
  prompt: string,
  sessionId: string | undefined,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const res = await fetch("/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, sessionId }),
    signal,
  });

  if (!res.ok || !res.body) {
    // 503 is "no usable credential" and 401 "session expired" — both answer
    // with JSON and both deserve their own sentence on screen.
    const body = await res.json().catch(() => null);
    throw new AgentUnavailable(
      body?.error ?? `L'assistant n'a pas répondu (${res.status}).`,
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    // SSE frames are separated by a blank line. A chunk can split one, so
    // anything after the last separator stays in the buffer.
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      try {
        yield JSON.parse(line.slice(6)) as StreamEvent;
      } catch {
        // A frame we cannot parse is not worth killing the turn over.
      }
    }
  }
}

/** Answers a confirmation while its turn is still blocked on it. */
export async function decide(runId: string, id: string, allow: boolean) {
  const res = await fetch("/agent/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId, id, allow }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new AgentUnavailable(body?.error ?? "Impossible de répondre.");
  }
}

/**
 * Refreshes exactly what the turn wrote.
 *
 * Nothing runs server-side when a row changes, so without this the agent
 * creates a client and the list beside the chat keeps showing the old one —
 * which reads as the agent having failed.
 */
export async function applyInvalidation(
  event: Extract<AgentEvent, { type: "invalidate" }>,
) {
  const keys = event.keys.filter((k) => k !== MAIL_TOUCH);

  await Promise.all([
    ...event.clients.map(revalidateClient),
    keys.length ? revalidate(...keys) : Promise.resolve(),
    event.keys.includes(MAIL_TOUCH) ? revalidateMail() : Promise.resolve(),
  ]);
}
