"use client";

import { HelpBubble } from "@/components/ui/help-bubble";
import { STATE_HELP } from "@/lib/state-help";
import { CLIENT_STATES, type ClientState } from "@/lib/types";

const labelOf = (state: ClientState) =>
  CLIENT_STATES.find((s) => s.value === state)?.label ?? state;

/** The « ? » next to one status badge: that status alone. */
export function StateHelp({ state }: { state: ClientState }) {
  const help = STATE_HELP[state];
  return (
    <HelpBubble label={`statut ${labelOf(state)}`} title={labelOf(state)}>
      <p>{help.what}</p>
      <p className="mt-2">
        <span className="font-medium">Ce que ça change :</span> {help.rule}
      </p>
    </HelpBubble>
  );
}

/** The « ? » next to a status select: all four, to choose between. */
export function StatesHelp() {
  return (
    <HelpBubble label="les statuts" title="Statuts">
      <dl className="space-y-2">
        {CLIENT_STATES.map((s) => (
          <div key={s.value}>
            <dt className="font-medium">{s.label}</dt>
            <dd className="text-muted-foreground">
              {STATE_HELP[s.value].what}
            </dd>
          </div>
        ))}
      </dl>
    </HelpBubble>
  );
}
