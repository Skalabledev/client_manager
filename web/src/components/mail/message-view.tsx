"use client";

import {
  BookmarkPlus,
  Image as ImageIcon,
  MailOpen,
  Paperclip,
  PenLine,
  Reply,
  ReplyAll,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ErrorState, Eyebrow, LoadingRows } from "@/components/common";
import {
  ComposeDialog,
  type ComposeDraft,
} from "@/components/mail/compose-dialog";
import { FileToClientDialog } from "@/components/mail/file-to-client-dialog";
import { HtmlBody, hasRemoteImages } from "@/components/mail/html-body";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { revalidateMail, useMailMessage } from "@/lib/hooks";
import {
  type DraftRef,
  formatAddress,
  type MailAddress,
  type MailMessage,
} from "@/lib/mail-types";
import { mailbox, quoteForReply, replySubject } from "@/lib/mailbox";

const formatBytes = (n: number) =>
  n < 1024
    ? `${n} o`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} Ko`
      : `${(n / (1024 * 1024)).toFixed(1)} Mo`;

const DT =
  "pt-0.5 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase";

const joinAddresses = (list: MailAddress[]) =>
  list.map(formatAddress).join(", ");

/** Who a reply goes to: Reply-To if set, else the sender. */
const replyTarget = (m: MailMessage) =>
  m.replyTo.length > 0 ? m.replyTo : m.from;

function replyDraft(m: MailMessage, all: boolean, self: string): ComposeDraft {
  const me = self.toLowerCase();
  const notMe = (a: MailAddress) => a.address.toLowerCase() !== me;
  const primary = replyTarget(m);
  const primarySet = new Set(primary.map((a) => a.address.toLowerCase()));

  const others = all
    ? [...m.to, ...m.cc].filter(
        (a) => notMe(a) && !primarySet.has(a.address.toLowerCase()),
      )
    : [];

  return {
    to: joinAddresses(primary),
    cc: joinAddresses(others),
    subject: replySubject(m.subject),
    text: quoteForReply(m, formatDateTime(m.date)),
    inReplyTo: m.messageId,
    references: [...m.references, m.messageId].filter(Boolean).slice(-30),
  };
}

/** Back into the composer, exactly as it was saved. */
function resumeDraft(m: MailMessage): ComposeDraft {
  return {
    to: joinAddresses(m.to),
    cc: joinAddresses(m.cc),
    subject: m.subject,
    text: m.text,
    inReplyTo: m.inReplyTo,
    references: m.references,
    existing: { folder: m.folder, uid: m.uid },
  };
}

export function MessageView({
  folder,
  uid,
  self,
  isDraft = false,
  onMarkedUnread,
  onDraftChange,
}: {
  folder: string;
  uid: number;
  /** contact@skalable.fr — dropped from "reply all" recipients. */
  self: string;
  /** In « Brouillons »: the message is resumed, not replied to. */
  isDraft?: boolean;
  onMarkedUnread?: () => void;
  /** The draft was re-saved (new ref), sent or deleted (null). */
  onDraftChange?: (ref: DraftRef | null) => void;
}) {
  const message = useMailMessage(folder, uid);
  const [remoteImages, setRemoteImages] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [compose, setCompose] = useState<{
    draft: ComposeDraft;
    title: string;
  } | null>(null);

  if (message.error) {
    return (
      <div className="p-6">
        <ErrorState error={message.error} />
      </div>
    );
  }
  if (!message.data) {
    return (
      <div className="p-6">
        <LoadingRows rows={6} />
      </div>
    );
  }

  const m = message.data;
  const files = m.attachments.filter((a) => !a.inline);
  const remote = m.html ? hasRemoteImages(m.html) : false;

  const markUnread = async () => {
    try {
      await mailbox.setSeen(folder, uid, false);
      await revalidateMail();
      onMarkedUnread?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    }
  };

  const deleteDraft = async () => {
    setDeleting(true);
    try {
      await mailbox.deleteDraft({ folder, uid });
      await revalidateMail();
      toast.success("Brouillon supprimé");
      onDraftChange?.(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setDeleting(false);
    }
  };

  const actions = isDraft ? (
    <>
      <Button
        size="sm"
        onClick={() =>
          setCompose({ draft: resumeDraft(m), title: "Brouillon" })
        }
      >
        <PenLine />
        Reprendre
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={deleteDraft}
        disabled={deleting}
        className="text-destructive"
      >
        <Trash2 />
        {deleting ? "Suppression…" : "Supprimer"}
      </Button>
    </>
  ) : (
    <>
      <Button
        size="sm"
        onClick={() =>
          setCompose({
            draft: replyDraft(m, false, self),
            title: "Répondre",
          })
        }
      >
        <Reply />
        Répondre
      </Button>
      {m.to.length + m.cc.length > 1 ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setCompose({
              draft: replyDraft(m, true, self),
              title: "Répondre à tous",
            })
          }
        >
          <ReplyAll />
          Répondre à tous
        </Button>
      ) : null}
      <FileToClientDialog
        message={m}
        trigger={
          <Button size="sm" variant="outline">
            <BookmarkPlus />
            Enregistrer dans l&apos;historique
          </Button>
        }
      />
    </>
  );

  return (
    <article>
      <header className="border-b px-6 py-5">
        <h2 className="font-heading text-[clamp(1.125rem,1.6vw,1.5rem)] leading-tight font-bold tracking-tight">
          {m.subject || "(sans objet)"}
        </h2>

        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className={DT}>De</dt>
          <dd className="min-w-0 break-words">
            {m.from.map((a) => (
              <span key={a.address} className="mr-3">
                {a.name ? (
                  <>
                    <span className="font-medium">{a.name}</span>{" "}
                    <span className="text-muted-foreground">
                      &lt;{a.address}&gt;
                    </span>
                  </>
                ) : (
                  a.address
                )}
              </span>
            ))}
          </dd>
          <dt className={DT}>À</dt>
          <dd className="min-w-0 break-words text-muted-foreground">
            {joinAddresses(m.to) || "—"}
          </dd>
          {m.cc.length > 0 ? (
            <>
              <dt className={DT}>Cc</dt>
              <dd className="min-w-0 break-words text-muted-foreground">
                {joinAddresses(m.cc)}
              </dd>
            </>
          ) : null}
          <dt className={DT}>Date</dt>
          <dd className="tnum font-mono text-[12px] text-muted-foreground">
            {formatDateTime(m.date)}
          </dd>
        </dl>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {actions}
          <div className="flex-1" />
          {remote ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRemoteImages((v) => !v)}
              className="text-muted-foreground"
            >
              <ImageIcon />
              {remoteImages ? "Masquer les images" : "Afficher les images"}
            </Button>
          ) : null}
          {!isDraft ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={markUnread}
              className="text-muted-foreground"
            >
              <MailOpen />
              Marquer non lu
            </Button>
          ) : null}
        </div>
      </header>

      <div>
        {m.html ? (
          <HtmlBody html={m.html} remoteImages={remoteImages} />
        ) : (
          <pre className="whitespace-pre-wrap px-6 py-5 font-sans text-sm leading-relaxed">
            {m.text || (
              <span className="text-muted-foreground">Message vide.</span>
            )}
          </pre>
        )}
      </div>

      {files.length > 0 ? (
        <footer className="border-t px-6 py-4">
          <Eyebrow className="mb-2">
            {files.length} pièce{files.length > 1 ? "s" : ""} jointe
            {files.length > 1 ? "s" : ""}
          </Eyebrow>
          <ul className="flex flex-wrap gap-2">
            {files.map((a) => (
              <li key={a.index}>
                <a
                  href={mailbox.attachmentUrl(folder, uid, a.index)}
                  download={a.filename}
                  className="inline-flex items-center gap-2 bg-[var(--fill-1)] px-3 py-2 text-sm shadow-[inset_0_0_0_1px_var(--input)] transition-colors duration-200 hover:bg-[var(--fill-3)] hover:text-accent-tx"
                >
                  <Paperclip className="size-3.5 shrink-0" />
                  <span className="max-w-64 truncate">{a.filename}</span>
                  <span className="tnum font-mono text-[10.5px] text-subtle">
                    {formatBytes(a.size)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </footer>
      ) : null}

      <ComposeDialog
        open={compose !== null}
        onOpenChange={(open) => {
          if (!open) setCompose(null);
        }}
        draft={compose?.draft}
        title={compose?.title}
        clientId={isDraft ? m.clientId || undefined : undefined}
        contactId={isDraft ? m.contactId : 0}
        onDraftChange={onDraftChange}
      />
    </article>
  );
}
