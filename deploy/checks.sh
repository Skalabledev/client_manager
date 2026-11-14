#!/usr/bin/env bash
# Daily checks of the Skalable box; one mail listing whatever is wrong, and
# nothing at all when everything is fine.
#
# Installed by deploy/provision.sh as /usr/local/sbin/skalable-checks and run
# by skalable-checks.service (fired by skalable-checks.timer, once a day) as
# the `skalable-alert` system user. Needs no privilege: the certificates are
# read over the network like any visitor would, the backups' state with
# `systemctl show`. See DEPLOYMENT.md section 11.
#
# What it checks:
#   - TLS: each host in CHECK_TLS_HOSTS answers on 443 with a certificate
#     valid for its name, trusted, and not expiring within CHECK_TLS_DAYS.
#     certbot renews 30 days ahead: 21 days left means renewal has been
#     failing for over a week.
#   - Backups: for each nightly backup installed (client-manager-backup,
#     communication-backup; one not installed is skipped), its timer is
#     active, its last run succeeded, and that run is less than 36 hours old.
#     A failed run also mails on its own, at once (OnFailure=); this catches
#     a backup that silently stopped running, and repeats daily until fixed.
#
# Settings (environment), all optional -- for tests, or a host added later:
#   CHECK_TLS_HOSTS        space-separated  (clients.skalable.fr saas.skalable.fr
#                                            comm.skalable.fr skalable.fr)
#   CHECK_TLS_DAYS         days             (21)
#   CHECK_BACKUP_MAX_AGE   seconds          (129600 = 36 h)
set -euo pipefail
cd /
export LC_ALL=C.UTF-8
# The SMTP password (alerts.env, through the unit) is for the mail at the
# end only: kept unexported until then, so openssl, systemctl and date never
# get it in their environment.
smtp_password="${SMTP_PASSWORD-}"
unset SMTP_PASSWORD

TLS_HOSTS="${CHECK_TLS_HOSTS:-clients.skalable.fr saas.skalable.fr comm.skalable.fr skalable.fr}"
TLS_DAYS="${CHECK_TLS_DAYS:-21}"
MAX_AGE="${CHECK_BACKUP_MAX_AGE:-129600}"
BACKUP_UNITS=(client-manager-backup.service communication-backup.service)
ALERT=/usr/local/sbin/skalable-alert

log() { printf '%s\n' "$*"; }
for v in TLS_DAYS MAX_AGE; do
  [[ "${!v}" =~ ^[0-9]{1,9}$ ]] || { echo "checks: ${v} must be a number" >&2; exit 1; }
done

now="$(date +%s)"
issues=()
issue() { issues+=("$*"); log "PROBLEM: $*"; }
when() { date -d "@$1" '+%Y-%m-%d %H:%M %Z'; }
hours() { echo "$(( ($1) / 3600 )) h"; }

# --- TLS ---------------------------------------------------------------------
check_tls() {
  local host="$1" out end end_ts left reason
  if ! [[ "${host}" =~ ^[a-z0-9.-]{1,253}$ ]]; then
    issue "TLS : « ${host} » n'est pas un nom d'hôte (CHECK_TLS_HOSTS)"
    return
  fi
  # -verify_return_error: an untrusted, mismatched or expired certificate
  # fails the handshake, and is reported as such.
  if ! out="$(timeout 20 openssl s_client -connect "${host}:443" -servername "${host}" \
                -verify_hostname "${host}" -verify_return_error \
                -CAfile /etc/ssl/certs/ca-certificates.crt </dev/null 2>&1)"; then
    # The verification error if there is one, else openssl's first error
    # line (connection refused, name not resolved, handshake failure...).
    reason="$(printf '%s\n' "${out}" | grep -m1 -o 'verify error:num=[0-9]*:[^[:cntrl:]]*' || true)"
    [ -n "${reason}" ] || reason="$(printf '%s\n' "${out}" | grep -m1 ':error:' || true)"
    reason="$(printf '%s' "${reason}" | tr -cd '[:print:]' | cut -c1-160)"
    issue "TLS ${host} : injoignable ou certificat refusé (${reason:-pas de détail})"
    return
  fi
  end="$(printf '%s\n' "${out}" | openssl x509 -noout -enddate 2>/dev/null || true)"
  end="${end#notAfter=}"
  if [ -z "${end}" ] || ! end_ts="$(date -d "${end}" +%s 2>/dev/null)"; then
    issue "TLS ${host} : date d'expiration illisible"
    return
  fi
  left=$(( end_ts - now ))
  if [ "${left}" -lt $(( TLS_DAYS * 86400 )) ]; then
    issue "TLS ${host} : le certificat expire le $(when "${end_ts}") (dans $(( left / 86400 )) jours) -- le renouvellement certbot ne passe plus ?"
  else
    log "ok: TLS ${host} valid until $(when "${end_ts}")"
  fi
}

