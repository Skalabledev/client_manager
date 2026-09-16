import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

import {
  agentCwd,
  agentEnv,
  claudeExecutable,
  MAX_TURNS,
  selfOrigin,
} from "./config";
import { AUTO_APPROVED, createCrmTools, DESTRUCTIVE } from "./crm-tools";
import { type AgentEvent, Touched } from "./events";
import { describe, label } from "./labels";
import { SYSTEM_PROMPT } from "./prompt";
import { callTool, type ToolDef, type ToolResult } from "./tool";

// ---------------------------------------------------------------------------
// The seam.
//
// A turn is one `claude -p` subprocess. The prompt goes in on the command
// line, the conversation streams back out as NDJSON on stdout, and the CRM
// tools are reached the other way round: the subprocess connects to this
// server's /agent/mcp endpoint, which finds this run by the secret in its
// bearer token and dispatches into the tool set built below. So the tools
// still run in-process — against serverApi and mail.ts — and the only thing
// that crosses a process boundary is JSON.
//
// Confirmations go the same way. `--permission-prompt-tool` names an MCP tool
// that Claude Code calls whenever something needs approval; ours pushes an
// `approval` event onto the stream and waits for /agent/approve to answer.
//
// Everything else — the route, the UI, the tools — speaks AgentEvent and
// knows nothing of any of this. That is the point of the file.
// ---------------------------------------------------------------------------

export type AgentRun = {
  id: string;
  /** What the subprocess presents to /agent/mcp. Never leaves this process. */
  secret: string;
  events: AsyncGenerator<AgentEvent>;
  /** Answer an `approval` event. Unknown ids are ignored. */
  decide(id: string, allow: boolean): void;
  abort(): void;
  /** For the MCP endpoint. */
  tools(): ToolDef[];
  call(name: string, args: unknown): Promise<ToolResult>;
  approve(
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<ToolResult>;
};

/** The one tool that is not a CRM tool: Claude Code's permission prompt. */
export const APPROVE_TOOL = "approve";

/**
 * A one-consumer queue. The subprocess's stdout and the MCP endpoint's
 * approval requests both put events on the same stream, so neither can simply
 * be the generator.
 */
class Queue {
  private readonly items: AgentEvent[] = [];
  private waiting: ((value: IteratorResult<AgentEvent>) => void) | null = null;
  private closed = false;

  push(event: AgentEvent) {
    if (this.closed) return;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: event, done: false });
      return;
    }
    this.items.push(event);
  }

  close() {
    this.closed = true;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: undefined, done: true });
    }
  }

  async *drain(): AsyncGenerator<AgentEvent> {
    while (true) {
      const next = this.items.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.closed) return;
      const result = await new Promise<IteratorResult<AgentEvent>>(
        (resolve) => {
          this.waiting = resolve;
        },
      );
      if (result.done) return;
      yield result.value;
    }
  }
}

