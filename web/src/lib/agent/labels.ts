// What a tool call looks like in the chat.
//
// The raw name is `mcp__crm__crm_set_stage` and the raw input is JSON; neither
// belongs on screen in an app that is otherwise entirely in French. `label` is
// the one-liner in the transcript, `describe` the fuller text on the
// confirmation card — where it matters more, because it is the last thing
// shown before something irreversible happens.

const NAMES: Record<string, string> = {
  crm_search_clients: "Recherche dans les clients",
  crm_get_client: "Lecture d'une fiche client",
  crm_list_timeline: "Lecture de l'historique",
  crm_list_reminders: "Lecture des rappels",
  crm_pipeline_summary: "Lecture du pipeline",
  crm_clients_to_relance: "Clients à relancer",
  crm_list_stages: "Lecture des étapes",
  crm_list_tags: "Lecture des tags",
  crm_create_client: "Création d'un client",
  crm_update_client: "Modification d'un client",
  crm_create_contact: "Ajout d'un contact",
  crm_add_note: "Écriture dans l'historique",
  crm_set_stage: "Changement d'étape",
  crm_set_state: "Changement de statut",
  crm_create_reminder: "Création d'un rappel",
  crm_complete_reminder: "Rappel marqué comme fait",
  crm_tag_client: "Pose d'un tag",
  crm_list_folders: "Lecture des dossiers de la messagerie",
  crm_list_mail: "Lecture de la messagerie",
  crm_read_mail: "Lecture d'un message",
  crm_draft_mail: "Rédaction d'un brouillon",
  crm_archive_client: "Archivage d'un client",
  crm_delete_contact: "Suppression d'un contact",
  crm_delete_timeline_entry: "Suppression d'une entrée d'historique",
  crm_delete_reminder: "Suppression d'un rappel",
  WebSearch: "Recherche sur le web",
  WebFetch: "Lecture d'une page web",
};

const bare = (tool: string) => tool.replace(/^mcp__crm__/, "");

const str = (input: Record<string, unknown>, key: string) => {
  const value = input[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
};

export function label(tool: string, input: Record<string, unknown>): string {
  const name = bare(tool);
  const base = NAMES[name] ?? name;

  const detail =
    str(input, "query") ||
    str(input, "name") ||
    str(input, "subject") ||
    str(input, "title") ||
    str(input, "tag") ||
    str(input, "url");

  return detail ? `${base} — ${detail}` : base;
}

/** The confirmation card's body: what exactly is about to happen, and to what. */
export function describe(tool: string, input: Record<string, unknown>): string {
  switch (bare(tool)) {
    case "crm_archive_client":
      return `Le client #${input.client_id} sera retiré des listes. Son historique, ses contacts et ses rappels sont conservés, et l'archivage se défait depuis « Réglages ».`;
    case "crm_delete_contact":
      return `Le contact #${input.contact_id} sera supprimé définitivement. Cette action ne se défait pas.`;
    case "crm_delete_timeline_entry":
      return `L'entrée d'historique #${input.entry_id} sera supprimée définitivement. Cette action ne se défait pas.`;
    case "crm_delete_reminder":
      return `Le rappel #${input.reminder_id} sera supprimé définitivement. Pour un rappel simplement traité, « marquer comme fait » le conserve.`;
    default:
      return JSON.stringify(input, null, 1);
  }
}