# --- backups -----------------------------------------------------------------
# show <unit> <prefix>: sets <prefix>_<Property> for each property asked.
# Timestamps come out in unix seconds, empty when never: --timestamp=unix
# gives "@<seconds>" for most, but not for a timer's LastTriggerUSec (systemd
# 255 still prints a date), hence the second form.
show() {
  local unit="$1" prefix="$2" key value
  shift 2
  local args=()
  for key in "$@"; do args+=(-p "${key}"); done
  while IFS='=' read -r key value; do
    case "${key}" in
      *Timestamp|*USec)
        case "${value}" in
          @*) value="${value#@}" ;;
          ''|n/a|0) value="" ;;
          *) value="$(date -d "${value}" +%s 2>/dev/null || true)" ;;
        esac
        [[ "${value}" =~ ^[0-9]+$ ]] || value=""
        ;;
    esac
    printf -v "${prefix}_${key}" '%s' "${value}"
  done < <(systemctl show --timestamp=unix "${args[@]}" -- "${unit}")
}

check_backup() {
  local unit="$1" timer="${1%.service}.timer" last what
  local s_LoadState="" s_ActiveState="" s_Result="" s_ExecMainCode="" s_ExecMainStatus="" s_ExecMainExitTimestamp=""
  local t_LoadState="" t_ActiveState="" t_LastTriggerUSec="" t_ActiveEnterTimestamp=""
  show "${unit}" s LoadState ActiveState Result ExecMainCode ExecMainStatus ExecMainExitTimestamp
  if [ "${s_LoadState}" = not-found ]; then
    log "skip: ${unit} is not installed"
    return
  fi
  show "${timer}" t LoadState ActiveState LastTriggerUSec ActiveEnterTimestamp

  if [ "${t_ActiveState}" != active ]; then
    issue "${unit} : son timer ${timer} n'est pas actif (${t_LoadState}/${t_ActiveState}) -- plus aucune sauvegarde automatique ; sudo systemctl enable --now ${timer}"
  fi
  if [ "${s_ActiveState}" = activating ]; then
    log "ok: ${unit} is running right now"
    return
  fi

  # The service's own state is lost at reboot; the timer's last trigger is
  # kept (Persistent=true; systemd also sets it when the timer is first
  # enabled). A run since boot is judged on its result (one that failed was
  # also mailed at the time, by OnFailure=); otherwise the timer's last
  # trigger stands in for it, so a backup that never ran is reported 36 hours
  # after its timer was enabled.
  if [ -n "${s_ExecMainExitTimestamp}" ]; then
    # All three: after `systemctl reset-failed` a failed run shows
    # Result=success, but its exit code (ExecMainCode 1 = exited normally,
    # ExecMainStatus = its status) is kept.
    if [ "${s_Result}" != success ] || [ "${s_ExecMainCode}" != 1 ] || [ "${s_ExecMainStatus}" != 0 ]; then
      issue "${unit} : dernier passage en échec le $(when "${s_ExecMainExitTimestamp}") (Result=${s_Result}, code ${s_ExecMainStatus}) ; journalctl -u ${unit} -n 50"
      return
    fi
    last="${s_ExecMainExitTimestamp}"
    what="dernière sauvegarde réussie"
  elif [ -n "${t_LastTriggerUSec}" ]; then
    last="${t_LastTriggerUSec}"
    what="aucun passage depuis le démarrage du serveur ; dernier déclenchement (ou activation) du timer"
  else
    # Never ran. Normal for a day and a half after the timer was enabled
    # (provision, or a reboot before the first night).
    if [ -n "${t_ActiveEnterTimestamp}" ] && [ $(( now - t_ActiveEnterTimestamp )) -lt "${MAX_AGE}" ]; then
      log "ok: ${unit} has not run yet (timer active since $(when "${t_ActiveEnterTimestamp}"))"
    else
      issue "${unit} : n'a jamais tourné"
    fi
    return
  fi
  if [ $(( now - last )) -ge "${MAX_AGE}" ]; then
    issue "${unit} : ${what} le $(when "${last}"), il y a $(hours "now - last")"
  else
    log "ok: ${unit}: ${what} le $(when "${last}")"
  fi
}

for h in ${TLS_HOSTS}; do check_tls "${h}"; done
for u in "${BACKUP_UNITS[@]}"; do check_backup "${u}"; done

if [ "${#issues[@]}" -eq 0 ]; then
  log "all checks OK"
  exit 0
fi
{
  printf "Vérifications quotidiennes du serveur %s : %d problème(s).\n\n" "$(uname -n)" "${#issues[@]}"
  printf -- '- %s\n' "${issues[@]}"
  printf "\nCe message est envoyé chaque jour tant qu'un problème demeure ; rien quand tout va bien.\n"
  printf "Détail : journalctl -u skalable-checks -n 50 --no-pager\n"
} | SMTP_PASSWORD="${smtp_password}" "${ALERT}" "vérifications : ${#issues[@]} problème(s)"
