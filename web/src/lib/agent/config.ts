import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Everything about *how* the agent is launched, kept away from *what* it can
// do. Server-only, like mail.ts.
//
// The model is not billed through an API call we make: each turn is a
// `claude -p` subprocess, which resolves its own credentials. That indirection
// is why this file exists — the environment we hand that subprocess is the
// whole configuration surface, and getting it wrong is silent rather than
// loud.

/** Thrown when there is no usable credential. The chat renders the message. */
export class AgentNotConfigured extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentNotConfigured";
  }
}

/**
 * Where the CLI keeps credentials and session transcripts.
 *
 * On the VPS this must be an explicit writable path: the systemd unit runs
 * with ProtectHome=read-only, so the default ~/.claude is not writable and the
 * CLI cannot record the transcript that `resume` later reads back.
 */
export const configDir = () =>
  process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/**
 * The environment the subprocess gets. Deliberately built from nothing rather
 * than spread from process.env, for one reason worth stating plainly:
 * ANTHROPIC_API_KEY takes precedence over the subscription token in print
 * mode. Inheriting the parent environment means a key left in a shell profile
 * or a CI runner silently starts billing an account nobody meant to use.
 *
 * So exactly one credential goes in, chosen here, and nothing else.
 */
export function agentEnv(): Record<string, string> {
  const oauth = process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();

  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env.HOME ?? homedir(),
    CLAUDE_CONFIG_DIR: configDir(),
  };

  if (oauth) {
    env.CLAUDE_CODE_OAUTH_TOKEN = oauth;
    return env;
  }
  if (apiKey) {
    env.ANTHROPIC_API_KEY = apiKey;
    return env;
  }

  // Neither is set. In development that is the normal case — `claude` has been
  // logged in interactively and left its credentials in the config dir, and
  // the subprocess will find them there. In production there is no such login,
  // so say what is missing rather than letting the request hang on a CLI
  // waiting for a browser that will never open.
  if (existsSync(join(configDir(), ".credentials.json"))) return env;

  throw new AgentNotConfigured(
    "Assistant non configuré : ni CLAUDE_CODE_OAUTH_TOKEN ni ANTHROPIC_API_KEY " +
      "ne sont définis, et aucune session `claude` n'est enregistrée. " +
      "Générez un jeton avec `claude setup-token`.",
  );
}

/**
 * The binary to run: the same `claude` the CLI is. Nothing is bundled with the
 * app — the machine has it installed, and this is either an explicit path or
 * whatever PATH resolves. The VPS sets it to /usr/local/bin/claude.
 */
export const claudeExecutable = () => process.env.CLAUDE_CLI_PATH || "claude";

/**
 * Where the subprocess reaches this server's MCP endpoint. It has to be a
 * loopback address on the port *this* Next process listens on, not the public
 * origin — behind nginx that would be a hairpin through TLS for a call that
 * never needs to leave the box.
 */
export const selfOrigin = () =>
  process.env.AGENT_SELF_ORIGIN ||
  `http://127.0.0.1:${process.env.PORT || "3001"}`;

/**
 * The agent never touches the filesystem — no Bash, no Read, no Write — but
 * the CLI still wants somewhere to be. Give it the config dir rather than the
 * release directory, which is read-only and full of things it has no business
 * reading.
 */
export const agentCwd = () => configDir();

/** A turn that runs longer than this is stuck, not thinking. */
export const MAX_TURNS = 24;
