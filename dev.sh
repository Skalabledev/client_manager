#!/usr/bin/env bash
#
# dev.sh — bring up the whole client_manager stack for local development.
#
# Four moving parts:
#   1. dev-setup      postgres with the 8 per-infra databases   -> :5436
#   2. trust          compiles client_manager.tr into out/      (source of truth)
#   3. out/main       the generated axum API                    -> :3000
#   4. web            the Next.js dashboard                     -> :3001
#
# The browser never calls :3000 directly. The generated API sends no CORS
# headers, so web/next.config.ts rewrites /api/* to it and every request
# stays same-origin.
#
# Build artifacts go to .cargo-target/ rather than out/target/, because trust
# deletes out/ wholesale on every compile and would otherwise throw away
# every compiled dependency.
#
# Usage:
#   ./dev.sh up       start everything in the background, then report
#   ./dev.sh down     stop the API and the web server (postgres keeps running)
#   ./dev.sh stop     stop everything, postgres included
#   ./dev.sh status   what is up right now
#   ./dev.sh logs     tail the API and web logs
#
#   ./dev.sh gen      regenerate out/ from client_manager.tr
#   ./dev.sh db       start postgres only
#   ./dev.sh api      run the API in the foreground
#   ./dev.sh web      run the frontend in the foreground
#   ./dev.sh reset    wipe the database volume and re-apply schema + seed
#   ./dev.sh smoke    hit every API route and assert its status
#   ./dev.sh check    verify the frontend's derived logic against live data
#   ./dev.sh demo     load sample French client data (adds rows)
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TRUST="${TRUST_BIN:-$HOME/Perso/trust_env/trust/target/debug/trust}"
RUN_DIR="$ROOT/.dev"
LOG_DIR="$RUN_DIR/logs"
DB_PORT=5436
API_PORT=3000
WEB_PORT=3001

mkdir -p "$LOG_DIR"

c_ok()   { printf '\033[32m%s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m%s\033[0m\n' "$*"; }
c_err()  { printf '\033[31m%s\033[0m\n' "$*"; }
step()   { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && exec 3>&- && return 0 || return 1; }

wait_for_port() { # port label timeout
  local port="$1" label="$2" timeout="${3:-90}" waited=0
  while ! port_open "$port"; do
    sleep 1
    waited=$((waited + 1))
    if [ "$waited" -ge "$timeout" ]; then
      c_err "  $label n'a pas démarré sur :$port en ${timeout}s — voir $LOG_DIR"
      return 1
    fi
  done
  c_ok "  $label prêt sur :$port"
}

record_pid() { echo "$2" > "$RUN_DIR/$1.pid"; }

