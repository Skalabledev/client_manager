#!/usr/bin/env bash
#
# demo-data.sh — fill a freshly reset database with plausible French client
# data, so the dashboard has something to show.
#
# Optional and destructive-adjacent: it only adds rows, but it adds them to
# whatever database the API is pointed at. Run ./dev.sh reset first to start
# from the seeded schema, and again afterwards to get rid of it.
#
#   ./dev.sh reset && ./scripts/demo-data.sh
#
set -euo pipefail

A="${API:-http://127.0.0.1:3000}"
J='content-type: application/json'
DAY=86400
NOW=$(date +%s)
ago() { echo $((NOW - $1 * DAY)); }
ahead() { echo $((NOW + $1 * DAY)); }

post() {
  local code
  code=$(curl -s -o /tmp/demo-last.json -w "%{http_code}" -X POST "$A$1" -H "$J" -d "$2")
  if [ "$code" != "200" ]; then
    echo "  échec $1 -> $code $(head -c 200 /tmp/demo-last.json)" >&2
    return 1
  fi
}

client() { # name kind legal siret sector address stage state source notes created_days_ago
  post /clients "$(cat <<JSON
{"id":0,"kind":"$2","name":"$1","legal_name":"$3","siret":"$4","website":"","sector":"$5",
 "address":"$6","stage_id":$7,"state":"$8","source":"$9","notes":"${10}",
 "created_at":$(ago "${11}"),"updated_at":$(ago "${11}"),"deleted":0}
JSON
)"
}

contact() { # client_id first last role email phone primary
  post /contacts "$(cat <<JSON
{"id":0,"client_id":$1,"first_name":"$2","last_name":"$3","role":"$4","email":"$5",
 "phone":"$6","is_primary":$7,"notes":"","created_at":$NOW}
JSON
)"
}

entry() { # client_id contact_id kind subject content minutes days_ago
  post /timeline-entries "$(cat <<JSON
{"id":0,"client_id":$1,"contact_id":$2,"kind":"$3","source":"manual","subject":"$4",
 "content":"$5","duration_minutes":$6,"occurred_at":$(ago "$7"),"created_at":$(ago "$7"),
 "external_ref":""}
JSON
)"
}

reminder() { # client_id title notes due_in_days
  post /reminders "$(cat <<JSON
{"id":0,"client_id":$1,"contact_id":0,"title":"$2","notes":"$3","due_at":$(ahead "$4"),
 "state":"pending","snoozed_until":0,"recurrence":"","created_at":$NOW,"completed_at":0}
JSON
)"
}

echo "Création des clients…"
client "Boulangerie Martin"    company    "SARL Martin"       "81234567800017" "Commerce"      "12 rue des Lilas, Lyon"      4 "active"   "Recommandation" "Deux boutiques, veut un site de commande." 210
client "Cabinet Vidal"         company    "SCP Vidal & Associés" "79912345600023" "Juridique"  "8 place Bellecour, Lyon"     6 "active"   "Salon"          "Refonte intranet livrée en mars."          420
client "Léa Dubois"            individual ""                  ""               "Conseil"       "Paris 11e"                  2 "prospect" "LinkedIn"       "Consultante indépendante."                 40
client "Garage Perrin"         company    "SAS Perrin Auto"   "51234567800011" "Automobile"    "ZA des Chênes, Vénissieux"  3 "prospect" "Bouche à oreille" "Devis envoyé, relance prévue."            75
client "Studio Aurore"         company    "Aurore SASU"       "88811223300019" "Design"        "24 rue Sainte-Catherine, Bordeaux" 1 "prospect" "Site web"   "Premier contact au téléphone."             12
client "Clinique du Parc"      company    "SELARL du Parc"    "44455566600021" "Santé"         "3 av. du Parc, Lyon"        5 "lost"     "Appel entrant"  "Budget reporté à l'an prochain."           300

echo "Ajout des contacts…"
contact 1 "Claire" "Martin"  "Gérante"            "claire@boulangerie-martin.fr" "0612345678" 1
contact 1 "Paul"   "Roux"    "Comptable"          "paul@boulangerie-martin.fr"   "0698765432" 0
contact 2 "Antoine" "Vidal"  "Associé fondateur"  "a.vidal@cabinet-vidal.fr"     "0472001122" 1
contact 3 "Léa"    "Dubois"  "Consultante"        "lea.dubois@gmail.com"         "0655443322" 1
contact 4 "Marc"   "Perrin"  "Directeur"          "marc@garage-perrin.fr"        "0478334455" 1
contact 5 "Sofia"  "Nguyen"  "Directrice artistique" "sofia@studio-aurore.fr"    "0556778899" 1

echo "Ajout de l'historique…"
entry 1 1 "meeting" "Point trimestriel"        "Volume en hausse, veut ajouter le click & collect." 60  6
entry 1 1 "call"    "Appel de suivi"           "Validation du devis complémentaire."                18  20
entry 1 2 "email"   "Envoi de la facture"      "Facture de mars transmise au comptable."             0  45
entry 2 3 "meeting" "Bilan de fin de projet"   "Intranet livré, très satisfait. Piste de maintenance." 90 15
entry 3 4 "call"    "Premier échange"          "Cherche un accompagnement automatisation."           25  38
entry 4 5 "email"   "Devis envoyé"             "Devis refonte du site, 4 200 € HT."                   0  70
entry 4 5 "call"    "Prise de contact"         "Recommandé par la Boulangerie Martin."               15  74
entry 5 6 "call"    "Premier contact"          "Découverte du besoin, à recontacter."                20  10
entry 6 0 "note"    "Projet reporté"           "Budget gelé, revoir en janvier."                      0 120

echo "Ajout des rappels…"
reminder 4 "Relancer le devis Garage Perrin"   "Sans réponse depuis 10 jours."      -3
reminder 1 "Préparer le point click & collect" "Chiffrer l'option de commande."      0
reminder 3 "Envoyer la proposition à Léa"      "Accompagnement automatisation."      2
reminder 2 "Proposer un contrat de maintenance" "Suite au bilan de fin de projet."   9
reminder 6 "Recontacter la Clinique du Parc"   "Budget rouvert en janvier."         25

echo "Terminé — ouvrez http://localhost:3001"
