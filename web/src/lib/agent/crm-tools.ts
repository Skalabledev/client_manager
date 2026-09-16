import { z } from "zod";

import * as core from "../actions-core";
import { ApiError } from "../api";
import {
  bucketReminders,
  byOccurredDesc,
  clientsToRelance,
  settingValue,
  summariseByStage,
} from "../derive";
import { fromDateInput, nowEpoch } from "../format";
import { K, MAIL_TOUCH } from "../keys";
import {
  getMessage,
  listFolders,
  listMessages,
  MailInputError,
  MailNotConfigured,
  MailNotFound,
  saveDraft,
} from "../mail";
import { serverApi } from "../server-api";
import { CLIENT_KINDS, CLIENT_STATES, TIMELINE_KINDS } from "../types";
import type { Touched } from "./events";
import { tool } from "./tool";

// The CRM as a set of tools.
//
// Every one of these goes through serverApi — the same client the dashboard
// uses, so the backend's quirks (the throwaway "id": 0, the full-record PUT,
// the mandatory limit/offset, `timeline_entrys`) are absorbed in exactly one
// place and the agent never sees them. Stage and state changes go through
// actions-core so they produce the same paired `system` timeline entry a drag
// on the pipeline board does.
//
// Dates crossing this boundary are "YYYY-MM-DD" strings, never epochs. The
// wire format is epoch seconds, but a model asked for one produces a
// plausible-looking wrong number often enough that it is not worth it; the
// conversion is one call to fromDateInput, which already pins to local midday
// so a timezone shift cannot move the stored date onto the previous day.

type Result = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

const ok = (data: unknown): Result => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 1) }],
});

const fail = (message: string): Result => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

/**
 * Turns the errors this app actually throws into something the model can act
 * on. A 404 from Trust means the id is wrong, not that it should retry; the
 * mail errors already carry a French sentence worth repeating verbatim —
 * especially the MX precheck's, which names a domain that does not exist.
 */
async function guard(run: () => Promise<Result>): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(
        error.status === 404
          ? "Introuvable — vérifie l'identifiant avant de réessayer."
          : error.message,
      );
    }
    if (
      error instanceof MailInputError ||
      error instanceof MailNotFound ||
      error instanceof MailNotConfigured
    ) {
      return fail(error.message);
    }
    return fail(error instanceof Error ? error.message : String(error));
  }
}

const kinds = CLIENT_KINDS.map((k) => k.value) as [string, ...string[]];
const states = CLIENT_STATES.map((s) => s.value) as [string, ...string[]];
const timelineKinds = TIMELINE_KINDS.map((k) => k.value) as [
  string,
  ...string[],
];

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "format attendu : AAAA-MM-JJ");

/**
 * Optional fields.
 *
 * `.optional()` here, defaulted in the handler, rather than `.default()` in
 * the schema: the JSON schema the model reads is generated from this shape,
 * and a field it may leave out has to be advertised as one it may leave out —
 * a "required" field with a default is a contradiction the model resolves by
 * inventing a value. Trust has no null either way, so the fallbacks below
 * ("" for text, 0 for numbers) are what the backend wants anyway.
 */
const text = (description: string) =>
  z.string().optional().describe(description);

const count = (description: string) =>
  z.number().int().optional().describe(description);

const flag = (description: string) =>
  z.boolean().optional().describe(description);

/**
 * Built fresh for each turn so the `touched` collector belongs to one run.
 * The alternative — module-level tools reading an ambient context — buys
 * nothing here and makes two concurrent chats able to invalidate each other.
 */
