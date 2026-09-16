import type { AgentRun } from "@/lib/agent/run";

// The turns currently in flight.
//
// Three HTTP conversations meet on one of these: the SSE stream that started
// it, the `claude` subprocess calling back into /agent/mcp for its tools, and
// the POST from the chat that answers a confirmation. The run is a live object
// with a child process and a promise waiting inside it, so it cannot be looked
// up from a database — it only exists in this process's memory, which is
// exactly as far as it needs to reach. A restart drops them, and the chat's
// turn ends with the connection.
//
// Single user, one Next process. If this ever runs behind more than one, the
// subprocess and the approval would both have to reach the process holding
// the run — a sticky session on the run id, at the least.
const byId = new Map<string, AgentRun>();
const bySecret = new Map<string, AgentRun>();

export function remember(run: AgentRun) {
  byId.set(run.id, run);
  bySecret.set(run.secret, run);
}

export function forget(run: AgentRun) {
  byId.delete(run.id);
  bySecret.delete(run.secret);
}

export const find = (id: string) => byId.get(id);

/** For /agent/mcp: the run whose bearer token this is. */
export const findBySecret = (secret: string) => bySecret.get(secret);