export function runAgentTurn(input: {
  prompt: string;
  sessionId?: string;
}): AgentRun {
  const queue = new Queue();
  const touched = new Touched();
  const pending = new Map<string, (allow: boolean) => void>();
  const tools = createCrmTools(touched);
  const byName = new Map(tools.map((t) => [t.name, t]));

  const id = randomUUID();
  const secret = randomBytes(24).toString("base64url");

  // Resolved before anything is spawned so that a missing or expired
  // credential throws to the caller, which answers 503 before opening a
  // stream. Left until later it would surface as an error event on a 200, and
  // "the assistant is not set up" would look like "the assistant failed".
  const env = agentEnv();

  const mcpConfig = JSON.stringify({
    mcpServers: {
      crm: {
        type: "http",
        url: `${selfOrigin()}/agent/mcp`,
        headers: { Authorization: `Bearer ${secret}` },
      },
    },
  });

  const args = [
    "-p",
    input.prompt,
    "--output-format",
    "stream-json",
    "--verbose",

    // Restricted mode: no Bash, no file tools, and the user's own settings
    // files are ignored — a hook or an MCP server in ~/.claude has no business
    // steering this. The two built-ins we do want are named explicitly.
    "--restricted",
    "--tools",
    "WebSearch,WebFetch",

    // Only our server, reached over loopback with this run's secret.
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",

    // Note what is *not* here: the four destructive CRM tools. An entry in
    // the allowlist is approved before the permission prompt is consulted, so
    // listing them — or a `mcp__crm__*` wildcard — would quietly turn every
    // confirmation into a yes. Left out, they reach the prompt tool.
    "--allowedTools",
    ["WebSearch", "WebFetch", ...AUTO_APPROVED].join(","),
    "--permission-mode",
    "default",
    "--permission-prompt-tool",
    `mcp__crm__${APPROVE_TOOL}`,

    "--append-system-prompt",
    SYSTEM_PROMPT,
    "--max-turns",
    String(MAX_TURNS),
  ];
  if (input.sessionId) args.push("--resume", input.sessionId);

  let child: ChildProcess | null = null;
  let sessionId = input.sessionId ?? "";
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    for (const resolve of pending.values()) resolve(false);
    pending.clear();
    queue.close();
  };

  // Spawned on the next tick, so the caller has registered the run before the
  // subprocess can possibly call back into /agent/mcp.
  setImmediate(() => {
    let proc: ChildProcess;
    try {
      proc = spawn(claudeExecutable(), args, {
        cwd: agentCwd(),
        env: env as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      queue.push({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
      finish();
      return;
    }
    child = proc;

    proc.on("error", (error) => {
      queue.push({
        type: "error",
        message:
          (error as NodeJS.ErrnoException).code === "ENOENT"
            ? `Le binaire \`${claudeExecutable()}\` est introuvable. Installez Claude Code ou définissez CLAUDE_CLI_PATH.`
            : error.message,
      });
      finish();
    });

    proc.stderr?.on("data", (data: Buffer) => {
      const text = data.toString().trimEnd();
      if (text) console.error("[agent]", text);
    });

    let sawResult = false;

    // stdout is NDJSON: one message per line, a `result` last.
    createInterface({ input: proc.stdout as NodeJS.ReadableStream }).on(
      "line",
      (line) => {
        if (!line.trim()) return;
        let message: StreamMessage;
        try {
          message = JSON.parse(line) as StreamMessage;
        } catch {
          return;
        }

        if (message.type === "assistant") {
          for (const block of message.message?.content ?? []) {
            if (block.type === "text" && block.text) {
              queue.push({ type: "text", text: block.text });
            } else if (block.type === "tool_use") {
              queue.push({
                type: "tool_start",
                id: block.id,
                tool: block.name,
                label: label(block.name, block.input ?? {}),
              });
            }
          }
        } else if (message.type === "user") {
          const content = message.message?.content;
          if (!Array.isArray(content)) return;
          for (const block of content) {
            if (block.type !== "tool_result") continue;
            const ok = block.is_error !== true;
            queue.push({
              type: "tool_end",
              id: block.tool_use_id,
              ok,
              summary: summarise(block.content, ok),
            });
          }
        } else if (message.type === "result") {
          sawResult = true;
          if (message.session_id) sessionId = message.session_id;
          if (message.subtype !== "success") {
            queue.push({
              type: "error",
              message:
                message.subtype === "error_max_turns"
                  ? "L'assistant a atteint sa limite de tours sans conclure."
                  : (message.errors?.join(" ") ??
                    "L'assistant s'est arrêté sur une erreur."),
            });
          }
        }
      },
    );

    proc.on("close", (code) => {
      if (!sawResult && code !== 0 && code !== null) {
        queue.push({
          type: "error",
          message: `L'assistant s'est arrêté (code ${code}). Voir le journal du serveur.`,
        });
      }
      // The dashboard is SWR-backed and nothing runs server-side when a row
      // changes, so a write the browser never hears about leaves a stale list
      // sitting next to the chat that just changed it.
      if (!touched.empty) queue.push(touched.event());
      queue.push({ type: "done", sessionId });
      finish();
    });
  });

  return {
    id,
    secret,
    events: queue.drain(),

    decide: (approvalId, allow) => pending.get(approvalId)?.(allow),

    abort: () => {
      child?.kill("SIGTERM");
      finish();
    },

    tools: () => tools,

    call: (name, args) => {
      const def = byName.get(name);
      if (!def) {
        return Promise.resolve({
          content: [{ type: "text", text: `Outil inconnu : ${name}` }],
          isError: true,
        });
      }
      return callTool(def, args);
    },

    // Claude Code's permission prompt, answered from the chat. The tool name
    // arrives fully qualified — `mcp__crm__crm_archive_client`.
    approve: async (toolName, toolInput) => {
      const answer = (decision: object): ToolResult => ({
        content: [{ type: "text", text: JSON.stringify(decision) }],
      });

      // Everything legitimate is either allowlisted or one of the four
      // destructive tools. Anything else arriving here was added without a
      // decision being made about it, so it is refused rather than quietly
      // allowed.
      if (!DESTRUCTIVE.has(toolName)) {
        return answer({
          behavior: "deny",
          message: `${toolName} n'est pas autorisé dans ce contexte.`,
        });
      }

      const approvalId = randomUUID();
      queue.push({
        type: "approval",
        id: approvalId,
        tool: toolName,
        label: label(toolName, toolInput),
        detail: describe(toolName, toolInput),
      });

      const allowed = await new Promise<boolean>((resolve) => {
        pending.set(approvalId, resolve);
      });
      pending.delete(approvalId);

      return allowed
        ? answer({ behavior: "allow", updatedInput: toolInput })
        : answer({
            behavior: "deny",
            message:
              "Refusé par l'utilisateur. N'insiste pas et propose autre chose.",
          });
    },
  };
}

// The subset of the stream-json shapes this file reads. A line of any other
// type matches no branch and is ignored, which is what lets the CLI add
// message types freely.
type StreamMessage =
  | {
      type: "assistant";
      message?: {
        content?: (
          | { type: "text"; text: string }
          | {
              type: "tool_use";
              id: string;
              name: string;
              input?: Record<string, unknown>;
            }
        )[];
      };
    }
  | {
      type: "user";
      message?: {
        content?:
          | string
          | {
              type: "tool_result";
              tool_use_id: string;
              is_error?: boolean;
              content?: unknown;
            }[];
      };
    }
  | {
      type: "result";
      subtype: string;
      session_id?: string;
      errors?: string[];
    };

/**
 * A tool result is text blocks. Successes are collapsed hard — the UI shows
 * one dim line and nobody reads the JSON — but a failure is kept long enough
 * to be diagnosable, because the interesting part of a validation error is the
 * field name at the end of it.
 */
function summarise(content: unknown, ok: boolean): string {
  const limit = ok ? 160 : 600;
  const firstLine = (value: string) => {
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
  };
  if (typeof content === "string") return firstLine(content);
  if (Array.isArray(content)) {
    const text = content
      .filter(
        (b): b is { type: "text"; text: string } =>
          typeof b === "object" &&
          b !== null &&
          (b as { type?: string }).type === "text",
      )
      .map((b) => b.text)
      .join(" ");
    return firstLine(text);
  }
  return "";
}
