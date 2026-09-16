// The contract between the agent and everything downstream of it.
//
// It is deliberately narrow: the CLI's stream-json format has some forty
// message types, and the route and the UI should not grow a case for each one
// as that set changes. run.ts maps into this and nothing else crosses the
// wire.

export type AgentEvent =
  /** A chunk of the assistant's prose, already decoded. */
  | { type: "text"; text: string }
  /** A tool call started. `label` is French, for the UI. */
  | { type: "tool_start"; id: string; tool: string; label: string }
  | { type: "tool_end"; id: string; ok: boolean; summary: string }
  /** A destructive call is waiting on the user. Answer via /agent/approve. */
  | {
      type: "approval";
      id: string;
      tool: string;
      label: string;
      detail: string;
    }
  /** What this turn wrote, so the browser can refresh exactly that. */
  | { type: "invalidate"; clients: number[]; keys: string[] }
  /** Terminal. `sessionId` is what the next turn resumes from. */
  | { type: "done"; sessionId: string }
  | { type: "error"; message: string };

/**
 * What a turn touched.
 *
 * Nothing runs server-side when a row changes and the dashboard is SWR-backed,
 * so a write the browser does not know about leaves a stale list sitting next
 * to the chat that just changed it. Each write tool records what it wrote;
 * run.ts turns the total into one `invalidate` event at the end of the turn.
 */
export class Touched {
  private readonly clients = new Set<number>();
  private readonly keys = new Set<string>();

  /** A specific client's fiche and everything rolled up from it. */
  client(id: number) {
    if (id > 0) this.clients.add(id);
    return this;
  }

  /** A global SWR key from hooks.ts — "clients", "timeline", "reminders"… */
  key(...keys: string[]) {
    for (const k of keys) this.keys.add(k);
    return this;
  }

  get empty() {
    return this.clients.size === 0 && this.keys.size === 0;
  }

  event(): Extract<AgentEvent, { type: "invalidate" }> {
    return {
      type: "invalidate",
      clients: [...this.clients],
      keys: [...this.keys],
    };
  }
}
