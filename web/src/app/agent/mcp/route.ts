import { type NextRequest, NextResponse } from "next/server";

import { APPROVE_TOOL } from "@/lib/agent/run";
import { toolSchema } from "@/lib/agent/tool";
import { findBySecret } from "../runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The MCP server the `claude` subprocess connects to — served by this process,
// so the tools run here, against serverApi and mail.ts, exactly as they would
// in-process. The subprocess reaches it over loopback with the run's secret
// as a bearer token; that token is how a request finds *its* run, and with it
// the tool set whose `touched` collector belongs to this turn.
//
// It is the streamable-HTTP transport in its simplest legal form: one JSON-RPC
// request per POST, one JSON response, no session, no server-initiated
// stream (a GET is answered 405, which the protocol allows). Hand-written
// rather than pulled from a library because the whole of it fits on one
// screen and there is nothing here that a library would do differently.
//
// Not gated by the session cookie — proxy.ts lets this path through — because
// the caller is a subprocess with no cookie. Two things stand in for it: the
// secret, which is 192 random bits minted per turn and never leaves this
// process except down the subprocess's argument list; and a refusal of any
// request whose forwarding chain names an address that is not loopback, which
// is every request from outside the box.

type Rpc = {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
};

const reply = (id: Rpc["id"], result: unknown) =>
  NextResponse.json({ jsonrpc: "2.0", id, result });

const rpcError = (id: Rpc["id"], code: number, message: string) =>
  NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } });

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Next stamps X-Forwarded-For with the socket's own address, and nginx
 * appends the real client's in front of it — so the header is always there,
 * and what matters is whether every hop in it is this machine.
 */
function fromThisBox(request: NextRequest) {
  const chain = request.headers.get("x-forwarded-for") ?? "";
  return chain
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean)
    .every((hop) => LOOPBACK.has(hop));
}

export async function POST(request: NextRequest) {
  if (!fromThisBox(request)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 403 });
  }

  const auth = request.headers.get("authorization") ?? "";
  const secret = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const run = secret ? findBySecret(secret) : undefined;
  if (!run) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as Rpc | null;
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(null, -32600, "Requête invalide");
  }

  // Notifications carry no id and expect no body.
  if (body.id === undefined) {
    return new Response(null, { status: 202 });
  }

  switch (body.method) {
    case "initialize":
      return reply(body.id, {
        protocolVersion:
          (body.params?.protocolVersion as string | undefined) ?? "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "crm", version: "1.0.0" },
      });

    case "ping":
      return reply(body.id, {});

    case "tools/list":
      return reply(body.id, {
        tools: [
          ...run.tools().map(toolSchema),
          {
            name: APPROVE_TOOL,
            description:
              "Demande de confirmation à l'utilisateur. Appelé par Claude Code, jamais par le modèle.",
            inputSchema: {
              type: "object",
              properties: {
                tool_name: { type: "string" },
                input: { type: "object" },
                tool_use_id: { type: "string" },
              },
              required: ["tool_name", "input"],
            },
          },
        ],
      });

    case "tools/call": {
      const name = body.params?.name;
      const args = body.params?.arguments;
      if (typeof name !== "string") {
        return rpcError(body.id, -32602, "Nom d'outil manquant");
      }

      if (name === APPROVE_TOOL) {
        const p = (args ?? {}) as { tool_name?: unknown; input?: unknown };
        const toolName = typeof p.tool_name === "string" ? p.tool_name : "";
        const input =
          p.input && typeof p.input === "object"
            ? (p.input as Record<string, unknown>)
            : {};
        return reply(body.id, await run.approve(toolName, input));
      }

      return reply(body.id, await run.call(name, args));
    }

    default:
      return rpcError(body.id, -32601, `Méthode inconnue : ${body.method}`);
  }
}

/** The protocol lets a server decline to open a server-to-client stream. */
export function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
