import type { ClientState } from "./types";

// What each client status means, for the « ? » next to the status badge
// and the status selects. Unlike pipeline stages, statuses are fixed in
// the app (types.ts), so this is keyed by value, not by name.
//
// `rule` is the part the app actually does with the status — worth
// stating, because it is not what people guess: only « Perdu » leaves
// the « à relancer » list, and « Gagné » on the board changes nothing
// here.

export type StateHelp = {
  what: string;
  rule: string;
};

export const STATE_HELP: Record<ClientState, StateHelp> = {
  prospect: {
    what: "Pas encore client : la fiche est en prospection ou en négociation. C'est le statut de toute fiche créée à partir d'un contact froid, quelle que soit sa colonne sur le Pipeline.",
    rule: "Compte dans « à relancer » comme les autres. La colonne du Pipeline dit où en est la vente ; le statut, lui, ne bouge pas tant qu'il n'y a pas de signature.",
  },
  active: {
    what: "Un client qui a signé au moins une fois et avec qui la relation est vivante : une formation prévue, en cours, ou faite récemment.",
    rule: "C'est ce que le tableau de bord compte dans « clients actifs ». À passer à la main quand la carte arrive en « Gagné » — le Pipeline ne le fait pas tout seul.",
  },
  dormant: {
    what: "Un ancien client sans projet en cours : la dernière formation remonte, aucun échange récent, mais rien n'est fermé.",
    rule: "Reste dans « à relancer » — c'est le but, ne pas l'oublier. Repasse en « Client actif » à la prochaine commande, ou en « Perdu » si la relance ne donne rien.",
  },
  lost: {
    what: "La relation est terminée : le prospect a décliné, ou le client est parti. La fiche et tout son historique restent consultables.",
    rule: "Sort de « à relancer » et des comptes du tableau de bord. Rien n'est définitif : la fiche peut repasser en « Prospect ». Archiver est une autre action — le bouton « Archiver » de la fiche — qui la retire des listes.",
  },
};