export function createCrmTools(touched: Touched) {
  // --- reads ---------------------------------------------------------------

  const searchClients = tool(
    "crm_search_clients",
    "Cherche des clients par nom, secteur, ville ou état. Sans critère, renvoie tout le portefeuille. N'inclut pas les clients archivés sauf demande explicite.",
    {
      query: z
        .string()
        .optional()
        .describe(
          "Texte cherché dans le nom, la raison sociale, le secteur et l'adresse",
        ),
      state: z
        .enum(states)
        .optional()
        .describe("prospect, active, dormant ou lost"),
      stage_id: z.number().int().optional(),
      include_archived: flag("Inclure aussi les clients archivés"),
    },
    async (args) =>
      guard(async () => {
        const clients = args.include_archived
          ? [
              ...(await serverApi.clients.list()),
              ...(await serverApi.clients.archived()),
            ]
          : await serverApi.clients.list();

        const q = args.query?.trim().toLowerCase();
        const matched = clients.filter((c) => {
          if (args.state && c.state !== args.state) return false;
          if (args.stage_id && c.stage_id !== args.stage_id) return false;
          if (!q) return true;
          return [c.name, c.legal_name, c.sector, c.address, c.source]
            .join(" ")
            .toLowerCase()
            .includes(q);
        });

        return ok({
          count: matched.length,
          clients: matched.map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
            state: c.state,
            stage_id: c.stage_id,
            sector: c.sector,
            address: c.address,
            archived: c.deleted === 1,
          })),
        });
      }),
    { annotations: { readOnlyHint: true } },
  );

  const getClient = tool(
    "crm_get_client",
    "La fiche complète d'un client : ses informations, ses contacts, ses tags, son historique récent et ses rappels. Préfère cet outil à plusieurs appels séparés.",
    {
      client_id: z.number().int(),
      timeline_limit: count("Nombre d'entrées d'historique à renvoyer (20)"),
    },
    async (args) =>
      guard(async () => {
        // Eight databases, no joins: the fiche is four requests whichever way
        // it is fetched. Doing them here rather than making the model chain
        // four tool calls saves it three round trips and the chance of
        // forgetting one.
        const [client, contacts, joins, entries, reminders, tags] =
          await Promise.all([
            serverApi.clients.get(args.client_id),
            serverApi.contacts.forClient(args.client_id),
            serverApi.tags.forClient(args.client_id),
            serverApi.timeline.forClient(args.client_id),
            serverApi.reminders.forClient(args.client_id),
            serverApi.tags.list(),
          ]);

        const names = new Map(tags.map((t) => [t.id, t.name]));

        return ok({
          client,
          contacts,
          tags: joins.map((j) => names.get(j.tag_id)).filter(Boolean),
          timeline: byOccurredDesc(entries).slice(0, args.timeline_limit ?? 20),
          reminders: reminders.filter((r) => r.state !== "done"),
        });
      }),
    { annotations: { readOnlyHint: true } },
  );

  const listTimeline = tool(
    "crm_list_timeline",
    "L'activité récente, tous clients confondus ou pour un client donné, du plus récent au plus ancien.",
    {
      client_id: count("0 pour l'activité de tous les clients"),
      limit: count("Nombre d'entrées à renvoyer (30)"),
    },
    async (args) =>
      guard(async () => {
        const entries = args.client_id
          ? await serverApi.timeline.forClient(args.client_id)
          : await serverApi.timeline.all();
        return ok(byOccurredDesc(entries).slice(0, args.limit ?? 30));
      }),
    { annotations: { readOnlyHint: true } },
  );

  const listReminders = tool(
    "crm_list_reminders",
    "Les rappels en cours, répartis en retard / aujourd'hui / cette semaine / plus tard. Le backend ne sait pas filtrer sur une date, ce découpage est calculé ici.",
    { client_id: count("0 pour tous les clients") },
    async (args) =>
      guard(async () => {
        const reminders = args.client_id
          ? await serverApi.reminders.forClient(args.client_id)
          : await serverApi.reminders.all();
        return ok(bucketReminders(reminders));
      }),
    { annotations: { readOnlyHint: true } },
  );

  const pipelineSummary = tool(
    "crm_pipeline_summary",
    "Le pipeline commercial : combien de clients à chaque étape, dans l'ordre des étapes.",
    {},
    async () =>
      guard(async () => {
        const [clients, stages] = await Promise.all([
          serverApi.clients.list(),
          serverApi.stages.list(),
        ]);
        return ok(
          summariseByStage(clients, stages).map(({ stage, clients: rows }) => ({
            stage: stage.name,
            stage_id: stage.id,
            count: rows.length,
            clients: rows.map((c) => ({ id: c.id, name: c.name })),
          })),
        );
      }),
    { annotations: { readOnlyHint: true } },
  );

  const toRelance = tool(
    "crm_clients_to_relance",
    "Les clients sans aucune activité depuis le seuil de relance (réglage relance_threshold_days), du plus négligé au moins. Un client jamais touché compte depuis sa création.",
    {
      threshold_days: count(
        "0 pour utiliser le seuil configuré dans les réglages",
      ),
    },
    async (args) =>
      guard(async () => {
        const [clients, entries, settings] = await Promise.all([
          serverApi.clients.list(),
          serverApi.timeline.all(),
          serverApi.settings.list(),
        ]);
        const threshold =
          args.threshold_days ||
          Number(settingValue(settings, "relance_threshold_days", "30")) ||
          30;

        return ok({
          threshold_days: threshold,
          clients: clientsToRelance(clients, entries, threshold).map((r) => ({
            id: r.client.id,
            name: r.client.name,
            state: r.client.state,
            days_since_activity: r.days,
          })),
        });
      }),
    { annotations: { readOnlyHint: true } },
  );

  const listStages = tool(
    "crm_list_stages",
    "Les étapes du pipeline, dans l'ordre, avec leur identifiant.",
    {},
    async () =>
      guard(async () =>
        ok(
          [...(await serverApi.stages.list())].sort(
            (a, b) => a.position - b.position,
          ),
        ),
      ),
    { annotations: { readOnlyHint: true } },
  );

  const listTags = tool(
    "crm_list_tags",
    "Tous les tags existants.",
    {},
    async () => guard(async () => ok(await serverApi.tags.list())),
    { annotations: { readOnlyHint: true } },
  );

  // --- writes --------------------------------------------------------------

  const createClient = tool(
    "crm_create_client",
    "Crée un client ou un prospect. Ne renseigne le SIRET que s'il est certain — un numéro inventé est pire qu'un champ vide.",
    {
      name: z.string().min(1).describe("Nom usuel, celui affiché partout"),
      kind: z.enum(kinds).optional().describe("company par défaut"),
      legal_name: text("Raison sociale"),
      siret: text("14 chiffres, ou vide si inconnu"),
      website: text("URL complète"),
      sector: text("Secteur d'activité"),
      address: text("Adresse postale"),
      state: z.enum(states).optional().describe("prospect par défaut"),
      stage_id: count("0 place le client à la première étape du pipeline"),
      source: text("D'où vient ce client : recommandation, salon, site…"),
      notes: text("Notes libres"),
    },
    async (args) =>
      guard(async () => {
        const stages = await serverApi.stages.list();
        const first = [...stages].sort((a, b) => a.position - b.position)[0];
        const at = nowEpoch();

        const client = await serverApi.clients.create({
          kind: (args.kind ?? "company") as "company" | "individual",
          name: args.name.trim(),
          legal_name: args.legal_name ?? "",
          siret: args.siret ?? "",
          website: args.website ?? "",
          sector: args.sector ?? "",
          address: args.address ?? "",
          stage_id: args.stage_id || first?.id || 0,
          state: (args.state ?? "prospect") as
            | "prospect"
            | "active"
            | "dormant"
            | "lost",
          source: args.source ?? "",
          notes: args.notes ?? "",
          created_at: at,
          updated_at: at,
          deleted: 0,
        });

        touched.client(client.id).key(K.clients);
        return ok(client);
      }),
  );

  const updateClient = tool(
    "crm_update_client",
    "Modifie un client. N'envoie que les champs qui changent : la fiche complète est relue et fusionnée ici.",
    {
      client_id: z.number().int(),
      name: z.string().optional(),
      kind: z.enum(kinds).optional(),
      legal_name: z.string().optional(),
      siret: z.string().optional(),
      website: z.string().optional(),
      sector: z.string().optional(),
      address: z.string().optional(),
      source: z.string().optional(),
      notes: z.string().optional(),
    },
    async (args) =>
      guard(async () => {
        // Trust has no partial update — a PUT must carry every field but the
        // id. Read-merge-write here so the model never has to resend a whole
        // record, which is where it would drop a field it had not been told
        // about. State and stage are deliberately not in this list: they have
        // their own tools, because changing them owes a timeline entry.
        const { client_id, ...patch } = args;
        const { id, ...current } = await serverApi.clients.get(client_id);

        const defined = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => v !== undefined),
        );

        const client = await serverApi.clients.update(id, {
          ...current,
          ...defined,
          updated_at: nowEpoch(),
        });

        touched.client(id).key(K.clients);
        return ok(client);
      }),
  );

  const createContact = tool(
    "crm_create_contact",
    "Ajoute un contact à un client. Un seul e-mail et un seul téléphone par contact.",
    {
      client_id: z.number().int(),
      first_name: text("Prénom"),
      last_name: text("Nom"),
      role: text("Fonction : gérant, comptable, DAF…"),
      email: text("Adresse e-mail"),
      phone: text("Téléphone"),
      is_primary: flag(
        "Contact principal — celui à qui la prospection s'adresse",
      ),
      notes: text("Notes libres"),
    },
    async (args) =>
      guard(async () => {
        const contact = await serverApi.contacts.create({
          client_id: args.client_id,
          first_name: args.first_name ?? "",
          last_name: args.last_name ?? "",
          role: args.role ?? "",
          email: args.email ?? "",
          phone: args.phone ?? "",
          is_primary: args.is_primary ? 1 : 0,
          notes: args.notes ?? "",
          created_at: nowEpoch(),
        });

        touched.client(args.client_id);
        return ok(contact);
      }),
  );

  const addNote = tool(
    "crm_add_note",
    "Écrit une entrée dans l'historique d'un client : une note, un appel, un rendez-vous. C'est ici que vont les informations trouvées par une recherche web.",
    {
      client_id: z.number().int(),
      subject: z.string().min(1).describe("Titre court de l'entrée"),
      content: z.string().min(1).describe("Le corps de l'entrée"),
      kind: z
        .enum(timelineKinds)
        .optional()
        .describe("note (défaut), call, meeting, email — jamais system"),
      contact_id: count("0 si aucun contact"),
      duration_minutes: count("Durée en minutes, 0 si sans objet"),
      occurred_at: DATE.optional().describe(
        "Date de l'événement (AAAA-MM-JJ). Par défaut : aujourd'hui.",
      ),
    },
    async (args) =>
      guard(async () => {
        const now = nowEpoch();
        const entry = await serverApi.timeline.create({
          client_id: args.client_id,
          contact_id: args.contact_id ?? 0,
          kind: (args.kind ?? "note") as
            | "note"
            | "call"
            | "meeting"
            | "email"
            | "system",
          source: "manual",
          subject: args.subject.trim(),
          content: args.content.trim(),
          duration_minutes: args.duration_minutes ?? 0,
          occurred_at: args.occurred_at ? fromDateInput(args.occurred_at) : now,
          created_at: now,
          external_ref: "",
        });

        touched.client(args.client_id).key(K.timeline);
        return ok(entry);
      }),
  );

  const setStage = tool(
    "crm_set_stage",
    "Déplace un client dans le pipeline. Écrit aussi l'entrée « Étape modifiée » dans son historique.",
    { client_id: z.number().int(), stage_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const [client, stages] = await Promise.all([
          serverApi.clients.get(args.client_id),
          serverApi.stages.list(),
        ]);
        if (!stages.some((s) => s.id === args.stage_id)) {
          return fail(
            `Étape ${args.stage_id} inconnue. Appelle crm_list_stages d'abord.`,
          );
        }

        const to = await core.moveClientToStage(
          serverApi,
          client,
          stages,
          args.stage_id,
        );
        if (to === undefined) return ok({ unchanged: true });

        touched.client(client.id).key(K.clients, K.timeline);
        return ok({ client_id: client.id, stage: to });
      }),
  );

  const setState = tool(
    "crm_set_state",
    "Change l'état d'un client (prospect, actif, en sommeil, perdu). Écrit aussi l'entrée « Statut modifié » dans son historique.",
    { client_id: z.number().int(), state: z.enum(states) },
    async (args) =>
      guard(async () => {
        const client = await serverApi.clients.get(args.client_id);
        const label =
          CLIENT_STATES.find((s) => s.value === args.state)?.label ??
          args.state;

        await core.changeClientState(
          serverApi,
          client,
          args.state as "prospect" | "active" | "dormant" | "lost",
          label,
        );

        touched.client(client.id).key(K.clients, K.timeline);
        return ok({ client_id: client.id, state: args.state });
      }),
  );

  const createReminder = tool(
    "crm_create_reminder",
    "Crée un rappel daté, rattaché ou non à un client.",
    {
      title: z.string().min(1),
      due_date: DATE.describe("Échéance, au format AAAA-MM-JJ"),
      client_id: count("0 si le rappel n'est lié à aucun client"),
      contact_id: count("0 si aucun contact"),
      notes: text("Détail du rappel"),
      recurrence: text("Vide, ou weekly / monthly"),
    },
    async (args) =>
      guard(async () => {
        const reminder = await serverApi.reminders.create({
          client_id: args.client_id ?? 0,
          contact_id: args.contact_id ?? 0,
          title: args.title.trim(),
          notes: args.notes ?? "",
          due_at: fromDateInput(args.due_date),
          state: "pending",
          snoozed_until: 0,
          recurrence: args.recurrence ?? "",
          created_at: nowEpoch(),
          completed_at: 0,
        });

        touched.client(args.client_id ?? 0).key(K.reminders);
        return ok(reminder);
      }),
  );

  const completeReminder = tool(
    "crm_complete_reminder",
    "Marque un rappel comme fait.",
    { reminder_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const { id, ...rest } = await serverApi.reminders.get(args.reminder_id);
        const done = await serverApi.reminders.complete(id, rest, nowEpoch());

        touched.client(done.client_id).key(K.reminders);
        return ok(done);
      }),
  );

  const tagClient = tool(
    "crm_tag_client",
    "Pose un tag sur un client. Le tag est créé s'il n'existe pas encore.",
    { client_id: z.number().int(), tag: z.string().min(1) },
    async (args) =>
      guard(async () => {
        const name = args.tag.trim();
        const tags = await serverApi.tags.list();
        const existing = tags.find(
          (t) => t.name.toLowerCase() === name.toLowerCase(),
        );

        const tagId =
          existing?.id ?? (await serverApi.tags.create({ name })).tag.id;

        const joins = await serverApi.tags.forClient(args.client_id);
        if (joins.some((j) => j.tag_id === tagId)) {
          return ok({ already: true, tag: existing?.name ?? name });
        }

        await serverApi.tags.attach({
          client_id: args.client_id,
          tag_id: tagId,
        });

        touched.client(args.client_id).key(K.tags);
        return ok({ tag: existing?.name ?? name, tag_id: tagId });
      }),
  );

  // --- mail ----------------------------------------------------------------

  const listMailFolders = tool(
    "crm_list_folders",
    "Les dossiers de la boîte contact@skalable.fr, avec leur rôle (inbox, sent, drafts, archive, junk, trash, other) et leur nombre de messages. Le `path` est ce que crm_list_mail attend en `folder` — les noms varient d'un serveur à l'autre (« Drafts », « INBOX.Drafts », « Brouillons »…), alors lis-les ici plutôt que de les deviner.",
    {},
    async () =>
      guard(async () => {
        const folders = await listFolders();
        return ok(
          folders.map((f) => ({
            path: f.path,
            name: f.name,
            role: f.role,
            total: f.total,
            unseen: f.unseen,
          })),
        );
      }),
    { annotations: { readOnlyHint: true } },
  );

  const listMail = tool(
    "crm_list_mail",
    "Les messages d'un dossier de la boîte contact@skalable.fr, du plus récent au plus ancien. Chaque message donne l'expéditeur et les destinataires ; dans « Brouillons » ou « Envoyés » c'est `to` qui dit à quel client il s'adresse.",
    {
      folder: text(
        "Chemin du dossier tel que le donne crm_list_folders (INBOX par défaut)",
      ),
      offset: count("Décalage dans la liste"),
    },
    async (args) =>
      guard(async () => {
        const page = await listMessages(
          args.folder || "INBOX",
          args.offset ?? 0,
        );
        return ok({
          folder: page.folder,
          total: page.total,
          messages: page.messages.map((m) => ({
            uid: m.uid,
            subject: m.subject,
            from: m.from.map((a) => a.address),
            to: m.to.map((a) => a.address),
            date: m.date,
            seen: m.seen,
          })),
        });
      }),
    { annotations: { readOnlyHint: true } },
  );

  const readMail = tool(
    "crm_read_mail",
    "Le contenu d'un message. Le marque comme lu, exactement comme l'ouvrir dans la messagerie.",
    { folder: z.string(), uid: z.number().int() },
    async (args) =>
      guard(async () => {
        const m = await getMessage(args.folder, args.uid);
        return ok({
          uid: m.uid,
          messageId: m.messageId,
          subject: m.subject,
          from: m.from,
          to: m.to,
          date: m.date,
          text: m.text,
        });
      }),
  );

  const draftMail = tool(
    "crm_draft_mail",
    "Prépare un brouillon dans « Brouillons ». N'envoie rien : l'envoi est toujours une décision humaine, relue depuis la messagerie. Rattache le brouillon au client pour qu'il atterrisse dans son historique une fois envoyé.",
    {
      to: z
        .string()
        .min(1)
        .describe("Destinataire, ou plusieurs séparés par des virgules"),
      subject: z.string().min(1),
      text: z.string().min(1).describe("Le corps du message, en texte brut"),
      cc: text("Copie"),
      bcc: text("Copie cachée"),
      client_id: count("Le client concerné, pour le lien avec son historique"),
      contact_id: count("0 si aucun contact"),
      in_reply_to: text("Message-ID auquel ce brouillon répond"),
    },
    async (args) =>
      guard(async () => {
        const ref = await saveDraft({
          to: args.to,
          cc: args.cc ?? "",
          bcc: args.bcc ?? "",
          subject: args.subject,
          text: args.text,
          inReplyTo: args.in_reply_to || undefined,
          references: args.in_reply_to ? [args.in_reply_to] : undefined,
          clientId: args.client_id || undefined,
          contactId: args.contact_id || undefined,
        });

        touched.key(MAIL_TOUCH);
        return ok({
          saved: true,
          folder: ref.folder,
          uid: ref.uid,
          note: "Brouillon enregistré. À relire et envoyer depuis « Brouillons ».",
        });
      }),
  );

  // --- destructive ---------------------------------------------------------
  // These four are the ones canUseTool holds for a confirmation. They are
  // ordinary tools otherwise: the gate is in run.ts, by name, so that the
  // policy is stated in one place rather than re-derived per handler.

  const archiveClient = tool(
    "crm_archive_client",
    "Archive un client : il disparaît des listes sans rien perdre de son historique. C'est la suppression telle que ce CRM la conçoit — supprimer vraiment une ligne laisserait ses contacts et son historique orphelins.",
    { client_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const { id, ...rest } = await serverApi.clients.get(args.client_id);
        const client = await serverApi.clients.archive(id, rest);

        touched.client(id).key(K.clients);
        return ok({ archived: true, name: client.name });
      }),
  );

  const deleteContact = tool(
    "crm_delete_contact",
    "Supprime définitivement un contact.",
    { contact_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const contact = await serverApi.contacts.get(args.contact_id);
        await serverApi.contacts.remove(args.contact_id);

        touched.client(contact.client_id);
        return ok({ deleted: true });
      }),
  );

  const deleteTimelineEntry = tool(
    "crm_delete_timeline_entry",
    "Supprime définitivement une entrée d'historique.",
    { entry_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const entries = await serverApi.timeline.all();
        const entry = entries.find((e) => e.id === args.entry_id);
        await serverApi.timeline.remove(args.entry_id);

        touched.client(entry?.client_id ?? 0).key(K.timeline);
        return ok({ deleted: true });
      }),
  );

  const deleteReminder = tool(
    "crm_delete_reminder",
    "Supprime définitivement un rappel. Pour un rappel simplement traité, utilise crm_complete_reminder.",
    { reminder_id: z.number().int() },
    async (args) =>
      guard(async () => {
        const reminder = await serverApi.reminders.get(args.reminder_id);
        await serverApi.reminders.remove(args.reminder_id);

        touched.client(reminder.client_id).key(K.reminders);
        return ok({ deleted: true });
      }),
  );

  return [
    searchClients,
    getClient,
    listTimeline,
    listReminders,
    pipelineSummary,
    toRelance,
    listStages,
    listTags,
    createClient,
    updateClient,
    createContact,
    addNote,
    setStage,
    setState,
    createReminder,
    completeReminder,
    tagClient,
    listMailFolders,
    listMail,
    readMail,
    draftMail,
    archiveClient,
    deleteContact,
    deleteTimelineEntry,
    deleteReminder,
  ];
}

