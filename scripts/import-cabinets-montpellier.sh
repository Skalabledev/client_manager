#!/usr/bin/env bash
#
# import-cabinets-montpellier.sh — add the Montpellier accounting-firm
# prospects (one client + one "Accueil" contact carrying the firm's public
# mailbox each) to whatever database the API is pointed at.
#
# Idempotent: a firm whose name is already present is skipped, so it is safe
# to re-run, locally or on the server.
#
#   ./scripts/import-cabinets-montpellier.sh                      # local dev API
#   API=http://127.0.0.1:3010 ./scripts/import-cabinets-montpellier.sh   # on the VPS
#
set -euo pipefail

A="${API:-http://127.0.0.1:3000}"
J='content-type: application/json'
NOW=$(date +%s)
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

post() {
  local code
  code=$(curl -s -o "$OUT" -w "%{http_code}" -X POST "$A$1" -H "$J" -d "$2")
  if [ "$code" != "200" ]; then
    echo "  échec $1 -> $code $(head -c 200 "$OUT")" >&2
    return 1
  fi
}

# name|email|website|notes — an empty email means no public mailbox, so only
# the client is created and the notes say how to reach them.
DATA=$(cat <<'LIST'
In Extenso Montpellier|montpellier@inextenso.fr|https://www.inextenso.fr|
FIDUCIAL Montpellier||https://www.fiducial.fr|Pas d'adresse e-mail publique : contact via le formulaire du site.
Numbr Montpellier|montpellier@numbr.co|https://www.numbr.co|
Cabinet PHS|contact@cabinetphs.com|https://www.cabinetphs.com|
Advance Expertise|contact@advance-expertise.fr|https://www.advance-expertise.fr|
Creacompta|contact@creacompta.fr|https://www.creacompta.fr|
Meditea Expertise|contact@meditea-expertise.fr|https://www.meditea-expertise.fr|
Sogecma|contact@sogecma.fr|https://www.sogecma.fr|
EDS Expertise Comptable|contact@eds-expertise.fr|https://www.eds-expertise.fr|
Wity Montpellier|montpellier@wity.fr|https://www.wity.fr|
LIST
)

existing=$(curl -sf "$A/clients?limit=500&offset=0&deleted=0" \
  | python3 -c 'import sys,json; print("\n".join(c["name"] for c in json.load(sys.stdin)["clients"]))')

added=0 skipped=0
while IFS='|' read -r name email website notes; do
  [ -n "$name" ] || continue
  if grep -Fxq "$name" <<<"$existing"; then
    echo "  déjà présent : $name"; skipped=$((skipped + 1)); continue
  fi
  post /clients "$(python3 -c 'import sys,json; print(json.dumps({
    "id":0,"kind":"company","name":sys.argv[1],"legal_name":"","siret":"",
    "website":sys.argv[2],"sector":"Expertise comptable","address":"Montpellier",
    "stage_id":1,"state":"prospect","source":"Prospection Montpellier",
    "notes":sys.argv[3],"created_at":int(sys.argv[4]),"updated_at":int(sys.argv[4]),"deleted":0}))' \
    "$name" "$website" "$notes" "$NOW")"
  id=$(python3 -c 'import sys,json; print(json.load(open(sys.argv[1]))["client"]["id"])' "$OUT")
  if [ -n "$email" ]; then
    post /contacts "$(python3 -c 'import sys,json; print(json.dumps({
      "id":0,"client_id":int(sys.argv[1]),"first_name":"Accueil","last_name":"","role":"Adresse générique du cabinet",
      "email":sys.argv[2],"phone":"","is_primary":1,"notes":"","created_at":int(sys.argv[3])}))' \
      "$id" "$email" "$NOW")"
    echo "  ajouté : $name (#$id) — $email"
  else
    echo "  ajouté : $name (#$id) — sans e-mail"
  fi
  added=$((added + 1))
done <<<"$DATA"

echo "Terminé — $added ajouté(s), $skipped déjà présent(s)."
