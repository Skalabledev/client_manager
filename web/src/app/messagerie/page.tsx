"use client";

import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Paperclip,
  PenLine,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useState } from "react";

import { EmptyState, Eyebrow, LoadingRows, Panel } from "@/components/common";
import { PageHeader } from "@/components/layout/page-header";
import { ComposeDialog } from "@/components/mail/compose-dialog";
import { DraftBulkBar } from "@/components/mail/draft-bulk-bar";
import { MessageView } from "@/components/mail/message-view";
import { ProspectDraftsDialog } from "@/components/mail/prospect-drafts-dialog";
import { Button } from "@/components/ui/button";
import { revalidateMail, useMailFolders, useMailPage } from "@/lib/hooks";
import {
  displayAddress,
  folderLabel,
  type MailFolder,
  type MailSummary,
} from "@/lib/mail-types";
import { MailboxError } from "@/lib/mailbox";
import { cn } from "@/lib/utils";

const TIME = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});
const DAY_MONTH = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
});
const FULL = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
});

/** The way a mail list shows dates: the time today, the day this year,
 * the full date before that. */
function formatMailDate(epoch: number) {
  if (epoch <= 0) return "";
  const d = new Date(epoch * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return TIME.format(d);
  if (d.getFullYear() === now.getFullYear()) return DAY_MONTH.format(d);
  return FULL.format(d);
}

// The list row mirrors the sidebar's nav item: violet rail on the selected
// one, fill ladder on hover. Unread is weight plus a square marker.
const ROW =
  "relative flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:origin-top before:scale-y-0 before:bg-primary before:transition-transform before:duration-[280ms] before:ease-[var(--ease)]";

function MessageRow({
  m,
  outgoing,
  active,
  onSelect,
  checked,
  onCheck,
}: {
  m: MailSummary;
  outgoing: boolean;
  active: boolean;
  onSelect: () => void;
  /** Given, the row gets a checkbox — the drafts folder, for bulk actions. */
  checked?: boolean;
  onCheck?: (checked: boolean) => void;
}) {
  const who = outgoing ? m.to : m.from;
  const label = who[0]
    ? displayAddress(who[0])
    : outgoing
      ? "(sans destinataire)"
      : "(inconnu)";

  return (
    <li className={cn(onCheck && "flex items-stretch")}>
      {onCheck ? (
        <label className="flex shrink-0 cursor-pointer items-center pl-4">
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--primary)]"
            checked={checked ?? false}
            onChange={(e) => onCheck(e.target.checked)}
            aria-label={`Sélectionner « ${m.subject || "(sans objet)"} »`}
          />
        </label>
      ) : null}
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "true" : undefined}
        className={cn(
          ROW,
          onCheck && "min-w-0 flex-1",
          active
            ? "bg-[var(--fill-1)] before:scale-y-100"
            : "hover:bg-[var(--fill-3)]",
        )}
      >
        <div className="flex items-baseline justify-between gap-3">
          <span
            className={cn(
              "truncate text-sm",
              m.seen ? "text-foreground" : "font-semibold",
            )}
          >
            {outgoing ? `À : ${label}` : label}
          </span>
          <span className="tnum shrink-0 font-mono text-[10.5px] text-subtle">
            {formatMailDate(m.date)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {!m.seen ? (
            <span aria-hidden className="size-1.5 shrink-0 bg-primary" />
          ) : null}
          <span
            className={cn(
              "truncate text-[13px]",
              m.seen ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {m.subject || "(sans objet)"}
          </span>
          {m.hasAttachments ? (
            <Paperclip className="size-3 shrink-0 text-subtle" />
          ) : null}
        </div>
      </button>
    </li>
  );
}

function NotConfigured() {
  return (
    <div className="max-w-2xl px-8 py-6">
      <Panel className="p-6">
        <Eyebrow className="mb-3">Messagerie non configurée</Eyebrow>
        <p className="text-sm leading-relaxed">
          La boîte <strong>contact@skalable.fr</strong> n&apos;est pas encore
          reliée au tableau de bord. Ajoutez ses identifiants à
          l&apos;environnement du dashboard — <code>web-env</code> sur le
          serveur, <code>.env.local</code> en local — puis redémarrez-le :
        </p>
        <pre className="mt-4 bg-[var(--fill-2)] px-4 py-3 font-mono text-[12px] leading-relaxed shadow-[inset_0_0_0_1px_var(--input)]">
          {"MAIL_ADDRESS=contact@skalable.fr\nMAIL_PASSWORD=…"}
        </pre>
        <p className="mt-4 text-xs text-muted-foreground">
          Sur le serveur : <code>./deploy/set-mail.sh</code> demande le mot de
          passe et redémarre le dashboard. Le détail est dans DEPLOYMENT.md.
        </p>
      </Panel>
    </div>
  );
}

function MailError({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : "Erreur inconnue";
  return (
    <div className="flex items-start gap-3 border-l-2 border-destructive bg-destructive/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p className="font-mono text-[11px] tracking-[0.08em] text-destructive uppercase">
          Boîte mail inaccessible
        </p>
        <p className="mt-1 text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

export default function MessageriePage() {
  const folders = useMailFolders();
  const [folder, setFolder] = useState("INBOX");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  // Ticked rows in « Brouillons », for the bulk bar. Cleared on any move.
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [composing, setComposing] = useState(false);
  const [prospecting, setProspecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const page = useMailPage(folder, offset);

  const folderList = folders.data?.folders ?? [];
  const current: MailFolder | undefined = folderList.find(
    (f) => f.path === folder,
  );
  const inbox = folderList.find((f) => f.role === "inbox");
  const isDraft = current?.role === "drafts";
  const outgoing = current?.role === "sent" || isDraft;

  const notConfigured =
    folders.error instanceof MailboxError && !folders.error.configured;

  const openFolder = (path: string) => {
    setFolder(path);
    setOffset(0);
    setSelected(null);
    setChecked(new Set());
  };

  const check = (uid: number, on: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(uid);
      else next.delete(uid);
      return next;
    });

  const select = (m: MailSummary) => {
    setSelected(m.uid);
    if (m.seen) return;
    // Opening it marks it read server-side; reflect that now rather than
    // after the next poll, without another IMAP round trip.
    page.mutate(
      (data) =>
        data && {
          ...data,
          messages: data.messages.map((x) =>
            x.uid === m.uid ? { ...x, seen: true } : x,
          ),
        },
      { revalidate: false },
    );
    folders.mutate(
      (data) =>
        data && {
          ...data,
          folders: data.folders.map((f) =>
            f.path === folder ? { ...f, unseen: Math.max(0, f.unseen - 1) } : f,
          ),
        },
      { revalidate: false },
    );
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await revalidateMail();
    } finally {
      setRefreshing(false);
    }
  };

  const total = page.data?.total ?? 0;
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + (page.data?.messages.length ?? 0), total);

  return (
    <div className="flex h-screen flex-col">
      <PageHeader
        eyebrow={folders.data?.address ?? "contact@skalable.fr"}
        title="Messagerie"
        subtitle={
          inbox
            ? inbox.unseen > 0
              ? `${inbox.unseen} non lu${inbox.unseen > 1 ? "s" : ""}`
              : "Aucun message non lu"
            : undefined
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={refresh}
              disabled={refreshing || notConfigured}
              aria-label="Actualiser"
            >
              <RefreshCw className={cn(refreshing && "animate-spin")} />
              Actualiser
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setProspecting(true)}
              disabled={notConfigured}
            >
              <Sparkles />
              Prospection
            </Button>
            <Button
              size="sm"
              onClick={() => setComposing(true)}
              disabled={notConfigured}
            >
              <PenLine />
              Nouveau message
            </Button>
          </>
        }
      />

      {notConfigured ? (
        <NotConfigured />
      ) : folders.error ? (
        <div className="max-w-2xl px-8 py-6">
          <MailError error={folders.error} />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,380px)_1fr]">
          {/* Folder list */}
          <section className="flex min-h-0 flex-col border-r">
            <nav className="flex flex-wrap gap-x-4 gap-y-1 border-b px-4 py-3">
              {folderList.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => openFolder(f.path)}
                  className={cn(
                    "inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.12em] uppercase transition-colors duration-200",
                    f.path === folder
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {folderLabel(f)}
                  {f.unseen > 0 ? (
                    <span className="tnum text-accent-tx">{f.unseen}</span>
                  ) : null}
                </button>
              ))}
              {folders.isLoading ? (
                <span className="font-mono text-[10.5px] tracking-[0.12em] text-subtle uppercase">
                  Chargement…
                </span>
              ) : null}
            </nav>

            {isDraft && page.data && page.data.messages.length > 0 ? (
              <DraftBulkBar
                folder={folder}
                messages={page.data.messages}
                checked={checked}
                onCheckedChange={setChecked}
                onDone={() => setSelected(null)}
              />
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto">
              {page.error ? (
                <div className="p-4">
                  <MailError error={page.error} />
                </div>
              ) : !page.data ? (
                <div className="p-4">
                  <LoadingRows rows={8} />
                </div>
              ) : page.data.messages.length === 0 ? (
                <div className="p-4">
                  <EmptyState title="Dossier vide" />
                </div>
              ) : (
                <ul
                  className={cn(
                    "divide-y",
                    page.isValidating && "opacity-70 transition-opacity",
                  )}
                >
                  {page.data.messages.map((m) => (
                    <MessageRow
                      key={m.uid}
                      m={m}
                      outgoing={outgoing}
                      active={m.uid === selected}
                      onSelect={() => select(m)}
                      checked={isDraft ? checked.has(m.uid) : undefined}
                      onCheck={isDraft ? (on) => check(m.uid, on) : undefined}
                    />
                  ))}
                </ul>
              )}
            </div>

            {total > 0 ? (
              <div className="flex items-center justify-between border-t px-4 py-2">
                <span className="tnum font-mono text-[10.5px] tracking-[0.12em] text-subtle uppercase">
                  {from}–{to} sur {total}
                </span>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Messages plus récents"
                    disabled={offset === 0}
                    onClick={() => {
                      setOffset(Math.max(0, offset - 50));
                      setSelected(null);
                      setChecked(new Set());
                    }}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Messages plus anciens"
                    disabled={to >= total}
                    onClick={() => {
                      setOffset(offset + 50);
                      setSelected(null);
                      setChecked(new Set());
                    }}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Reader */}
          <section className="min-h-0 overflow-y-auto bg-card">
            {selected ? (
              <MessageView
                key={`${folder}:${selected}`}
                folder={folder}
                uid={selected}
                self={folders.data?.address ?? ""}
                isDraft={isDraft}
                onMarkedUnread={() => setSelected(null)}
                // A re-saved draft has a new uid; follow it so the reader
                // does not point at the version that was just removed.
                onDraftChange={(ref) => setSelected(ref?.uid ?? null)}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                <Inbox className="size-6 text-subtle" strokeWidth={1.5} />
                <p className="font-mono text-[11px] tracking-[0.12em] text-muted-foreground uppercase">
                  Sélectionnez un message
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      <ComposeDialog open={composing} onOpenChange={setComposing} />
      <ProspectDraftsDialog open={prospecting} onOpenChange={setProspecting} />
    </div>
  );
}
