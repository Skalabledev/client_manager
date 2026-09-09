#!/usr/bin/env bash
#
# smoke.sh — hit every route the adapter registers and assert its status.
#
# Requires a running API (./dev.sh run) and a freshly reset database
# (./dev.sh reset), because it asserts against known ids: it creates rows in
# a fixed order and then reads, updates and deletes them by the id Postgres
# will have assigned. Run it against a database with existing data and the
# id assertions drift.
#
# Trust regenerates the whole adapter on every compile, so this is the
# cheapest way to confirm a change to client_manager.tr did not silently
# drop or reshape a route.
#
#   ./dev.sh reset && ./dev.sh run &   # in one shell
#   ./scripts/smoke.sh                 # in another
A=http://127.0.0.1:3000
PASS=0; FAIL=0
J='content-type: application/json'

hit() { # expected_status method path [body]
  local want="$1" m="$2" p="$3" b="${4:-}" code
  if [ -n "$b" ]; then
    code=$(curl -s -o /tmp/last_body -w '%{http_code}' -X "$m" "$A$p" -H "$J" -d "$b")
  else
    code=$(curl -s -o /tmp/last_body -w '%{http_code}' -X "$m" "$A$p")
  fi
  if [ "$code" = "$want" ]; then
    PASS=$((PASS+1)); printf '  \033[32mok\033[0m   %-6s %-52s %s\n' "$m" "$p" "$code"
  else
    FAIL=$((FAIL+1)); printf '  \033[31mFAIL\033[0m %-6s %-52s got %s want %s\n' "$m" "$p" "$code" "$want"
    head -c 200 /tmp/last_body; echo
  fi
}

CL='{"id":0,"kind":"company","name":"Boulangerie Martin","legal_name":"SARL Martin","siret":"81234567800017","website":"https://martin.fr","sector":"Commerce","address":"Lyon","stage_id":3,"state":"prospect","source":"Salon","notes":"","created_at":1757404800,"updated_at":1757404800,"deleted":0}'
CL2='{"id":0,"kind":"individual","name":"Lea Dubois","legal_name":"","siret":"","website":"","sector":"Conseil","address":"Paris","stage_id":1,"state":"prospect","source":"LinkedIn","notes":"","created_at":1757404800,"updated_at":1757404800,"deleted":0}'
CLPUT='{"kind":"company","name":"Boulangerie Martin","legal_name":"SARL Martin","siret":"81234567800017","website":"https://martin.fr","sector":"Commerce","address":"Lyon","stage_id":4,"state":"active","source":"Salon","notes":"Passe en negociation","created_at":1757404800,"updated_at":1757491200,"deleted":0}'
CLARCH='{"kind":"individual","name":"Lea Dubois","legal_name":"","siret":"","website":"","sector":"Conseil","address":"Paris","stage_id":1,"state":"lost","source":"LinkedIn","notes":"","created_at":1757404800,"updated_at":1757491200,"deleted":1}'

echo "== pipeline stages =="
hit 200 POST   /pipeline-stages          '{"id":0,"name":"En pause","position":7,"is_won":0,"is_lost":0}'
hit 200 GET    '/pipeline-stages?limit=10&offset=0'
hit 200 PUT    /pipeline-stages/7        '{"name":"En pause","position":7,"is_won":0,"is_lost":1}'
hit 200 DELETE /pipeline-stages/7

echo "== clients =="
hit 200 POST   /clients                  "$CL"
hit 200 POST   /clients                  "$CL2"
hit 200 GET    '/clients?limit=20&offset=0&deleted=0'
hit 200 GET    '/clients/by-state?limit=20&offset=0&state=prospect&deleted=0'
hit 200 GET    '/clients/by-stage?limit=20&offset=0&stage_id=3&deleted=0'
hit 200 GET    /clients/1
hit 200 PUT    /clients/1                "$CLPUT"
hit 200 PUT    /clients/2/archive        "$CLARCH"
hit 404 GET    /clients/999

