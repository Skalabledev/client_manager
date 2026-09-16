import { type NextRequest, NextResponse } from "next/server";

import { find } from "../runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /agent/approve — { runId, id, allow }
 *
 * Answers one `approval` event. The turn is blocked inside canUseTool until
 * this arrives, so a run whose id is unknown — already finished, or lost to a
 * restart — is a 404 rather than a silent success.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const runId = typeof body?.runId === "string" ? body.runId : "";
  const id = typeof body?.id === "string" ? body.id : "";

  if (!runId || !id) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  const run = find(runId);
  if (!run) {
    return NextResponse.json(
      { error: "Cette demande a expiré." },
      { status: 404 },
    );
  }

  run.decide(id, body?.allow === true);
  return NextResponse.json({ ok: true });
}