# `setsid cmd &` records the wrong pid whenever setsid forks, which leaves
# stop_one killing nothing and the port still held. Track the real pid
# instead and walk the process tree on the way down, so cargo's and next's
# children go with the parent.
kill_tree() {
  local pid="$1" child
  for child in $(ps -o pid= --ppid "$pid" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null || true
}

wait_for_port_free() { # port timeout
  local port="$1" timeout="${2:-15}" waited=0
  while port_open "$port"; do
    sleep 1
    waited=$((waited + 1))
    [ "$waited" -ge "$timeout" ] && return 1
  done
  return 0
}

stop_one() { # name [port]
  local f="$RUN_DIR/$1.pid"
  if [ -f "$f" ]; then
    local pid
    pid="$(cat "$f")"
    if kill -0 "$pid" 2>/dev/null; then
      kill_tree "$pid"
      echo "  arrêté $1 (pid $pid)"
    fi
    rm -f "$f"
  fi

  # Belt and braces: if something still holds the port (a run started outside
  # this script, or a child that outlived its parent), say so rather than
  # letting the next start silently attach to the old process.
  if [ -n "${2:-}" ] && ! wait_for_port_free "$2" 10; then
    c_warn "  :$2 est toujours occupé par un processus que ce script n'a pas lancé"
    return 1
  fi
  return 0
}

# Two separate races to clear before the API may connect:
#
#   1. Docker publishes the port as soon as the container starts, so a plain
#      port check succeeds while postgres is still initialising and every
#      connection is reset by peer.
#   2. During first-time init, postgres runs a temporary server on the unix
#      socket only — a check via `docker exec` passes there while the TCP
#      path the API actually uses is still refusing.
#
# So probe over the published TCP port, from the host, exactly the way the
# generated server will, and only then confirm the seeded schema is in place.
wait_for_schema() {
  local waited=0
  local url="postgres://postgres:postgres@127.0.0.1:$DB_PORT/pipelinestage"

  while true; do
    if command -v psql >/dev/null 2>&1; then
      PGCONNECT_TIMEOUT=2 psql "$url" -tAc "SELECT 1 FROM pipeline_stages LIMIT 1" \
        >/dev/null 2>&1 && break
    else
      # No host psql: fall back to the in-container check, which still catches
      # a missing schema even though it cannot see the TCP race.
      docker exec client-manager-postgres \
        psql -U postgres -h 127.0.0.1 -d pipelinestage \
        -tAc "SELECT 1 FROM pipeline_stages LIMIT 1" >/dev/null 2>&1 && break
    fi

    sleep 1
    waited=$((waited + 1))
    if [ "$waited" -ge 60 ]; then
      c_err "  postgres n'accepte pas de connexion TCP avec le schéma en 60s"
      c_err "  voir : (cd dev-setup && docker compose logs postgres)"
      return 1
    fi
  done

  c_ok "  base prête (TCP + schéma)"
}

gen() {
  step "Génération de out/ depuis client_manager.tr"
  [ -x "$TRUST" ] || {
    c_err "binaire trust introuvable : $TRUST"
    c_err "compilez-le avec : cargo build --bin trust  (dans le dépôt trust)"
    exit 1
  }
  # trust dumps its full token stream and AST on success and has no quiet
  # flag; keep that off the terminal but on disk for debugging.
  ( cd "$ROOT" && "$TRUST" client_manager.tr --dev > "$LOG_DIR/trust.log" 2>&1 ) || {
    c_err "trust a échoué — voir $LOG_DIR/trust.log"
    tail -5 "$LOG_DIR/trust.log"
    exit 1
  }
  # --dev always scaffolds :5432; dev-setup publishes :5436 to avoid the
  # other postgres containers on this machine.
  sed -i "s|@localhost:5432/|@localhost:$DB_PORT/|g" "$ROOT/out/main/.env"
  c_ok "  out/ généré, .env pointé sur :$DB_PORT"
}

db() {
  step "Postgres sur :$DB_PORT"
  ( cd "$ROOT/dev-setup" && docker compose up -d )
  wait_for_port "$DB_PORT" postgres 60
  wait_for_schema
}

deps() {
  if [ ! -d "$ROOT/web/node_modules" ]; then
    step "Installation des dépendances du frontend"
    ( cd "$ROOT/web" && pnpm install )
  fi
}

api() {
  [ -f "$ROOT/out/main/.env" ] || { c_err "out/ absent — lancez ./dev.sh gen"; exit 1; }
  cd "$ROOT/out/main" && CARGO_TARGET_DIR="$ROOT/.cargo-target" cargo run
}

web() {
  deps
  cd "$ROOT/web" && pnpm dev
}

start_api() {
  step "API (out/main) sur :$API_PORT"
  if port_open "$API_PORT"; then
    c_warn "  :$API_PORT déjà occupé — on suppose que l'API tourne déjà"
    return 0
  fi
  # Build in the foreground so a compile error is visible here rather than
  # buried in a log, then run the binary directly — one process, one pid,
  # which makes stopping it reliable.
  ( cd "$ROOT/out/main" && CARGO_TARGET_DIR="$ROOT/.cargo-target" cargo build ) \
    || { c_err "  la compilation a échoué"; exit 1; }

  ( cd "$ROOT/out/main" && "$ROOT/.cargo-target/debug/main" \
      > "$LOG_DIR/api.log" 2>&1 < /dev/null &
    record_pid api $! )
  wait_for_port "$API_PORT" API 60
}

start_web() {
  step "Frontend (web) sur :$WEB_PORT"
  if port_open "$WEB_PORT"; then
    c_warn "  :$WEB_PORT déjà occupé — on suppose que le frontend tourne déjà"
    return 0
  fi
  ( cd "$ROOT/web" && pnpm dev > "$LOG_DIR/web.log" 2>&1 < /dev/null &
    record_pid web $! )
  wait_for_port "$WEB_PORT" web 90
}

up() {
  [ -d "$ROOT/out/main" ] || gen
  db
  deps
  start_api
  start_web

  step "Prêt"
  c_ok "  Dashboard   http://localhost:$WEB_PORT"
  echo "  API         http://localhost:$API_PORT"
  echo "  Docs API    http://localhost:$API_PORT/app"
  echo "  Logs        ./dev.sh logs"
}

down() {
  step "Arrêt de l'API et du frontend"
  stop_one api "$API_PORT"
  stop_one web "$WEB_PORT"
  c_ok "  postgres continue de tourner (./dev.sh stop pour l'arrêter aussi)"
}

stop() {
  down
  step "Arrêt de postgres"
  ( cd "$ROOT/dev-setup" && docker compose down )
}

status() {
  step "État"
  port_open "$DB_PORT"  && c_ok "  postgres  :$DB_PORT"  || c_warn "  postgres  :$DB_PORT arrêté"
  port_open "$API_PORT" && c_ok "  API       :$API_PORT" || c_warn "  API       :$API_PORT arrêtée"
  port_open "$WEB_PORT" && c_ok "  web       :$WEB_PORT" || c_warn "  web       :$WEB_PORT arrêté"
}

logs() {
  tail -f "$LOG_DIR/api.log" "$LOG_DIR/web.log"
}

reset() {
  # The API's connection pool is bound to the container `down -v` destroys,
  # and sqlx surfaces the stale sockets as "Connection reset by peer" on the
  # next few requests. Cycling the API around the reset avoids handing the
  # user a broken API instead of an empty one.
  local was_running=0
  if [ -f "$RUN_DIR/api.pid" ] && port_open "$API_PORT"; then
    was_running=1
    step "Arrêt de l'API pendant la réinitialisation"
    stop_one api "$API_PORT"
  elif port_open "$API_PORT"; then
    c_warn "L'API tourne mais n'a pas été lancée par ./dev.sh up."
    c_warn "Redémarrez-la après ce reset, sinon ses connexions resteront mortes."
  fi

  step "Réinitialisation de la base (efface toutes les données locales)"
  ( cd "$ROOT/dev-setup" && docker compose down -v && docker compose up -d )
  wait_for_port "$DB_PORT" postgres 60
  wait_for_schema
  c_ok "  schema.sql + seed.sql réappliqués"

  [ "$was_running" -eq 1 ] && start_api
  return 0
}

smoke() {
  step "Test de toutes les routes"
  "$ROOT/scripts/smoke.sh"
}

check() {
  step "Vérification de la logique du frontend"
  ( cd "$ROOT/web" && node scripts/check-logic.mjs )
}

demo() {
  step "Chargement des données de démonstration"
  "$ROOT/scripts/demo-data.sh"
}

case "${1:-up}" in
  up)     up ;;
  down)   down ;;
  stop)   stop ;;
  status) status ;;
  logs)   logs ;;
  gen)    gen ;;
  db)     db ;;
  api)    api ;;
  web)    web ;;
  reset)  reset ;;
  smoke)  smoke ;;
  check)  check ;;
  demo)   demo ;;
  --help|-h) sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) c_err "commande inconnue : $1  (essayez --help)"; exit 2 ;;
esac