echo "== contacts =="
hit 200 POST   /contacts                 '{"id":0,"client_id":1,"first_name":"Claire","last_name":"Martin","role":"Gerante","email":"claire@martin.fr","phone":"0612345678","is_primary":1,"notes":"","created_at":1757404800}'
hit 200 POST   /contacts                 '{"id":0,"client_id":1,"first_name":"Paul","last_name":"Roux","role":"Comptable","email":"paul@martin.fr","phone":"0698765432","is_primary":0,"notes":"","created_at":1757404800}'
hit 200 GET    /contacts/1
hit 200 GET    '/clients/1/contacts?limit=20&offset=0'
hit 200 PUT    /contacts/2               '{"client_id":1,"first_name":"Paul","last_name":"Roux","role":"DAF","email":"paul@martin.fr","phone":"0698765432","is_primary":0,"notes":"Promu","created_at":1757404800}'
hit 200 DELETE /contacts/2

echo "== tags =="
hit 200 POST   /tags                     '{"id":0,"name":"Restauration"}'
hit 200 POST   /tags                     '{"id":0,"name":"A supprimer"}'
hit 200 GET    '/tags?limit=20&offset=0'
hit 200 DELETE /tags/2
hit 200 POST   /client-tags              '{"id":0,"client_id":1,"tag_id":1}'
hit 200 POST   /client-tags              '{"id":0,"client_id":1,"tag_id":1}'
hit 200 GET    '/clients/1/tags?limit=20&offset=0'
hit 200 DELETE /client-tags/2

echo "== timeline =="
hit 200 POST   /timeline-entries         '{"id":0,"client_id":1,"contact_id":1,"kind":"call","source":"manual","subject":"Appel de suivi","content":"Relance","duration_minutes":18,"occurred_at":1757318400,"created_at":1757404800,"external_ref":""}'
hit 200 POST   /timeline-entries         '{"id":0,"client_id":1,"contact_id":0,"kind":"system","source":"system","subject":"Etape changee","content":"3 -> 4","duration_minutes":0,"occurred_at":1757404800,"created_at":1757404800,"external_ref":""}'
hit 200 GET    '/timeline-entries?limit=20&offset=0'
hit 200 GET    /timeline-entries/1
hit 200 GET    '/clients/1/timeline-entries?limit=20&offset=0'
hit 200 GET    '/clients/1/timeline-entries/by-kind?limit=20&offset=0&kind=call'
hit 200 PUT    /timeline-entries/2       '{"client_id":1,"contact_id":0,"kind":"system","source":"system","subject":"Etape changee","content":"Proposition envoyee -> Negociation","duration_minutes":0,"occurred_at":1757404800,"created_at":1757404800,"external_ref":""}'
hit 200 DELETE /timeline-entries/2

echo "== reminders =="
hit 200 POST   /reminders                '{"id":0,"client_id":1,"contact_id":1,"title":"Relancer","notes":"","due_at":1757318400,"state":"pending","snoozed_until":0,"recurrence":"","created_at":1757404800,"completed_at":0}'
hit 200 POST   /reminders                '{"id":0,"client_id":1,"contact_id":0,"title":"A supprimer","notes":"","due_at":1757318400,"state":"pending","snoozed_until":0,"recurrence":"","created_at":1757404800,"completed_at":0}'
hit 200 GET    '/reminders?limit=20&offset=0'
hit 200 GET    '/reminders/by-state?limit=20&offset=0&state=pending'
hit 200 GET    /reminders/1
hit 200 GET    '/clients/1/reminders?limit=20&offset=0'
hit 200 PUT    /reminders/1              '{"client_id":1,"contact_id":1,"title":"Relancer la proposition","notes":"Avant vendredi","due_at":1757404800,"state":"snoozed","snoozed_until":1757491200,"recurrence":"","created_at":1757404800,"completed_at":0}'
hit 200 PUT    /reminders/1/complete     '{"client_id":1,"contact_id":1,"title":"Relancer la proposition","notes":"Avant vendredi","due_at":1757404800,"state":"done","snoozed_until":0,"recurrence":"","created_at":1757404800,"completed_at":1757491200}'
hit 200 DELETE /reminders/2

echo "== settings =="
hit 200 POST   /settings                 '{"id":0,"key":"default_reminder_days","value":"7"}'
hit 200 GET    '/settings?limit=20&offset=0'
hit 200 PUT    /settings/4               '{"key":"default_reminder_days","value":"14"}'

echo "== dev docs =="
hit 200 GET    /app

echo
printf 'passed %d   failed %d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
