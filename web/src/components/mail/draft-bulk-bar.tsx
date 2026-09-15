"use client";

import { Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { revalidateMail } from "@/lib/hooks";
import { fileSentMail } from "@/lib/mail-crm";
import { displayAddress, type MailSummary } from "@/lib/mail-types";
import { mailbox } from "@/lib/mailbox";

type Action = "send" | "delete";

const LABEL: Record<Action, { verb: string; doing: string; done: string }> = {
  send: { verb: "Envoyer", doing: "Envoi", done: "envoyé" },
  delete: { verb: "Supprimer", doing: "Suppression", done: "supprimé" },
};

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/**
 * The bar above the « Brouillons » list once rows can be ticked: select
 * all, then send or delete the selection in one go. Each draft is its
 * own request, run one after the other — a send is SMTP plus two IMAP
 * sessions, and OVH does not like twenty of those at once. Both actions
 * confirm first, listing what is about to go.
 */
export function DraftBulkBar({
  folder,
  messages,
  checked,
  onCheckedChange,
  onDone,
}: {
  folder: string;
  messages: MailSummary[];
  checked: Set<number>;
  onCheckedChange: (next: Set<number>) => void;
  /** Called after a run, whatever its outcome: the list has changed. */
  onDone: () => void;
}) {
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [progress, setProgress] = useState<{
    action: Action;
    done: number;
    total: number;
  } | null>(null);

  const selected = messages.filter((m) => checked.has(m.uid));
  const allChecked = messages.length > 0 && selected.length === messages.length;

  const toggleAll = () =>
    onCheckedChange(
      allChecked ? new Set() : new Set(messages.map((m) => m.uid)),
    );

  const run = async (action: Action) => {
    setConfirm(null);
    const total = selected.length;
    setProgress({ action, done: 0, total });

    let ok = 0;
    const failed: string[] = [];
    for (const m of selected) {
      const ref = { folder, uid: m.uid };
      try {
        if (action === "send") {
          const sent = await mailbox.sendDraft(ref);
          // The mail has gone; a timeline failure must not read as a
          // failed send, so it is reported on its own.
          await fileSentMail(sent).catch((error) =>
            toast.error(
              `« ${m.subject || "(sans objet)"} » envoyé mais pas ajouté à l'historique : ${
                error instanceof Error ? error.message : "erreur"
              }`,
            ),
          );
        } else {
          await mailbox.deleteDraft(ref);
        }
        ok += 1;
      } catch (error) {
        failed.push(
          `${m.subject || "(sans objet)"} — ${
            error instanceof Error ? error.message : "erreur"
          }`,
        );
      }
      setProgress({ action, done: ok + failed.length, total });
    }

    setProgress(null);
    onCheckedChange(new Set());
    await revalidateMail();
    onDone();

    const { done } = LABEL[action];
    if (failed.length === 0) {
      toast.success(`${plural(ok, "brouillon")} ${done}${ok > 1 ? "s" : ""}`);
    } else {
      toast.error(
        `${ok} ${done}${ok > 1 ? "s" : ""}, ${plural(failed.length, "échec")} : ${failed.join(" · ")}`,
        { duration: 12_000 },
      );
    }
  };

  const busy = progress !== null;
  const n = selected.length;

  return (
    <>
      <div className="flex items-center gap-3 border-b px-4 py-2">
        <label className="flex items-center gap-2 font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground uppercase">
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--primary)]"
            checked={allChecked}
            onChange={toggleAll}
            disabled={busy || messages.length === 0}
            aria-label="Tout sélectionner"
          />
          {busy
            ? `${LABEL[progress.action].doing}… ${progress.done}/${progress.total}`
            : n > 0
              ? `${n} sélectionné${n > 1 ? "s" : ""}`
              : "Tout sélectionner"}
        </label>
        <div className="flex-1" />
        <Button
          size="xs"
          variant="ghost"
          className="text-destructive"
          disabled={busy || n === 0}
          onClick={() => setConfirm("delete")}
        >
          <Trash2 />
          Supprimer{n > 0 ? ` (${n})` : ""}
        </Button>
        <Button
          size="xs"
          disabled={busy || n === 0}
          onClick={() => setConfirm("send")}
        >
          <Send />
          Envoyer{n > 0 ? ` (${n})` : ""}
        </Button>
      </div>

      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {confirm === "send"
                ? `Envoyer ${plural(n, "brouillon")} ?`
                : `Supprimer ${plural(n, "brouillon")} ?`}
            </DialogTitle>
            <DialogDescription>
              {confirm === "send"
                ? "Chaque message part tel qu'il est enregistré, est copié dans « Envoyés » et ajouté à l'historique du client lié. Il n'y a pas de retour en arrière."
                : "Les brouillons sont supprimés définitivement de la boîte."}
            </DialogDescription>
          </DialogHeader>

          <ul className="max-h-[40vh] divide-y overflow-y-auto text-sm shadow-[inset_0_0_0_1px_var(--input)]">
            {selected.map((m) => (
              <li key={m.uid} className="flex items-baseline gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">
                  {m.subject || "(sans objet)"}
                </span>
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {m.to[0] ? displayAddress(m.to[0]) : "(sans destinataire)"}
                  {m.to.length > 1 ? ` +${m.to.length - 1}` : ""}
                </span>
              </li>
            ))}
          </ul>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Annuler
            </Button>
            <Button
              variant={confirm === "delete" ? "destructive" : "default"}
              onClick={() => confirm && run(confirm)}
            >
              {confirm === "send" ? <Send /> : <Trash2 />}
              {confirm ? LABEL[confirm].verb : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
