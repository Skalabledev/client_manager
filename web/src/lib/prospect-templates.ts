import type { Client, Contact } from "./types";

// Cold-outreach templates for the « Prospection » action on the Messagerie
// screen. One per kind of prospect, chosen from the client's sector and
// name; the generic one takes whoever matches nothing more specific.
// Everything is plain text — the composer is plain text — and the draft
// stays editable in « Brouillons » before it goes out.

export type ProspectTemplate = {
  id: "cabinet" | "agence" | "generic";
  label: string;
  subject: (v: Vars) => string;
  body: (v: Vars) => string;
};

type Vars = {
  /** The client's display name, as it should read in a sentence. */
  name: string;
  /** "Bonjour Marie," or just "Bonjour," when the contact has no first name. */
  greeting: string;
  individual: boolean;
};

const SIGNATURE = `Hugo Marrasse
Skalable — Formation IA & Automatisation
contact@skalable.fr | skalable.fr`;

const CABINET: ProspectTemplate = {
  id: "cabinet",
  label: "Cabinet comptable",
  subject: ({ name }) =>
    `${name} — récupérer du temps sur les tâches répétitives`,
  body: ({ name, greeting }) => `${greeting}

Un cabinet comptable de 8 personnes à Montpellier perdait 2h chaque lundi sur les relances clients manuelles.

On a automatisé ça en une demi-journée avec Make et ChatGPT. Zéro code, zéro poste supprimé — 16h récupérées chaque semaine.

Je forme les équipes de cabinets comme ${name} à faire la même chose sur leurs vrais outils, leurs vrais cas clients.

Est-ce un sujet qui vous parle en ce moment ?

${SIGNATURE}`,
};

const AGENCE: ProspectTemplate = {
  id: "agence",
  label: "Agence de communication",
  subject: ({ name }) =>
    `${name} — automatiser le reporting et les briefs clients`,
  body: ({ name, greeting }) => `${greeting}

Une agence de communication avec 12 clients passait 3h30 chaque vendredi à envoyer des rapports manuellement.

On a mis en place un workflow automatisé en une demi-journée. Les rapports partent seuls chaque vendredi à 9h — le vendredi après-midi est maintenant libre pour du vrai travail stratégique.

Je forme les équipes d'agences comme ${name} à automatiser ce type de tâches — briefs, reporting, relances clients — avec Make et l'IA.

Est-ce un sujet qui vous parle ?

${SIGNATURE}`,
};

const GENERIC: ProspectTemplate = {
  id: "generic",
  label: "Entreprise",
  subject: ({ name }) =>
    `${name} — récupérer du temps sur les tâches répétitives`,
  body: ({ name, greeting, individual }) => `${greeting}

Une PME de 15 personnes près de Lyon passait plusieurs heures chaque semaine à ressaisir des devis, relancer des clients et remplir des tableaux de suivi à la main.

On a automatisé ces trois tâches en une journée avec Make et l'IA. Zéro code, zéro poste supprimé — une dizaine d'heures récupérées chaque semaine.

${
  individual
    ? "Je forme les indépendants et les petites équipes à faire la même chose sur leurs vrais outils, leurs vrais cas."
    : `Je forme les équipes d'entreprises comme ${name} à faire la même chose sur leurs vrais outils, leurs vrais cas.`
}

Est-ce un sujet qui vous parle en ce moment ?

${SIGNATURE}`,
};

const fold = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** Which template fits a client, from its sector and name. Keywords are
 * accent-folded, so « Expertise comptable » and « expert-comptable » both
 * land on the cabinet one. */
export function pickTemplate(client: Client): ProspectTemplate {
  const text = fold(`${client.sector} ${client.name} ${client.legal_name}`);

  if (/compta|expert-?compt|fiduci|audit/.test(text)) return CABINET;
  if (
    /communication|marketing|publicit|digital|design|media|studio|web/.test(
      text,
    ) ||
    (/agence/.test(text) && !/immobili/.test(text))
  ) {
    return AGENCE;
  }
  return GENERIC;
}

export function renderTemplate(
  template: ProspectTemplate,
  client: Client,
  firstName: string,
): { subject: string; text: string } {
  const first = firstName.trim();
  const vars: Vars = {
    name: client.name.trim() || client.legal_name.trim(),
    greeting: first ? `Bonjour ${first},` : "Bonjour,",
    individual: client.kind === "individual",
  };
  return { subject: template.subject(vars), text: template.body(vars) };
}

/** Who the mail goes to: the primary contact with an address, else the
 * first contact that has one. */
export function pickRecipient(contacts: Contact[]): Contact | undefined {
  const withEmail = contacts.filter((c) => c.email.trim());
  return withEmail.find((c) => c.is_primary) ?? withEmail[0];
}

// A card often has the people without an address and a « Contact général »
// entry with one. The mail goes to the inbox that exists, but it greets the
// person: "Bonjour Mikael," to contact@agence.fr, never "Bonjour Contact,".
const GENERIC_FIRST = new Set([
  "contact",
  "adresse",
  "accueil",
  "info",
  "infos",
  "standard",
  "service",
  "bonjour",
]);

const isPerson = (c: Contact) =>
  c.first_name.trim() !== "" &&
  !GENERIC_FIRST.has(fold(c.first_name.trim())) &&
  !/generi/.test(fold(c.role));

/** The first name to greet: the primary contact when it is a person, else
 * the first person on the card, else "" for a bare « Bonjour, ». */
export function pickGreetingName(contacts: Contact[]): string {
  const people = contacts.filter(isPerson);
  const who = people.find((c) => c.is_primary) ?? people[0];
  return who ? who.first_name.trim() : "";
}
