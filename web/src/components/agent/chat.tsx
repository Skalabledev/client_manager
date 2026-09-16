"use client";

import { ArrowUp, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Eyebrow } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  AgentUnavailable,
  applyInvalidation,
  decide,
  streamTurn,
} from "@/lib/agent-client";
import { type Entry, Transcript } from "./transcript";

const SUGGESTIONS = [
  "Quels clients faut-il relancer ?",
  "Résume-moi le pipeline",
  "Ajoute un prospect : Boulangerie Martin, Lyon",
  "Qu'est-ce qui s'est passé cette semaine ?",
];

let seq = 0;
const nextId = () => `e${++seq}`;

export function Chat() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  // The CLI's session id, which is what makes the next turn a continuation
  // rather than a fresh conversation. The transcript itself lives on the
  // server under CLAUDE_CONFIG_DIR, so this survives a reload of the app but
  // not of the page — which is why it is state and not a ref.
  const session = useRef<string | undefined>(undefined);
  const runId = useRef<string | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, []);

  // Stable across renders: both only ever call setEntries, which React
  // guarantees is stable, so send() can depend on them without being rebuilt
  // every time an event lands.
  const add = useCallback(
    (entry: Entry) => setEntries((prev) => [...prev, entry]),
    [],
  );

  const patch = useCallback(
    (id: string, change: Partial<Entry>) =>
      setEntries((prev) =>
        prev.map((e) => (e.id === id ? ({ ...e, ...change } as Entry) : e)),
      ),
    [],
  );

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || busy) return;

      setInput("");
      setBusy(true);
      add({ kind: "user", id: nextId(), text: prompt });

      const controller = new AbortController();
      abort.current = controller;

      // One assistant bubble per turn, appended to as text arrives, so a
      // sentence streamed in four chunks does not become four paragraphs.
      let bubble: string | null = null;

      try {
        for await (const event of streamTurn(
          prompt,
          session.current,
          controller.signal,
        )) {
          switch (event.type) {
            case "run":
              runId.current = event.id;
              break;

            case "text": {
              if (bubble === null) {
                bubble = nextId();
                add({ kind: "assistant", id: bubble, text: event.text });
              } else {
                const id = bubble;
                setEntries((prev) =>
                  prev.map((e) =>
                    e.id === id && e.kind === "assistant"
                      ? { ...e, text: e.text + event.text }
                      : e,
                  ),
                );
              }
              break;
            }

            case "tool_start":
              // A tool call closes the current bubble: whatever the model says
              // after acting belongs under the action, not before it.
              bubble = null;
              add({
                kind: "tool",
                id: event.id,
                label: event.label,
                state: "running",
                summary: "",
              });
              break;

            case "tool_end":
              patch(event.id, {
                state: event.ok ? "ok" : "error",
                summary: event.summary,
              });
              break;

            case "approval":
              bubble = null;
              add({
                kind: "approval",
                id: event.id,
                label: event.label,
                detail: event.detail,
              });
              break;

            case "invalidate":
              await applyInvalidation(event);
              break;

            case "done":
              session.current = event.sessionId || session.current;
              break;

            case "error":
              bubble = null;
              add({ kind: "error", id: nextId(), text: event.message });
              break;
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          add({
            kind: "error",
            id: nextId(),
            text:
              error instanceof AgentUnavailable
                ? error.message
                : error instanceof Error
                  ? error.message
                  : "L'assistant n'a pas répondu.",
          });
        }
      } finally {
        abort.current = null;
        runId.current = undefined;
        setBusy(false);
      }
    },
    [busy, add, patch],
  );

  const answer = async (id: string, allow: boolean) => {
    const run = runId.current;
    if (!run) return;
    patch(id, { answer: allow ? "allow" : "deny" });
    try {
      await decide(run, id, allow);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Impossible de répondre.",
      );
    }
  };

  const stop = () => {
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <Intro onPick={send} />
        ) : (
          <Transcript entries={entries} onDecide={answer} busy={busy} />
        )}
        <div ref={bottom} />
      </div>

      <div className="border-t bg-card">
        <form
          className="mx-auto flex w-full max-w-3xl items-end gap-2 px-8 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void send(input);
          }}
        >
          <Textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              // Enter sends, shift+Enter breaks the line — the convention
              // every chat uses, and the composer in Messagerie does not,
              // because there a stray Enter would send a mail.
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send(input);
              }
            }}
            rows={1}
            placeholder="Demandez quelque chose…"
            className="max-h-40 min-h-10 resize-none"
          />
          {busy ? (
            <Button type="button" size="icon" variant="outline" onClick={stop}>
              <Square />
              <span className="sr-only">Arrêter</span>
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!input.trim()}>
              <ArrowUp />
              <span className="sr-only">Envoyer</span>
            </Button>
          )}
        </form>
        <p className="mx-auto w-full max-w-3xl px-8 pb-4 text-xs text-subtle">
          L&apos;assistant écrit dans le CRM. Il prépare les mails en brouillon
          et ne les envoie jamais lui-même.
        </p>
      </div>
    </div>
  );
}

function Intro({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col justify-center gap-6 px-8 py-16">
      <div>
        <Eyebrow>Pour commencer</Eyebrow>
        <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
          Posez une question sur votre portefeuille, ou demandez une action —
          ajouter un prospect, écrire dans un historique, préparer un premier
          contact. L&apos;assistant cherche aussi sur le web pour se renseigner
          sur une entreprise.
        </p>
      </div>
      <ul className="flex flex-col gap-px">
        {SUGGESTIONS.map((text) => (
          <li key={text}>
            <button
              type="button"
              onClick={() => onPick(text)}
              className="w-full bg-card px-4 py-3 text-left text-sm ring-1 ring-foreground/5 transition-colors duration-200 outline-none hover:bg-[var(--fill-3)] focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
