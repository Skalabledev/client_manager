// What each pipeline stage means, for the « ? » on the board's column
// headers. Stages live in the database and can be renamed there, so the
// text is looked up by name, accent- and case-insensitively; a stage
// nobody wrote a definition for simply has no bubble.
//
// The rules are Skalable's own reading of the funnel — what has to be
// true to enter a stage, and what moves a card out of it. Nothing here is
// enforced by the app: moving a card is always allowed.

export type StageHelp = {
  /** What a card in this column is. */
  what: string;
  /** What has to be true for a card to enter it. */
  enter: string;
  /** What moves it on — or where it goes from here. */
  next: string;
};

const HELP: Record<string, StageHelp> = {
  lead: {
    what: "Un contact repéré mais pas encore qualifié : un nom relevé sur LinkedIn, une adresse générique trouvée sur le site, une carte de visite. On ne sait pas encore s'il y a un besoin ni qui décide.",
    enter:
      "La fiche existe et a au moins une adresse pour écrire. C'est l'étape des premiers messages de prospection et de leur relance.",
    next: "Passe en « Qualifié » dès qu'un vrai échange a eu lieu — réponse, appel, rendez-vous — et qu'un besoin ou un interlocuteur décisionnaire est identifié. Sans réponse après deux relances : « Perdu ».",
  },
  qualifie: {
    what: "Le besoin est réel et l'interlocuteur peut décider, ou faire décider : il y a des tâches répétitives à automatiser, un budget plausible et une personne nommée en face.",
    enter:
      "Un échange a confirmé le besoin (quelle tâche, combien de temps perdu, pour combien de personnes) et le contact principal de la fiche est la bonne personne.",
    next: "Passe en « Proposition envoyée » quand un devis ou un programme de formation chiffré est parti. Si le besoin s'évapore à l'échange : « Perdu ».",
  },
  "proposition envoyee": {
    what: "Un devis ou une proposition de formation est entre leurs mains. La balle est dans leur camp : on attend une réponse.",
    enter:
      "La proposition a été envoyée par écrit — idéalement depuis la Messagerie, pour qu'elle apparaisse dans l'historique de la fiche.",
    next: "Relancer après une semaine sans nouvelle. Passe en « Négociation » quand ils reviennent avec des questions, une contre-proposition ou une demande d'ajustement ; en « Gagné » s'ils acceptent directement.",
  },
  negociation: {
    what: "Les termes se discutent : périmètre, dates, nombre de personnes formées, prix. Les deux côtés veulent conclure, il reste à s'accorder.",
    enter:
      "Ils ont réagi à la proposition autrement que par un oui ou un non — chaque échange doit laisser une trace dans l'historique.",
    next: "Passe en « Gagné » à l'accord écrit (signature, bon de commande, mail d'acceptation). « Perdu » s'ils déclinent ou si l'écart de prix ou de calendrier ne se résorbe pas.",
  },
  gagne: {
    what: "La proposition est acceptée : signature, bon de commande ou accord écrit. La prospection est finie, la formation se prépare.",
    enter: "Un accord écrit existe. Un oui à l'oral ne suffit pas.",
    next: "Pensez à passer le statut de la fiche en « Client actif » — l'étape ne le fait pas toute seule — et à créer un rappel pour la date de la formation.",
  },
  perdu: {
    what: "Le prospect a décliné, ou n'a plus donné signe de vie malgré les relances. La fiche reste, avec tout son historique.",
    enter:
      "Un non explicite, ou deux relances sans réponse. Notez la raison dans l'historique : c'est ce qui rend une reprise possible plus tard.",
    next: "Rien n'est définitif : un rappel dans six mois et la fiche peut repartir de « Lead ». Le statut « Perdu » de la fiche est à mettre à jour séparément.",
  },
};

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();

export const stageHelp = (name: string): StageHelp | undefined =>
  HELP[fold(name)];
