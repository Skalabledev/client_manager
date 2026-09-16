import { type NextRequest, NextResponse } from "next/server";

import { AgentNotConfigured } from "@/lib/agent/config";
import type { AgentEvent } from "@/lib/agent/events";
import { runAgentTurn } from "@/lib/agent/run";
import { forget, remember } from "../runs";

// The turn spawns a subprocess, so this cannot run on the Edge runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /agent/* rather than /api/*, for the same reason /mailbox/* is: next.config
// rewrites that prefix wholesale to the Trust API, so nothing of ours can live
// under it. proxy.ts gates this path and answers an expired session with a
// JSON 401 rather than an HTML login page.

/**
 * POST /agent/chat — { prompt, sessionId? }
 *
 * Answers with Server-Sent Events, one JSON AgentEvent per `data:` line. The
 * first event carries the run id, which is what /agent/approve needs to answer
 * a confirmation while this stream is still open.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const sessionId =
    typeof body?.sessionId === "string" ? body.sessionId : undefined;

  if (!prompt) {
    return NextResponse.json({ error: "Message vide" }, { status: 400 });
  }

  let run: ReturnType<typeof runAgentTurn>;
  try {
    run = runAgentTurn({ prompt, sessionId });
  } catch (error) {
    // Missing or expired credentials. Worth its own status: the screen says
    // what to do about it instead of showing a spinner that never resolves.
    if (error instanceof AgentNotConfigured) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    throw error;
  }

  // Registered before the subprocess starts, so its first call into
  // /agent/mcp finds it.
  remember(run);

  const encoder = new TextEncoder();
  const send = (event: AgentEvent | { type: "run"; id: string }) =>
    encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(send({ type: "run", id: run.id }));
      try {
        for await (const event of run.events) {
          controller.enqueue(send(event));
        }
      } catch (error) {
        controller.enqueue(
          send({
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      } finally {
        forget(run);
        controller.close();
      }
    },
    // The browser navigated away or hit stop. Without this the turn keeps
    // running — and keeps writing to the CRM — with nobody reading it.
    cancel() {
      run.abort();
      forget(run);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // nginx buffers proxied responses by default, which holds every event
      // until the turn ends and makes the stream pointless.
      "x-accel-buffering": "no",
    },
  });
}