/** Held for a confirmation in the UI before they run. */
export const DESTRUCTIVE = new Set([
  "mcp__crm__crm_archive_client",
  "mcp__crm__crm_delete_contact",
  "mcp__crm__crm_delete_timeline_entry",
  "mcp__crm__crm_delete_reminder",
]);

/**
 * The tools that may run unasked — every CRM tool except the four above.
 *
 * This is spelled out rather than written `mcp__crm__*` for a reason that cost
 * an afternoon: a bare entry in `allowedTools` auto-approves the tool *before*
 * canUseTool is consulted, so the wildcard silently disabled every
 * confirmation. Naming the safe tools and leaving the destructive four out is
 * what makes them fall through to the callback. Adding a tool to crm-tools.ts
 * without adding it here means it is gated; that is the right way round.
 */
export const AUTO_APPROVED = [
  "crm_search_clients",
  "crm_get_client",
  "crm_list_timeline",
  "crm_list_reminders",
  "crm_pipeline_summary",
  "crm_clients_to_relance",
  "crm_list_stages",
  "crm_list_tags",
  "crm_create_client",
  "crm_update_client",
  "crm_create_contact",
  "crm_add_note",
  "crm_set_stage",
  "crm_set_state",
  "crm_create_reminder",
  "crm_complete_reminder",
  "crm_tag_client",
  "crm_list_folders",
  "crm_list_mail",
  "crm_read_mail",
  "crm_draft_mail",
].map((name) => `mcp__crm__${name}`);
