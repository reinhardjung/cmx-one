#!/usr/bin/env bash
# CMX One Next – Betrieb auf dem VPS (Phase 7).
#   init              Secrets erzeugen (DB-Passwort, Instanzschlüssel), .env aus Vorlage anlegen
#   up                Abbilder bauen und starten (Migrationen laufen beim Start der App);
#                     im Release-Betrieb (CMX_REGISTRY + CMX_VERSION) fertige Abbilder laden statt bauen
#   update <version>  (Release-Betrieb) Sicherung, Version laden und starten; bei Fehler zurück. Ältere Version:
#                     Rückfrage, ob nur das Programm oder auch die Daten (Sicherung dieser Version) zurück sollen
#   update-run        (Update-Dienst, systemd cmx-update.service) Auftrag aus CMX One (System → Updates) ausführen:
#                     CMX One (update <version>) oder ein Zusatzdienst (update-services.py, Katalog update-catalog.json);
#                     Zustand update/state, Protokoll update/update.log
#   update-watch      (cmx-update-watch.timer, alle 5 Min.) Fallback nach Dienst-Updates, Stand nach update/services.json
#                     und CMX-Plugin in Termix wieder einschalten, falls es aus ist
#   release <version> (Release-Betrieb) ohne Pipeline: Stand vX.Y.Z von GitHub holen, Abbilder hier bauen, dann update
#   pull-images       Abbilder aller aktiven Dienste laden (begrenzt parallel, je Abbild bis zu 5 Versuche);
#                     fehlende stehen danach in deploy/.cmx-missing-images („Dienst Abbild“), Exit 1 bei Fehlern
#   down              stoppen (Daten bleiben in den Volumes)
#   status            Container, Gesundheit, Version
#   doctor            Installation prüfen (DNS, HTTPS, Container, Dienste) mit konkreten Hinweisen, ändert nichts
#   logs [dienst]     Protokolle folgen
#   backup            Datenbank (pg_dump) + Dateiablage sichern, alte Sicherungen nach CMX_BACKUP_KEEP_DAYS löschen
#   restore <datei>   Sicherung zurückspielen (überschreibt Datenbank und Dateiablage, mit Rückfrage)
#   pocket-setup      (CMX_POCKETID=1) Gruppen + OIDC-Client in Pocket ID anlegen/abgleichen, Client-Secret
#                     speichern; Pocket-ID-Administratoren in die Admin-Gruppe aufnehmen
#   admin-sync        (CMX_POCKETID=1) nur Pocket-ID-Administratoren → Admin-Gruppe (nächtlich per systemd-Timer;
#                     Pocket ID startet dafür kurz mit einem einmaligen API-Schlüssel neu)
#   tool-groups       (CMX_POCKETID=1) Gruppe je Tool (Regel 97, tool-groups.txt) in Pocket ID anlegen und bei den Clients
#                     erlauben, Mitgliederlisten für NetBird (läuft bei up/update, wenn sich etwas geändert hat)
#   hosting-agents    Anmeldung der Beszel-, PatchMon- und Fleet-Agenten für andere Server bereitstellen (läuft bei up/update)
#   pakete <liste|alles> [gross|klein]  Pakete ein- und ausschalten und KI wählen (sonst in CMX One unter System → Pakete)
#   vpn-notzugang <ip|zu>  Terminal, Verwaltung und SSH 30 Minuten lang ohne VPN für eine Adresse (sonst in CMX One)
#   newsletter-smtp   Passwort des Newsletter-Versanddienstes (Amazon SES) verdeckt setzen, Listmonk neu einrichten
#                     (Einrichtung samt AWS: sudo python3 services/newsletter/ses.py)
#   ai-model <modell> (CMX_OLLAMA=1) Qwen-Modell in Ollama laden und Name + Digest zur Freigabe anzeigen
#   kopia-runs [stand]  (CMX_KOPIA=1) Sicherungsläufe im Kopia-Repository auflisten; stand = Zeitpunkt vor einer Löschung im Speicher,
#                     z. B. 2026-12-31T02:00:00+01:00 (Regel 183)
#   kopia-restore <lauf|latest> [stand]  (CMX_KOPIA=1) Datenbank, Dateiablage, Pocket ID, RustDesk aus Kopia wiederherstellen
#   termix-setup      (CMX_TERMIX=1) Termix einrichten: Pocket-ID-Client, Notfall-Administrator, Connector, CMX-Plugin
#   vpn-sperre [auto|an|aus]  NetBird-Sperre prüfen bzw. umstellen (Verwaltung und SSH nur über NetBird, Notschalter „aus“;
#                     services/vpn/lock.sh; CMX One selbst ist nie gesperrt); läuft alle 5 Minuten über cmx-vpn-lock.timer
#   passkey-notfall [aus]  Notzugang (Regel 182): 30 Minuten lang braucht die Administration für heikle Aktionen keinen
#                     Passkey, z. B. wenn Pocket ID ausgefallen ist; „aus“ beendet das sofort. Steht im Protokoll
# Optionale Dienste in deploy/.env: CMX_POCKETID=1, CMX_OLLAMA=1, CMX_RUSTDESK=1 (+ CMX_RUSTDESK_HOST), CMX_KOPIA=1,
#   CMX_TERMIX=1 (+ CMX_TERMIX_HOST), CMX_TLS=1 …
set -euo pipefail
cd "$(dirname "$0")"

# Linux als root: die App (node) läuft im Container als UID 1000 und liest ihre Secrets als Datei.
# Docker übernimmt Besitzer und Rechte der Datei, daher gehören sie UID 1000 (Modus 600). deploy/ selbst bleibt 700,
# damit ein Host-Benutzer mit UID 1000 nicht herankommt. Auf dem Mac (OrbStack/Docker Desktop) nicht nötig.
# Ausnahme (21.12.2026): Dateien, die ein Dienst mit anderem Benutzer lesen muss („readable“ in update-catalog.json,
# z. B. Pocket ID 3 als 65532), bleiben 0644 – secrets/ selbst bleibt 0700. Ohne das setzte jeder compose-Aufruf den
# Schlüssel zurück auf 0600, und Pocket ID 3 startete nicht (Update 1.0.42 auf blumio, automatisch zurück).
own_secrets() {
  if [[ "$(uname -s)" == "Linux" && $EUID -eq 0 && -d secrets ]]; then
    chmod 700 . secrets
    find secrets -maxdepth 1 -type f -exec chown 1000:1000 {} +
    secret_modes
  fi
}
secret_modes() {
  find secrets -maxdepth 1 -type f -exec chmod 600 {} +
  local f
  while IFS= read -r f; do
    if [[ -n "$f" && -f "$f" && ! -L "$f" ]]; then chmod 644 "$f"; fi
  done < <(grep -o '"readable": *\[[^]]*\]' update-catalog.json 2>/dev/null | grep -o 'secrets/[A-Za-z0-9._-]*' || true)
}

# Pakete (Regel 136): welche Dienste zur Auswahl dieser Installation gehören
if [[ -f services/pakete.sh ]]; then . services/pakete.sh; fi

# System → Updates (17.12.2026): Ordner update/ gehört root und ist für die App nur lesbar (Zustand, Protokoll);
# nur update/inbox gehört UID 1000 (App) – dort legt CMX One die gewünschte Versionsnummer als Auftrag ab.
update_dirs() {
  mkdir -p update/inbox
  if [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]]; then
    chown root:root update; chmod 755 update
    chown 1000:1000 update/inbox; chmod 700 update/inbox
  fi
}

# Update-Dienst einrichten (nur Release-Betrieb, Linux mit systemd, als root): cmx-update.path wartet auf einen
# Auftrag in update/inbox/request und startet cmx-update.service (deploy/cmx.sh update-run). Kein Zeitplan, kein
# automatisches Ausrollen – es läuft nur, was die Administration in CMX One auslöst.
update_service() {
  release_mode || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] && command -v systemctl >/dev/null 2>&1 || return 0
  update_dirs
  cat > /etc/systemd/system/cmx-update.service <<UNIT
[Unit]
Description=CMX One: Update aus CMX One (System → Updates) ausführen
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=/bin/bash $PWD/cmx.sh update-run
TimeoutStartSec=infinity
UNIT
  cat > /etc/systemd/system/cmx-update.path <<UNIT
[Unit]
Description=CMX One: auf Update-Auftrag aus CMX One warten
[Path]
PathExists=$PWD/update/inbox/request
Unit=cmx-update.service
[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/cmx-update-watch.service <<UNIT
[Unit]
Description=CMX One: Dienst-Updates überwachen (Fallback) und Stand der Dienste für CMX One
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=/bin/bash $PWD/cmx.sh update-watch
UNIT
  cat > /etc/systemd/system/cmx-update-watch.timer <<'UNIT'
[Unit]
Description=CMX One: Dienst-Updates alle 5 Minuten überwachen
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload && systemctl enable --now cmx-update.path cmx-update-watch.timer >/dev/null 2>&1 \
    && date -u +%Y-%m-%dT%H:%M:%SZ > update/host-ready \
    && { python3 update-services.py snapshot >/dev/null 2>&1 || true; } \
    || echo "WARNUNG: Update-Dienst (cmx-update.path) nicht eingerichtet – Updates nur auf der Kommandozeile." >&2
}

# Reparatur-Dienst des eigenen Servers (17.12.2026, deploy/host-security/cmx-hostsec.sh): wie update/ gehört hostsec/
# root und ist für die App nur lesbar; nur hostsec/inbox gehört UID 1000 (App) – dort legt CMX One Aufträge ab.
hostsec_dirs() {
  mkdir -p hostsec/inbox hostsec/runs
  if [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]]; then
    chown root:root hostsec hostsec/runs; chmod 755 hostsec hostsec/runs
    chown 1000:1000 hostsec/inbox; chmod 700 hostsec/inbox
  fi
}
# Meeting-Transkript (19.12.2026): Aufnahmen von MiroTalk (läuft als node, uid 1000) – CMX (ebenfalls uid 1000) liest
# sie, schreibt sie ab und löscht sie danach. Nur für den Dienst lesbar.
meet_dirs() {
  [[ " ${CMX_SERVICES:-} " == *" meet "* ]] || return 0
  mkdir -p meet-rec
  if [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]]; then chown 1000:1000 meet-rec; chmod 700 meet-rec; fi
  meet_host_secrets
  meet_ports
}
# Meetings eröffnet nur CMX (Regel 98, 22.12.2026): ein zufälliges Gastgeber-Konto und der Schlüssel der MiroTalk-API,
# mit dem CMX je Beitritt ein Token für seine Benutzer holt. Einmal je Installation, auch bei bestehenden ab dem
# nächsten Update. Gelesen von mirotalk (HOST_USERS, PRESENTERS, API_KEY_SECRET) und app (CMX_MEET_*).
meet_host_secrets() {
  local f=secrets/meet-host.env u p k
  if [[ -s "$f" ]]; then return 0; fi
  u="cmx-$(openssl rand -hex 16)"; p="$(openssl rand -hex 16)"; k="$(openssl rand -hex 32)"
  (umask 077; printf '%s\n' "HOST_USERS=$u:$p::*" "PRESENTERS=$u" "API_KEY_SECRET=$k" \
    "CMX_MEET_HOST_USER=$u" "CMX_MEET_HOST_PASSWORD=$p" "CMX_MEET_API_KEY=$k" > "$f.new" && mv "$f.new" "$f")
}
# MiroTalk-Medienports 40000-40100 (services/meet/compose.yaml) aus dem Bereich nehmen, aus dem Linux zufällige Ports für
# ausgehende Verbindungen vergibt (32768-60999). Sonst kann ein solcher Port gerade belegt sein und MiroTalk startet
# nicht (Update 1.0.44 auf blumio, 22.12.2026: Port 40050 belegt → automatisch zurück). Bleibt über Neustarts.
MEET_PORTS="40000-40100"
meet_ports() {
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 && -d /etc/sysctl.d ]] || return 0
  local conf=/etc/sysctl.d/90-cmx-meet.conf cur
  cur="$(cat /proc/sys/net/ipv4/ip_local_reserved_ports 2>/dev/null || true)"
  [[ ",$cur," == *",$MEET_PORTS,"* ]] && [[ -f "$conf" ]] && return 0
  # schon reservierte Ports anderer Programme behalten
  if [[ -n "$cur" && ",$cur," != *",$MEET_PORTS,"* ]]; then cur="$cur,$MEET_PORTS"; elif [[ -z "$cur" ]]; then cur="$MEET_PORTS"; fi
  printf 'net.ipv4.ip_local_reserved_ports = %s\n' "$cur" > "$conf"
  sysctl -q -p "$conf" >/dev/null 2>&1 || echo "WARNUNG: Ports $MEET_PORTS für MiroTalk nicht reserviert." >&2
}
# ScreenTinker entfernen (Entscheid Reiny 20.12.2026: Bildschirme laufen direkt in CMX unter /display). Ohne Sicherung:
# Container, Datenvolume, Pocket-ID-Client cmx-display, Geheimnisse und .env-Einträge. Läuft bei up/update und tut
# nichts mehr, sobald alles weg ist.
# Wazuh läuft auf dieser Installation (Zusatzdienst gewählt und nicht für diesen Lauf ausgelassen)
wazuh_on() { [[ " ${CMX_SERVICES:-} " == *" wazuh "* && " ${CMX_SKIP_SERVICES:-} " != *" wazuh "* ]]; }
# Antwort von Pocket ID auf einen API-Schlüssel (401/403 = Schlüssel aus). Pocket ID 3: Verwaltung unter /api/admin/users,
# v2: /api/users (die jeweils andere Adresse gibt 404)
pid_key_code() {
  local c
  c="$(curl -s -o /dev/null -w '%{http_code}' -H "X-API-Key: $2" "$1/api/admin/users" || true)"
  [[ "$c" == 404 ]] && c="$(curl -s -o /dev/null -w '%{http_code}' -H "X-API-Key: $2" "$1/api/users" || true)"
  printf '%s' "$c"
}
retire_screentinker() {
  command -v docker >/dev/null 2>&1 || return 0
  local ids vols
  ids="$(docker ps -aq --filter label=com.docker.compose.service=screentinker 2>/dev/null || true)"
  [[ -n "$ids" ]] && { docker rm -f $ids >/dev/null 2>&1 && echo "ScreenTinker-Container entfernt."; }
  vols="$(docker volume ls -q --filter label=com.docker.compose.volume=screentinker_data 2>/dev/null || true)"
  [[ -n "$vols" ]] && { docker volume rm $vols >/dev/null 2>&1 && echo "ScreenTinker-Daten gelöscht."; }
  if [[ -s secrets/display_oidc_secret && "${CMX_POCKETID:-0}" == "1" ]]; then
    local pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}" key code
    key="$(openssl rand -hex 32)"
    if CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1; then
      printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "${CMX_PUBLIC_ORIGIN:-https://invalid}" \
        --client-id cmx-display --delete || echo "WARNUNG: Pocket-ID-Client cmx-display nicht gelöscht." >&2
    fi
    CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
    code="$(pid_key_code "$pid_url" "$key")"
    [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
  fi
  rm -f secrets/screentinker_admin_password secrets/display_oidc_secret secrets/display-oidc.env
  if [[ -f .env ]] && grep -qE '^(CMX_SCREENTINKER_[A-Z_]+|CMX_DISPLAY_IMAGE|CMX_ST_[A-Z_]+)=' .env; then
    sed -i -E '/^(CMX_SCREENTINKER_[A-Z_]+|CMX_DISPLAY_IMAGE|CMX_ST_[A-Z_]+)=/d' .env
    echo "ScreenTinker-Einträge aus deploy/.env entfernt."
  fi
}

# Listmonk sendet kein PKCE (18.12.2026, setup.sh legt cmx-newsletter mit --no-pkce an). Bestehende Installationen haben den
# Client noch mit PKCE („invalid_grant“ bei „Login with CMX One“): einmalig bei up/update angleichen, danach Merker.
newsletter_no_pkce() {
  [[ "${CMX_POCKETID:-0}" == "1" && -s secrets/newsletter_oidc_secret && ! -e secrets/newsletter_pkce_off ]] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  local pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}" base="${CMX_BASE_DOMAIN:-}" key code rc=1
  [[ -n "$base" ]] || return 0
  key="$(openssl rand -hex 32)"
  if CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1; then
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "https://news.$base" --client-id cmx-newsletter \
      --name "Newsletter (Listmonk)" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://news.$base/auth/oidc" \
      --launch "https://news.$base/admin" --no-backchannel --no-pkce --secret-file secrets/newsletter_oidc_secret >/dev/null && rc=0
  fi
  CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
  code="$(pid_key_code "$pid_url" "$key")"
  [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
  if [[ $rc == 0 ]]; then (umask 077; : > secrets/newsletter_pkce_off); echo "Newsletter: Anmeldung über Pocket ID ohne PKCE angeglichen."
  else echo "WARNUNG: Pocket-ID-Client cmx-newsletter nicht angeglichen (sudo services/setup.sh)." >&2; fi
}
# Gruppe je Tool (Reiny 21.12.2026, Regel 97): je Tool eine Pocket-ID-Gruppe (tool-groups.txt). Fehlende Gruppen anlegen,
# jede bei ihrem Client (cmx-apps = Schranke, cmx-patchmon, cmx-newsletter, cmx-termix) und bei cmx-netbird erlauben,
# Mitglieder-E-Mails als bestätigt markieren und die Listen für NetBird schreiben (secrets/netbird_users.json:
# Administratoren voll, Tool-Gruppen nur zum CMX-Server). Bei up/update nur, wenn sich Liste oder Clients geändert haben
# (Merker secrets/tool_groups_done); „force“ immer (services/setup.sh, termix-setup, ./cmx.sh tool-groups).
tool_groups() {
  [[ "${CMX_POCKETID:-0}" == "1" && -f tool-groups.txt ]] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  local pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}" key code rc=1 sig f
  sig="$(sha256sum tool-groups.txt pocket-client.py | cut -c1-16 | tr '\n' ' ')"
  for f in gate_client_secret patchmon_oidc_secret newsletter_oidc_secret termix_oidc_secret netbird_oidc_secret; do
    [[ -s "secrets/$f" ]] && sig+=" $f"
  done
  [[ "${1:-}" != force && "$(cat secrets/tool_groups_done 2>/dev/null)" == "$sig" ]] && return 0
  key="$(openssl rand -hex 32)"
  if CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1; then
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "${CMX_PUBLIC_ORIGIN:-https://invalid}" \
      --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --tool-groups tool-groups.txt --verify-admin-emails \
      --member-lists secrets/netbird_users.json && rc=0
  fi
  CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
  code="$(pid_key_code "$pid_url" "$key")"
  [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
  if [[ $rc == 0 ]]; then (umask 077; printf '%s' "$sig" > secrets/tool_groups_done); echo "Tool-Gruppen in Pocket ID abgeglichen."
  else echo "WARNUNG: Tool-Gruppen nicht abgeglichen (sudo ./cmx.sh tool-groups)." >&2; return 1; fi
}
# Termix lädt das CMX-Plugin (deploy/termix-plugin, schreibgeschützt eingebunden) als „mitgeliefert“ und behält die beim
# Einrichten übernommene Version. Bringt ein CMX-Update eine neue Plugin-Version, hier übernehmen: Termix neu starten,
# mitgelieferte Version wiederherstellen, neue Rechte freigeben, aktivieren, nach einem Neustart prüfen (20.12.2026).
# Merker secrets/termix_plugin_version; nur wenn Termix eingerichtet ist (secrets/termix.json nicht leer).
termix_plugin_sync() {
  [[ "${CMX_TERMIX:-0}" == "1" && -s secrets/termix.json && -s secrets/termix_admin && -f termix-plugin/manifest.json ]] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  local want have
  want="$(python3 -c 'import json; print(json.load(open("termix-plugin/manifest.json"))["version"])')" || return 0
  have="$(cat secrets/termix_plugin_version 2>/dev/null || true)"
  [[ "$want" != "$have" ]] || return 0
  echo "Termix: CMX-Plugin $want übernehmen …"
  run_termix() { compose exec -T termix node -e "$(cat termix-connector.js)"; }
  compose restart termix >/dev/null && compose up -d --wait termix >/dev/null || { echo "WARNUNG: Termix startet nicht – Plugin $want nicht übernommen." >&2; return 1; }
  python3 -c 'import json; print(json.dumps({"mode":"plugin","admin_password":open("secrets/termix_admin").read().strip(),"plugin_manifest":json.load(open("termix-plugin/manifest.json"))}))' \
    | run_termix >/dev/null || { echo "WARNUNG: CMX-Plugin $want nicht übernommen (sudo ./cmx.sh termix-setup)." >&2; return 1; }
  compose restart termix >/dev/null && compose up -d --wait termix >/dev/null || true
  local sso=0; [[ -s secrets/termix.env ]] && grep -q '^OIDC_CLIENT_SECRET=.' secrets/termix.env && sso=1
  if CMX_SSO="$sso" python3 -c 'import json,os; print(json.dumps({"mode":"verify","sso":os.environ["CMX_SSO"]=="1","admin_password":open("secrets/termix_admin").read().strip()}))' | run_termix >/dev/null; then
    (umask 077; printf '%s\n' "$want" > secrets/termix_plugin_version)
    echo "Termix: CMX-Plugin $want aktiv."
  else
    echo "WARNUNG: CMX-Plugin $want nach dem Neustart nicht aktiv (sudo ./cmx.sh termix-setup)." >&2; return 1
  fi
}
# Ohne das CMX-Plugin kommt CMX One auf keinen Server (Regel 164, 29.12.2026: in Termix ausgeschaltet, jede Abfrage
# endete mit 503). Läuft bei up/Update und alle 5 Minuten (update-watch): ein kurzer Aufruf im Container sagt, ob es aus
# ist; nur dann meldet sich CMX One als Notfall-Administrator an und schaltet es ein. Beim ersten Mal erledigt es dabei
# auch die einmalige Plugin-Auswahl von Termix (Merker secrets/termix_picker_done). Nach einem Fehlschlag 15 Minuten Pause.
termix_plugin_ensure() {
  [[ "${CMX_TERMIX:-0}" == "1" && -s secrets/termix.json && -s secrets/termix_admin ]] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  local c code out tried=secrets/termix_ensure_failed
  c="$(docker ps -q --filter label=com.docker.compose.project=cmx-one --filter label=com.docker.compose.service=termix 2>/dev/null | head -1)"
  [[ -n "$c" ]] || return 0
  if [[ -e secrets/termix_picker_done ]]; then
    code="$(docker exec "$c" node -e 'fetch("http://localhost:8080/plugin-api/cmx-one/config",{signal:AbortSignal.timeout(5000)}).then((r)=>console.log(r.status),()=>console.log(0))' </dev/null 2>/dev/null || true)"
    if [[ "$code" != "503" ]]; then rm -f "$tried"; return 0; fi
  fi
  if [[ -n "$(find "$tried" -mmin -15 2>/dev/null)" ]]; then return 0; fi
  if out="$(python3 -c 'import json; print(json.dumps({"mode":"ensure","admin_password":open("secrets/termix_admin").read().strip()}))' \
    | docker exec -i "$c" node -e "$(cat termix-connector.js)")"; then
    rm -f "$tried"; (umask 077; : > secrets/termix_picker_done)
    if [[ "$out" == *'"enabled":true'* ]]; then echo "$(date '+%F %T') Termix: Das CMX-Plugin war aus und ist wieder eingeschaltet."; fi
  else
    (umask 077; : > "$tried")
    echo "$(date '+%F %T') WARNUNG: CMX-Plugin in Termix nicht geprüft oder nicht eingeschaltet (sudo ./cmx.sh termix-setup)." >&2; return 1
  fi
}
# Bis 1.0.45 gab /cmx-sso das Token des Fleet-Administrators schon vor der Anmeldung heraus (22.12.2026): nach dem Update
# einmalig alle Sitzungen des Administrators beenden und ein neues Token holen (Merker secrets/fleet_sessions_reset).
fleet_revoke() {
  [[ " ${CMX_SERVICES:-} " == *" fleet "* && " ${CMX_SKIP_SERVICES:-} " != *" fleet "* && -s secrets/fleet_admin_password ]] || return 0
  [[ ! -e secrets/fleet_sessions_reset && -f services/fleet/revoke.sh ]] || return 0
  if bash services/fleet/revoke.sh </dev/null; then (umask 077; : > secrets/fleet_sessions_reset)
  else echo "WARNUNG: Alte Fleet-Sitzungen nicht beendet (sudo bash services/fleet/revoke.sh)." >&2; return 1; fi
}
# FleetDM: Lesezugang für CMX (Geräte pro Kunde, 20.12.2026) einmalig anlegen; neues Token → App neu starten
fleet_reader() {
  [[ " ${CMX_SERVICES:-} " == *" fleet "* && " ${CMX_SKIP_SERVICES:-} " != *" fleet "* && -f services/fleet/reader.sh ]] || return 0
  [[ -s secrets/fleet_api_token ]] && return 0
  local rc=0
  bash services/fleet/reader.sh </dev/null || rc=$?
  if [[ $rc == 10 ]]; then compose restart app >/dev/null 2>&1 || true
  elif [[ $rc != 0 ]]; then echo "WARNUNG: FleetDM-Lesezugang für CMX nicht angelegt (sudo bash services/fleet/reader.sh)." >&2; fi
}
# Andere Server (20.12.2026, Regel 131): Anmeldedaten für deren Beszel-, PatchMon- und Fleet-Agenten und den NetBird-Client
# bereitstellen, damit CMX sie ohne Handarbeit einrichtet – bei Neuinstallation, up und nach jedem Update. Neue Werte liest die
# App erst nach einem Neustart.
hosting_agents() {
  local rc new=0
  for sv in beszel patchmon fleet vpn; do
    [[ " ${CMX_SERVICES:-} " == *" $sv "* && " ${CMX_SKIP_SERVICES:-} " != *" $sv "* && -f services/$sv/hosting.sh ]] || continue
    rc=0; bash services/$sv/hosting.sh </dev/null || rc=$?
    if [[ $rc == 10 ]]; then new=1
    elif [[ $rc != 0 ]]; then echo "WARNUNG: Anmeldung der Hosting-Server bei $sv nicht bereit (sudo ./cmx.sh hosting-agents)." >&2; fi
  done
  [[ $new == 1 ]] && { compose up -d --force-recreate app >/dev/null 2>&1 || true; }
  return 0
}
# Newsletter nie über Stalwart (Reiny 20.12.2026), nur über Amazon SES (services/newsletter/ses.py). Bestehende Server
# haben Stalwart noch als SMTP in Listmonk: einmalig bei up/update Listmonk neu einrichten (schaltet ohne SES den Versand
# aus), danach Merker.
newsletter_no_stalwart() {
  [[ " ${CMX_SERVICES:-} " == *" newsletter "* && -s secrets/listmonk_api_token && ! -e secrets/newsletter_no_stalwart ]] || return 0
  if python3 services/newsletter/listmonk.py; then (umask 077; : > secrets/newsletter_no_stalwart)
  else echo "WARNUNG: Listmonk nicht neu eingerichtet (sudo bash services/newsletter/bootstrap.sh)." >&2; fi
}
# NetBird gehört seit 20.12.2026 zum Standard: bestehende Installationen bekommen den Dienst beim nächsten up/Update
# (Eintrag in CMX_SERVICES, Adresse vpn.<Domain>, UDP 3478, Pocket-ID-Client cmx-netbird). Abschalten mit CMX_NO_VPN=1.
vpn_enable() {
  [[ "${CMX_NO_VPN:-0}" != "1" && "${CMX_POCKETID:-0}" == "1" && -n "${CMX_SERVICES:-}" && -f services/vpn/compose.yaml ]] || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] && command -v docker >/dev/null 2>&1 || return 0
  local base="${CMX_BASE_DOMAIN:-}"
  [[ "$base" =~ ^[A-Za-z0-9.-]+$ ]] || return 0
  if [[ -z "${CMX_VPN_HOST:-}" ]]; then set_env CMX_VPN_HOST "vpn.$base"; export CMX_VPN_HOST="vpn.$base"; fi
  if [[ " $CMX_SERVICES " != *" vpn "* ]]; then
    export CMX_SERVICES="$CMX_SERVICES vpn"; set_env CMX_SERVICES "\"$CMX_SERVICES\""
    echo "NetBird (VPN unter $CMX_VPN_HOST) wird eingerichtet."
  fi
  mkdir -p vpn
  [[ -s vpn/eigene-ip ]] || curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null | grep -xE '[0-9.]{7,15}' > vpn/eigene-ip || true
  [[ -z "${CMX_VPN_SERVER:-}" || "${CMX_VPN_FEST:-0}" != 1 ]] || return 0
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then ufw allow 3478/udp comment 'cmx-vpn' >/dev/null || true; fi
}
# Forgejo-Runner gehört seit 22.12.2026 zum Standard, wo Forgejo („git“) läuft: ohne ihn baut keine Website. Bestehende
# Installationen bekommen ihn beim nächsten up/Update (Eintrag in CMX_SERVICES), registriert wird nach dem Start
# (runner_finish). Abschalten mit CMX_NO_RUNNER=1.
runner_enable() {
  [[ "${CMX_NO_RUNNER:-0}" != "1" && " ${CMX_SERVICES:-} " == *" git "* && -f services/gitrunner/compose.yaml ]] || return 0
  [[ " $CMX_SERVICES " == *" gitrunner "* ]] && return 0
  export CMX_SERVICES="$CMX_SERVICES gitrunner"; set_env CMX_SERVICES "\"$CMX_SERVICES\""
  echo "Forgejo-Runner (Website-Builds) wird eingerichtet."
}
# Online-Shop (shop.<Domain>), Hilfeseite (help.<Domain>), Visitenkarten (karte.<Domain>, 22.12.2026) und Kundenportal
# (portal.<Domain>, 28.12.2026) gehören zum Standard. Bestehende
# Installationen bekommen sie beim nächsten up/Update (Eintrag in CMX_SERVICES und Adresse), ohne services/setup.sh.
# Nur Caddy-Seiten im CMX-Frontend, kein eigener Container. Abschalten mit CMX_NO_SHOP=1, CMX_NO_HELP=1,
# CMX_NO_KARTE=1 bzw. CMX_NO_PORTAL=1.
sites_enable() {
  [[ -n "${CMX_SERVICES:-}" ]] || return 0
  local base="${CMX_BASE_DOMAIN:-}" sv var
  [[ "$base" =~ ^[A-Za-z0-9.-]+$ ]] || return 0
  for sv in shop help karte portal; do
    var="CMX_NO_${sv^^}"
    [[ "${!var:-0}" != "1" && -f "services/$sv/compose.yaml" ]] || continue
    var="CMX_${sv^^}_HOST"
    if [[ -z "${!var:-}" ]]; then set_env "$var" "$sv.$base"; export "$var=$sv.$base"; fi
    [[ " $CMX_SERVICES " == *" $sv "* ]] && continue
    export CMX_SERVICES="$CMX_SERVICES $sv"; set_env CMX_SERVICES "\"$CMX_SERVICES\""
    echo "$(case $sv in shop) echo Online-Shop;; help) echo Hilfeseite;; portal) echo Kundenportal;; *) echo Visitenkarten;; esac) ($sv.$base) wird eingerichtet."
  done
}
# Besucherstatistik (Umami, stats.<Domain>, 28.12.2026, Regel 153) gehört zum Standard: bestehende Installationen bekommen sie
# beim nächsten up/Update (Eintrag in CMX_SERVICES, Adresse, Zugänge der Datenbank). Abschalten mit CMX_NO_STATS=1.
stats_enable() {
  [[ "${CMX_NO_STATS:-0}" != "1" && "${CMX_POCKETID:-0}" == "1" && " ${CMX_SERVICES:-} " == *" gate "* && -f services/stats/compose.yaml ]] || return 0
  local base="${CMX_BASE_DOMAIN:-}"
  [[ "$base" =~ ^[A-Za-z0-9.-]+$ && -d secrets ]] || return 0
  if [[ -z "${CMX_STATS_HOST:-}" ]]; then set_env CMX_STATS_HOST "stats.$base"; export CMX_STATS_HOST="stats.$base"; fi
  bash services/stats/bootstrap.sh prepare || return 1
  [[ " $CMX_SERVICES " == *" stats "* ]] && return 0
  # Neu dazu: Ist ein Abbild nicht ladbar, erst beim nächsten Mal – ein Update von CMX One soll daran nicht scheitern
  local img
  for img in $(sed -n 's/^    image: *//p' services/stats/compose.yaml | sed -E 's/^\$\{[A-Z_]+:-(.*)\}$/\1/'); do
    docker image inspect "$img" >/dev/null 2>&1 || pull_image "$img" || { echo "WARNUNG: Besucherstatistik noch nicht eingerichtet, Abbild $img nicht ladbar (nächster Versuch beim nächsten Update)." >&2; return 0; }
  done
  export CMX_SERVICES="$CMX_SERVICES stats"; set_env CMX_SERVICES "\"$CMX_SERVICES\""
  echo "Besucherstatistik (Umami unter $CMX_STATS_HOST) wird eingerichtet."
}
# Virenschutz (ClamAV, 31.12.2026, Regel 188): CMX_VIRUS=1 an, 0 aus (System → Pakete), leer = noch nicht entschieden. Dann
# schaltet er sich ein, sobald der Server gross genug ist: ab 16 GB und mit 3 GB freiem Arbeitsspeicher. ClamAV braucht
# dauernd rund 1 GB. Auf kleineren Servern bleibt er aus, bis ihn jemand unter System → Pakete einschaltet.
virus_platz() {
  local total frei brauch=3000
  total=$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo); frei=$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)
  # Die lokale KI belegt ihren Speicher erst bei der ersten Frage
  if [[ "${CMX_OLLAMA:-0}" == 1 && "$(compose exec -T ollama ollama ps </dev/null 2>/dev/null | wc -l)" -lt 2 ]]; then
    if [[ "${CMX_AI_MODEL:-}" == *:1.5b ]]; then brauch=$((brauch + 1500)); else brauch=$((brauch + 6000)); fi
  fi
  ((total >= 15000 && frei >= brauch))
}
virus_enable() {
  # Neuinstallation: erst entscheiden, wenn alle Dienste laufen (services/setup.sh ruft am Schluss „virus“ auf)
  [[ "${CMX_VIRUS_SPAETER:-0}" != 1 || "${CMX_VIRUS:-}" == 1 ]] || return 0
  [[ "${CMX_VIRUS:-}" != 0 && "${CMX_ORBSTACK:-0}" != 1 && -f services/clamav/compose.yaml ]] || return 0
  local neu=0 img
  if [[ "${CMX_VIRUS:-}" != 1 ]]; then
    virus_platz || { echo "Virenschutz bleibt aus: zu wenig Arbeitsspeicher frei (einschalten unter System → Pakete)."; return 0; }
    neu=1
  fi
  img="${CMX_CLAMAV_IMAGE:-$(sed -nE 's/^    image: \$\{CMX_CLAMAV_IMAGE:-(.*)\}$/\1/p' services/clamav/compose.yaml)}"
  # Nicht ladbar: CMX One startet ohne Virenschutz, nächster Versuch beim nächsten up oder Update
  if ! docker image inspect "$img" >/dev/null 2>&1 && ! pull_image "$img"; then
    export CMX_VIRUS_FEHLT=1; echo "WARNUNG: Virenschutz startet noch nicht, Abbild $img nicht ladbar." >&2; return 1
  fi
  if ((neu)); then set_env CMX_VIRUS 1; export CMX_VIRUS=1; echo "Virenschutz (ClamAV) wird eingerichtet."; fi
}
# Mails des eigenen Mailservers: Prüfung in Stalwart eintragen oder entfernen (Neustart nur bei einer Änderung)
virus_mail() {
  [[ " ${CMX_SERVICES:-} " == *" mail "* && " ${CMX_SKIP_SERVICES:-} " != *" mail "* && -s secrets/stalwart_admin_password ]] || return 0
  python3 services/mail/stalwart.py virus || echo "WARNUNG: Virenprüfung der Mails nicht abgeglichen." >&2
}
virus_weg() { docker rm -f "$(docker ps -aq --filter label=com.docker.compose.project=cmx-one --filter label=com.docker.compose.service=clamav | head -1)" >/dev/null 2>&1 || true; }
# Nach dem Start: Zugang für CMX One; einmalig die neue Adresse beim Pocket-ID-Client der Schranke eintragen (wie
# services/setup.sh, Merker secrets/stats_gate_done), sonst lehnt Pocket ID die Anmeldung an stats.<Domain> ab.
stats_finish() {
  [[ " ${CMX_SERVICES:-} " == *" stats "* && " ${CMX_SKIP_SERVICES:-} " != *" stats "* && -f services/stats/bootstrap.sh ]] || return 0
  local rc=0 base="${CMX_BASE_DOMAIN:-}" pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}" key code
  bash services/stats/bootstrap.sh </dev/null || rc=$?
  if [[ $rc == 10 ]]; then compose restart app >/dev/null 2>&1 || true
  elif [[ $rc != 0 ]]; then echo "WARNUNG: Besucherstatistik nicht vollständig eingerichtet (sudo bash services/stats/bootstrap.sh)." >&2; fi
  [[ ! -e secrets/stats_gate_done && -s secrets/gate_client_secret && "${CMX_POCKETID:-0}" == "1" && "$base" =~ ^[A-Za-z0-9.-]+$ ]] || return 0
  key="$(openssl rand -hex 32)"; rc=1
  if CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1; then
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "https://uptime.$base" --client-id cmx-apps \
      --name "CMX Dienste" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "$(. services/lib.sh; gate_callbacks "$base")" \
      --logout-callback "${CMX_PUBLIC_ORIGIN}/" --launch "${CMX_PUBLIC_ORIGIN}/" --no-backchannel --secret-file secrets/gate_client_secret >/dev/null && rc=0
  fi
  CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
  code="$(pid_key_code "$pid_url" "$key")"
  [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
  if [[ $rc == 0 ]]; then (umask 077; : > secrets/stats_gate_done)
  else echo "WARNUNG: Anmeldung an der Besucherstatistik nicht eingetragen (sudo services/setup.sh)." >&2; fi
}
runner_finish() {
  [[ " ${CMX_SERVICES:-} " == *" gitrunner "* && " ${CMX_SKIP_SERVICES:-} " != *" gitrunner "* && -f services/gitrunner/setup.sh ]] || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] || return 0
  bash services/gitrunner/setup.sh </dev/null || echo "WARNUNG: Forgejo-Runner nicht eingerichtet, Websites werden nicht gebaut (sudo services/gitrunner/setup.sh)." >&2
}
# Website-Vorlagen in Forgejo (Astro, WordPress) bei up/Update nachführen, sonst bräuchte jede neue Fassung services/setup.sh (23.12.2026)
templates_finish() {
  [[ " ${CMX_SERVICES:-} " == *" git "* && " ${CMX_SKIP_SERVICES:-} " != *" git "* && -s secrets/forgejo_token && -f services/git/templates.sh ]] || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] || return 0
  bash services/git/templates.sh </dev/null || echo "WARNUNG: Website-Vorlagen in Forgejo nicht aktualisiert (sudo services/git/templates.sh)." >&2
}
# Pocket-ID-Client cmx-netbird (wie services/setup.sh), erst nach dem Start der Dienste (Pocket ID dann schon in der neuen Version)
vpn_client() {
  local base="${CMX_BASE_DOMAIN:-}" pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}" key code
  [[ "${CMX_POCKETID:-0}" == "1" && "$base" =~ ^[A-Za-z0-9.-]+$ ]] || return 1
  key="$(openssl rand -hex 32)"
  if CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1; then
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "https://vpn.$base" --client-id cmx-netbird \
      --name "NetBird (VPN)" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://vpn.$base/oauth2/callback" \
      --launch "https://vpn.$base/" --no-backchannel --no-pkce --secret-file secrets/netbird_oidc_secret >/dev/null \
      || echo "WARNUNG: Pocket-ID-Client cmx-netbird nicht angelegt (sudo services/setup.sh)." >&2
  fi
  CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
  code="$(pid_key_code "$pid_url" "$key")"
  [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
  [[ -s secrets/netbird_oidc_secret ]]
}
# NetBird (VPN, 20.12.2026): bei up und nach jedem Update vollständig abgleichen (Konfiguration, Anmeldung über Pocket ID,
# Client dieses Servers, DNS im NetBird-Netz, Sperre). Fehlt der Pocket-ID-Client noch, wird er hier angelegt.
vpn_finish() {
  [[ " ${CMX_SERVICES:-} " == *" vpn "* && " ${CMX_SKIP_SERVICES:-} " != *" vpn "* && -f services/vpn/setup.sh ]] || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] || return 0
  if [[ -z "${CMX_VPN_SERVER:-}" && ! -s secrets/netbird_oidc_secret ]] && ! vpn_client; then echo "WARNUNG: NetBird noch nicht eingerichtet (sudo services/setup.sh)." >&2; return 0; fi
  bash services/vpn/setup.sh </dev/null || echo "WARNUNG: NetBird nicht vollständig eingerichtet (sudo bash services/vpn/setup.sh)." >&2
}
hostsec_service() {
  release_mode || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] && command -v systemctl >/dev/null 2>&1 || return 0
  bash host-security/cmx-hostsec.sh install-service || true
}
# CrowdSec auf älteren Installationen nachholen (22.12.2026). Abschalten mit CMX_NO_CROWDSEC=1; ein entferntes oder
# angehaltenes CrowdSec bleibt aus. Höchstens 10 Minuten, ein Fehler hält das Update nicht auf.
crowdsec_ensure() {
  release_mode || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]] && command -v systemctl >/dev/null 2>&1 || return 0
  CMX_NO_CROWDSEC="${CMX_NO_CROWDSEC:-0}" timeout 600 bash host-security/cmx-hostsec.sh ensure-crowdsec </dev/null || true
}
# Grundhärtung des CMX-Servers (24.12.2026), dasselbe Skript wie auf Hosting-Servern. Abschalten mit CMX_NO_HAERTUNG=1.
haertung_ensure() {
  release_mode || return 0
  [[ "$(uname -s)" == "Linux" && $EUID -eq 0 && -f hosting/cmx-haertung ]] || return 0
  CMX_NO_HAERTUNG="${CMX_NO_HAERTUNG:-0}" timeout 300 bash hosting/cmx-haertung </dev/null || true
}

# Alle Container starten. Scheitert ein einziger (z. B. Abbild defekt), bricht Compose den Start aller übrigen ab, auch von
# Web und App (27.12.2026). Dann einzeln starten: nur der betroffene bleibt aus. Rückgabe 1, wenn einer fehlt.
start_all() {
  CMX_TAG="$(version)" compose up -d --no-build && return 0
  echo "Nicht alle Container gestartet – jetzt einzeln …" >&2
  local s rc=0
  for s in $(compose config --services); do
    compose up -d --no-build "$s" </dev/null >/dev/null 2>&1 || { echo "✗ $s startet nicht (sudo $PWD/cmx.sh logs $s)" >&2; rc=1; }
  done
  return $rc
}

# Antwort einer Adresse für „doctor“, direkt gegen diesen Server (kein veralteter DNS-Zwischenspeicher); das Zertifikat wird
# dabei voll geprüft. Formulare und Visitenkarten haben absichtlich keine Startseite: dort eine erfundene Adresse anfragen,
# die bis zur App geht. Ausgabe: HTTP-Code, bei den zweien zusätzlich „app“, wenn die App selbst geantwortet hat.
site_code() {
  local args=(-s -m 10 --resolve "$1:443:$2")
  case "$1" in
    forms.*) curl "${args[@]}" -o - -w '\n%{http_code}' -X POST -H 'Accept: application/json' "https://$1/f/cmx-doctor-pruefung-0000" | awk '/"ok":false/{a=" app"} {c=$0} END{print c a}' || true ;;
    karte.*) curl "${args[@]}" -o /dev/null -w '%{http_code} %header{content-security-policy}' "https://$1/cmx-doctor-pruefung" | awk '{print $1 (NF > 1 ? " app" : "")}' || true ;;
    *) curl "${args[@]}" -o /dev/null -w '%{http_code}' "https://$1/" || true ;;
  esac
}
site_ok() {
  case "$1" in
    forms|karte) [[ "$2" == "404 app" ]] ;;
    *) [[ "$2" =~ ^(2|3|401|403) ]] ;;
  esac
}

compose() {
  own_secrets
  update_dirs
  mkdir -p vpn
  # eigene öffentliche Adresse (services/vpn/lock.sh): Website-Server lassen SSH von hier immer zu
  export CMX_EIGENE_IP; CMX_EIGENE_IP="$(grep -xE '[0-9]{1,3}(\.[0-9]{1,3}){3}' vpn/eigene-ip 2>/dev/null | head -1 || true)"
  hostsec_dirs
  meet_dirs
  # immer das Abbild des aktuellen Stands (auch bei Neustarts aus pocket-setup/termix-setup), nie ein altes „latest“
  # im Release-Betrieb immer genau die Version aus deploy/.env (auch nach exec aus update/_finish-update)
  if release_mode; then export CMX_TAG="$(version)"; else export CMX_TAG="${CMX_TAG:-$(version)}"; fi
  local files=(-f compose.yaml)
  if [[ "${CMX_TLS:-0}" == "1" ]]; then files+=(-f compose.tls.yaml); fi
  if [[ "${CMX_POCKETID:-0}" == "1" ]]; then files+=(-f compose.pocketid.yaml); fi
  if [[ "${CMX_ORBSTACK:-0}" == "1" ]]; then files+=(-f compose.orbstack.yaml); fi
  if [[ "${CMX_OLLAMA:-0}" == "1" ]]; then files+=(-f compose.ollama.yaml); fi
  if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then files+=(-f compose.rustdesk.yaml); fi
  if [[ "${CMX_TERMIX:-0}" == "1" ]]; then
    files+=(-f compose.termix.yaml)
    if [[ "${CMX_ORBSTACK:-0}" == "1" ]]; then files+=(-f compose.orbstack.termix.yaml); fi
    if [[ -n "${CMX_TERMIX_CA_FILE:-}" ]]; then files+=(-f compose.termix.ca.yaml); fi
  fi
  if [[ "${CMX_KOPIA:-0}" == "1" ]]; then
    files+=(-f compose.kopia.yaml)
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then files+=(-f compose.kopia.pocketid.yaml); fi
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then files+=(-f compose.kopia.rustdesk.yaml); fi
  fi
  if [[ "${CMX_VIRUS:-}" == 1 && "${CMX_VIRUS_FEHLT:-0}" != 1 && -f services/clamav/compose.yaml ]]; then files+=(-f services/clamav/compose.yaml); fi
  # Phase 7: Zusatzdienste der Installation (deploy/services/<name>), Liste in CMX_SERVICES, z. B. "gate uptime beszel"
  local svc
  for svc in ${CMX_SERVICES:-}; do
    # Dienste ohne Abbild lässt services/setup.sh für diesen Lauf aus (CMX_SKIP_SERVICES); bestehende Container bleiben
    [[ " ${CMX_SKIP_SERVICES:-} " == *" $svc "* ]] && continue
    # Gemeinsames VPN (Regel 181): das eigene NetBird nur, solange der Beitritt nicht bestätigt ist (wechsel.sh)
    [[ -f "services/$svc/compose.yaml" && ! ( "$svc" == vpn && -n "${CMX_VPN_SERVER:-}" && "${CMX_VPN_FEST:-0}" == 1 ) ]] && files+=(-f "services/$svc/compose.yaml")
    if [[ "$svc" == vpn && -n "${CMX_VPN_SERVER:-}" ]]; then files+=(-f services/vpn/compose.gemeinsam.yaml); fi
    # Mail: Platzhalter für den Zugang der automatischen Postfächer (von stalwart.py setup gefüllt)
    if [[ "$svc" == "mail" && ! -e secrets/stalwart_provision.json && -d secrets ]]; then (umask 077; : > secrets/stalwart_provision.json); fi
    # Besucherstatistik: Zugänge der Datenbank und Platzhalter für den Schlüssel von CMX One (services/stats/bootstrap.sh)
    if [[ "$svc" == "stats" && -d secrets && ! ( -s secrets/umami.env && -s secrets/umami-db.env && -e secrets/umami_api_key && -e secrets/umami_ui_token ) ]]; then bash services/stats/bootstrap.sh prepare || true; fi
    # Newsletter: Platzhalter für das Token des API-Benutzers (von services/newsletter/listmonk.py gefüllt)
    if [[ "$svc" == "newsletter" && ! -e secrets/listmonk_api_token && -d secrets ]]; then (umask 077; : > secrets/listmonk_api_token); fi
    # FleetDM: Platzhalter für das Token des Lesebenutzers und die Anmeldung anderer Server (services/fleet/reader.sh, hosting.sh)
    if [[ "$svc" == "fleet" && -d secrets ]]; then for f in fleet_api_token fleet_hosting_enroll_secret; do [[ -e secrets/$f ]] || (umask 077; : > secrets/$f); done; fi
    # Hosting-Server: Platzhalter für die Anmeldung ihrer Agenten (von services/beszel|patchmon/hosting.sh gefüllt)
    if [[ "$svc" == "beszel" && -d secrets ]]; then for f in beszel_hosting_key beszel_hosting_token; do [[ -e secrets/$f ]] || (umask 077; : > secrets/$f); done; fi
    if [[ "$svc" == "patchmon" && -d secrets ]]; then for f in patchmon_hosting_enroll_key patchmon_hosting_enroll_secret; do [[ -e secrets/$f ]] || (umask 077; : > secrets/$f); done; fi
    # NetBird: Konfiguration des Servers (services/vpn/config.sh) und Platzhalter für den Schlüssel der Hosting-Server
    if [[ "$svc" == "vpn" && -d secrets ]]; then
      [[ -s secrets/netbird.yaml ]] || bash services/vpn/config.sh >/dev/null 2>&1 || true
      [[ -e secrets/netbird_hosting_key ]] || (umask 077; : > secrets/netbird_hosting_key)
    fi
  done
  # nur für Tests/Sonderfälle: zusätzliche Compose-Datei (z. B. lokaler Probelauf)
  # hinter einem bestehenden Proxy-Container: web zusätzlich in dessen Docker-Netz
  if [[ -n "${CMX_PROXY_NETWORK:-}" ]]; then files+=(-f compose.proxy.yaml); fi
  if [[ -n "${CMX_COMPOSE_EXTRA:-}" ]]; then files+=(-f "$CMX_COMPOSE_EXTRA"); fi
  docker compose "${files[@]}" "$@"
}

# Version: im Release-Betrieb CMX_VERSION, sonst git-Stand, sonst VERSION-Datei des ausgelieferten Pakets
version() {
  if [[ -n "${CMX_VERSION:-}" ]]; then echo "$CMX_VERSION"; return; fi
  git rev-parse --short HEAD 2>/dev/null || cat ../VERSION 2>/dev/null || echo latest
}

# Release-Betrieb: fertige Abbilder aus der Registry (CMX_REGISTRY, z. B. ghcr.io/reinhardjung/cmx-one/)
release_mode() { [[ -n "${CMX_REGISTRY:-}" ]]; }
# Abbilder der Zusatzdienste für die Footer-Symbole (installierte Version, 17.12.2026); nie blockierend
record_images() {
  local imgs
  imgs="$(compose config --images 2>/dev/null | sort -u | tr '\n' ' ' | sed 's/ *$//')" || return 0
  [[ -n "$imgs" ]] && set_env CMX_SERVICE_IMAGES "\"$imgs\"" || true
}

# Alte Abbilder von CMX One nach einem Update löschen (26.12.2026: 14 alte Versionen belegten 19 GB). Es bleiben die neue und
# die vorherige Version (Rückweg); was ein Container noch benutzt, lässt Docker stehen. Ältere Versionen lädt cmx.sh neu.
images_tidy() {  # images_tidy <neu> <vorher>
  release_mode || return 0
  local i t n=0
  for i in app web backup; do
    while read -r t; do
      [[ "$t" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$t" != "$1" && "$t" != "$2" ]] || continue
      docker image rm "${CMX_REGISTRY}$i:$t" >/dev/null 2>&1 && n=$((n + 1))
    done < <(docker image ls --format '{{.Tag}}' "${CMX_REGISTRY}$i" 2>/dev/null)
  done
  ((n)) && echo "    ✓ $n alte Abbilder von CMX One gelöscht"
  return 0
}

# Nie zwei Sicherungen gleichzeitig und keine während eines Updates (26.12.2026: Die nächtliche Sicherung startete während
# der Sicherung vor dem Update, der Export der Zusatzdienste scheiterte). Wer später kommt, wartet bis zu 2 Stunden. Ein
# Update hält die Sperre bis zum Schluss; Datei 9 und die Variable gehen an die aufgerufenen cmx.sh über.
backup_lock() {
  [[ "${CMX_BACKUP_LOCKED:-}" != 1 ]] && command -v flock >/dev/null || return 0
  mkdir -p backups
  exec 9>backups/.lock
  if ! flock -n 9; then
    echo "Es läuft schon eine Sicherung oder ein Update – warte, bis sie fertig ist …" >&2
    flock -w "${CMX_BACKUP_WAIT:-7200}" 9 || { echo "Die andere Sicherung ist nicht fertig geworden – abgebrochen, nichts verändert." >&2; exit 1; }
  fi
  export CMX_BACKUP_LOCKED=1
}

# Dateien (ohne Angabe: alles) sofort fest auf die Platte schreiben. Ohne das liegen neue Dateien bis zu 30 s nur im
# Arbeitsspeicher; startet der Server in dieser Zeit hart neu, sind sie leer (29.12.2026: Update 1.0.80 auf
# one.cloudmeister.one, 235 leere Dateien samt .env).
platte() { sync "$@" 2>/dev/null || sync; }

# Wert in deploy/.env setzen (nur geprüfte Werte, z. B. Versionsnummern). Erst die fertige Kopie auf die Platte, dann in
# einem Schritt tauschen: Nach einem Absturz gilt die alte oder die neue .env, nie eine leere.
set_env() {
  local t; t="$(mktemp .env.neu.XXXXXX)"
  if [[ -f .env ]]; then cp -p .env "$t" || { rm -f "$t"; return 1; }; fi
  if grep -q "^$1=" "$t"; then sed -i.bak "s|^$1=.*|$1=$2|" "$t" && rm -f "$t.bak"
  else printf '%s=%s\n' "$1" "$2" >> "$t"; fi || { rm -f "$t" "$t.bak"; return 1; }
  platte "$t"; mv -f "$t" .env; platte .
}

# Abbild laden, bei Verbindungsabbrüchen bis zu 5 Versuche (22.12.2026: Update auf blumio nach einem „connection reset“
# abgebrochen). Schon geladene Teile bleiben. Gibt es die Version nicht, sofort Schluss.
pull_image() {
  local img="$1" i err=''
  for i in 1 2 3 4 5; do
    err="$(docker pull --quiet "$img" 2>&1 >/dev/null)" && return 0
    case "$err" in *"manifest unknown"*|*"not found"*|*denied*|*unauthorized*) break ;; esac
    ((i < 5)) && { echo "    Verbindung unterbrochen, neuer Versuch in $((i * ${CMX_PULL_PAUSE:-5})) s …"; sleep $((i * ${CMX_PULL_PAUSE:-5})); }
  done
  echo "$err" >&2
  return 1
}

# ---- Schutz vor abgebrochenen Updates (29.12.2026, Reiny: „mach alles sicherer“) ----
# .vor-update/ (nur root) enthält .env, VERSION und die Betriebsdateien, die das letzte Update ersetzt hat. Die Datei
# „schritt“ gibt es nur, solange ein Update umstellt; liegt sie noch da und läuft kein Update, wurde es unterbrochen, und
# update_aufraeumen bringt den Server in Ordnung:
#   dateien     Betriebsdateien werden getauscht          → zurück auf die alte Version
#   start       neue Version startet                      → zurück auf die alte Version
#   nacharbeit  neue Version läuft, Rest der Einrichtung  → fertig machen
VOR=.vor-update
schritt() {  # schritt <schritt> <alt> <neu> <sicherung>
  [[ -d $VOR ]] || return 0
  printf 'schritt=%s\nalt=%s\nneu=%s\nsicherung=%s\n' "$@" > "$VOR/schritt.neu"
  platte "$VOR/schritt.neu"; mv -f "$VOR/schritt.neu" "$VOR/schritt"; platte "$VOR"
}
schritt_wert() { sed -n "s/^$1=//p" "$VOR/schritt" 2>/dev/null | head -n 1; }
schritt_fertig() { [[ ! -e "$VOR/schritt" ]] || { platte; rm -f "$VOR/schritt"; platte "$VOR"; }; }

# Dateien aus Ordner $1 nach deploy/ übernehmen: jede liegt schon fest auf der Platte und wird in einem Schritt getauscht
dateien_tauschen() {
  local f
  while IFS= read -r -d '' f; do
    f="${f#./}"
    [[ "$f" != */* ]] || mkdir -p "${f%/*}" || return 1
    mv -f "$1/$f" "$f" || return 1
  done < <(cd "$1" && find . ! -type d -print0)
}

# Was das Update gleich ersetzt, vorher sichern (Ordner $1 = neue Betriebsdateien)
vor_update_sichern() {
  local f
  rm -rf "$VOR" || return 1
  (umask 077; mkdir -p "$VOR/dateien") || return 1
  cp -p .env "$VOR/.env" || return 1
  if [[ -f ../VERSION ]]; then cp -p ../VERSION "$VOR/VERSION" || return 1; fi
  while IFS= read -r -d '' f; do
    f="${f#./}"
    [[ -e "$f" || -L "$f" ]] || continue
    [[ "$f" != */* ]] || mkdir -p "$VOR/dateien/${f%/*}" || return 1
    cp -pP "$f" "$VOR/dateien/$f" || return 1
  done < <(cd "$1" && find . ! -type d -print0)
  platte
}

# .env aus der Kopie zurück, aber nur, wenn sie unbrauchbar ist (sonst gingen Werte verloren, die das Update ergänzt hat)
env_zurueck() {
  ! grep -q '^CMX_REGISTRY=' .env 2>/dev/null || return 0
  cp -p "$VOR/.env" .env.neu.zurueck && platte .env.neu.zurueck && mv -f .env.neu.zurueck .env
}

# Betriebsdateien von vor dem Update zurück (Kopie bleibt liegen)
vor_update_zurueck() {
  [[ -f "$VOR/dateien/cmx.sh" ]] || return 1
  rm -rf .neu || return 1
  cp -a "$VOR/dateien" .neu || return 1
  platte
  dateien_tauschen .neu || return 1
  rm -rf .neu
  env_zurueck || return 1
  if [[ -f "$VOR/VERSION" ]]; then cp -p "$VOR/VERSION" ../VERSION.neu && platte ../VERSION.neu && mv -f ../VERSION.neu ../VERSION || return 1; fi
  platte
}

# Zustand für CMX One (System → Updates): ein hängen gebliebenes „läuft“ beenden, sobald der Update-Dienst nicht mehr läuft
update_state_beenden() {  # update_state_beenden <failed|succeeded> <text>
  grep -q '^state=running$' update/state 2>/dev/null || return 0
  command -v systemctl >/dev/null 2>&1 || return 0
  case "$(systemctl show -p ActiveState --value cmx-update.service 2>/dev/null)" in inactive|failed) ;; *) return 0 ;; esac
  local t; t="$(mktemp update/.state.XXXXXX)"
  { sed -e "s/^state=running$/state=$1/" update/state; echo "finished=$(date -u +%Y-%m-%dT%H:%M:%SZ)"; echo "exit=$([[ "$1" == succeeded ]] && echo 0 || echo 130)"; } > "$t"
  chmod 644 "$t"; mv -f "$t" update/state
  echo "$2" >> update/update.log; chmod 644 update/update.log
}

# Unterbrochenes Update aufräumen (Server mittendrin neu gestartet). Läuft alle 5 Minuten über update-watch und vor jedem
# Update; ohne liegen gebliebenes Update ändert es nichts. Vor load_env aufrufen: die .env kann unbrauchbar sein.
update_aufraeumen() {
  if [[ ! -e "$VOR/schritt" ]]; then
    update_state_beenden failed "Der Auftrag wurde unterbrochen, vermutlich durch einen Neustart des Servers. Bitte nochmals auslösen."
    return 0
  fi
  command -v flock >/dev/null || return 0
  mkdir -p backups
  # Die Sperre hält ein laufendes Update bis zum Schluss; ist sie frei, läuft keines mehr
  exec 8>backups/.lock
  if ! flock -n 8; then exec 8>&-; return 0; fi
  if [[ ! -e "$VOR/schritt" ]]; then exec 8>&-; return 0; fi
  local st alt neu bak rc=0; st="$(schritt_wert schritt)"; alt="$(schritt_wert alt)"; neu="$(schritt_wert neu)"; bak="$(schritt_wert sicherung)"
  if [[ "$st" == nacharbeit ]]; then
    echo "Update auf $neu wurde kurz vor dem Ende unterbrochen – wird fertig eingerichtet …"
    [[ -f update-services.py ]] && { python3 update-services.py settle || true; }
    CMX_BACKUP_LOCKED=1 bash "$PWD/cmx.sh" up </dev/null || rc=$?
    schritt_fertig   # nur ein Versuch: Die neue Version läuft schon, ein kranker Dienst soll nicht alle 5 Minuten alles neu einrichten
    if ((rc == 0)); then update_state_beenden succeeded "Das Update wurde unterbrochen und danach fertig eingerichtet. Version $neu läuft."
    else update_state_beenden failed "Das Update wurde unterbrochen. Version $neu läuft, aber nicht alles liess sich fertig einrichten."; rc=0; fi
  else
    echo "Update von $alt auf $neu wurde unterbrochen – zurück auf $alt …"
    env_zurueck || true
    # Daten der schon vorbereiteten Zusatzdienste zurück, wie bei einem gescheiterten Start
    if [[ "$st" == start && -f update-services.py ]]; then python3 update-services.py unprepare || echo "WARNUNG: Daten der Zusatzdienste nicht vollständig zurück." >&2; fi
    if vor_update_zurueck && set_env CMX_VERSION "$alt"; then
      schritt_fertig
      # web liest seine Konfiguration nur beim Start; nach dem Neustart des Servers kann es die neue erwischt haben
      env -i PATH="$PATH" HOME="${HOME:-/root}" LANG="${LANG:-C.UTF-8}" CMX_BACKUP_LOCKED=1 bash "$PWD/cmx.sh" compose restart web </dev/null || true
      env -i PATH="$PATH" HOME="${HOME:-/root}" LANG="${LANG:-C.UTF-8}" CMX_BACKUP_LOCKED=1 bash "$PWD/cmx.sh" _rollback "$alt" "$bak" </dev/null || true
      update_state_beenden failed "Das Update auf $neu wurde unterbrochen, vermutlich durch einen Neustart des Servers. Version $alt ist wiederhergestellt. Bitte nochmals auslösen."
    else echo "Zurückstellen fehlgeschlagen, neuer Versuch in 5 Minuten (Kopie: deploy/$VOR)." >&2; rc=1; fi
  fi
  exec 8>&-
  return "$rc"
}

# Betriebsdateien (deploy/) auf den Stand von Version $1 bringen: mit git per Tag, sonst Archiv von GitHub.
# deploy/.env, deploy/secrets und deploy/backups sind nicht im Repository und bleiben unberührt.
# Mit $2 (alte Version) und $3 (Sicherung) wird vorher gesichert, was ersetzt wird (nur Archiv; git kennt den alten Stand).
fetch_deploy() {
  local tag="v$1"
  if git -C .. rev-parse --git-dir >/dev/null 2>&1; then
    git -C .. fetch --quiet --tags origin || { echo "git fetch fehlgeschlagen." >&2; return 1; }
    git -C .. -c advice.detachedHead=false checkout --quiet "$tag" || { echo "git checkout $tag fehlgeschlagen." >&2; return 1; }
    platte
  else
    local arc="${CMX_RELEASE_ARCHIVE:-https://codeload.github.com/reinhardjung/cmx-one/tar.gz/refs/tags}/$tag"
    local tmp src; tmp="$(mktemp -d)"
    curl -fsSL "$arc" | tar -xz -C "$tmp" --wildcards '*/deploy/*' \
      || { rm -rf "$tmp"; echo "Betriebsdateien für $tag nicht ladbar." >&2; return 1; }
    src="$(find "$tmp" -mindepth 1 -maxdepth 3 -type d -name deploy | head -1)"
    [[ -n "$src" && -f "$src/cmx.sh" ]] || { rm -rf "$tmp"; echo "Archiv für $tag unvollständig." >&2; return 1; }
    # Zuerst vollständig neben die alten Dateien legen (.neu) und auf die Platte schreiben, erst dann tauschen.
    # .env, secrets, backups und update gehören der Installation und werden nie überschrieben
    rm -rf .neu; (umask 077; mkdir .neu)
    (cd "$src" && tar --exclude=./.env --exclude=./secrets --exclude=./backups --exclude=./update --exclude=./hostsec -cf - .) | tar -xf - -C .neu \
      || { rm -rf "$tmp" .neu; echo "Betriebsdateien für $tag nicht geschrieben (Platte voll?)." >&2; return 1; }
    rm -rf "$tmp"
    # Skripte immer ausführbar machen (Archiv-Rechte sind nicht verlässlich)
    find .neu -type f -name '*.sh' -exec chmod 755 {} + 2>/dev/null || true
    [[ -s .neu/cmx.sh ]] && bash -n .neu/cmx.sh || { rm -rf .neu; echo "Betriebsdateien für $tag beschädigt." >&2; return 1; }
    platte
    if [[ -n "${2:-}" ]]; then
      vor_update_sichern .neu || { rm -rf .neu; echo "Kopie der bisherigen Betriebsdateien fehlgeschlagen (Platte voll?)." >&2; return 1; }
      schritt dateien "$2" "$1" "${3:-}"
    fi
    if ! dateien_tauschen .neu; then
      rm -rf .neu
      if [[ -n "${2:-}" ]]; then vor_update_zurueck && schritt_fertig; fi
      echo "Betriebsdateien für $tag nicht vollständig übernommen." >&2; return 1
    fi
    rm -rf .neu
    # Branding für Pocket ID (Logo, Anmeldebild, Standard-Avatar) passend zur Version
    tmp="$(mktemp -d)"
    if curl -fsSL "$arc" | tar -xz -C "$tmp" --wildcards '*/assets/branding/*' 2>/dev/null; then
      src="$(find "$tmp" -mindepth 1 -maxdepth 4 -type d -path '*/assets/branding' | head -1)"
      if [[ -n "$src" ]]; then mkdir -p ../assets/branding && cp -R "$src/." ../assets/branding/; fi
    fi
    rm -rf "$tmp"
    echo "$1" > ../VERSION
    platte
  fi
}

# IPv4 eines Namens frisch vom zuständigen Nameserver der Domain (an jedem Zwischenspeicher vorbei: lokaler Resolver,
# 1.1.1.1 usw. halten alte Einträge bis zum Ablauf der TTL). Rückfall: 1.1.1.1, dann der lokale Resolver.
dns_a() {
  local n="$1" z="$1" ns="" ip=""
  if command -v dig >/dev/null; then
    while [[ "$z" == *.* && -z "$ns" ]]; do
      ns="$(dig +time=3 +tries=1 +noall +answer NS "$z" @1.1.1.1 2>/dev/null | awk '$4 == "NS" {print $5; exit}' || true)"
      [[ -n "$ns" ]] || z="${z#*.}"
    done
    # zuständiger Nameserver; folgt einem CNAME, falls nötig, über 1.1.1.1
    [[ -n "$ns" ]] && ip="$(dig +time=3 +tries=1 +short A "$n" @"${ns%.}" 2>/dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | head -1 || true)"
    [[ -n "$ip" ]] || ip="$(dig +time=3 +tries=1 +short A "$n" @1.1.1.1 2>/dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | head -1 || true)"
  fi
  [[ -n "$ip" ]] || ip="$(getent ahostsv4 "$n" | awk 'NR==1 {print $1}' || true)"
  echo "$ip"
}
load_env() {
  if [[ -f .env ]]; then set -a; . ./.env; set +a; fi
  if declare -F pakete_env >/dev/null; then pakete_env; fi
  # Permissions-Policy für den eingebetteten MiroTalk-Raum: Ursprung als Zeichenkette ("https://meet…")
  if [[ -n "${CMX_MEET_URL:-}" ]]; then export CMX_MEET_POLICY="\"${CMX_MEET_URL%/}\""; else export CMX_MEET_POLICY=''; fi
  # Pocket ID: Sitzung in Minuten = CMX_SESSION_HOURS (compose.pocketid.yaml), sonst verlangen die Dienste früher als CMX One
  # eine neue Anmeldung. Ungültiger Wert: Vorgabe 8 Stunden (die App meldet ihn beim Start).
  if [[ "${CMX_SESSION_HOURS:-8}" =~ ^[1-9][0-9]{0,3}$ ]]; then
    export CMX_POCKETID_SESSION_MINUTES=$((${CMX_SESSION_HOURS:-8} * 60))
    # Pocket ID erlaubt höchstens ein Jahr
    ((CMX_POCKETID_SESSION_MINUTES <= 525600)) || CMX_POCKETID_SESSION_MINUTES=525600
  else export CMX_POCKETID_SESSION_MINUTES=480; fi
}

# Volume von Pocket ID (Name aus Compose) und tar über einen Hilfscontainer
pocket_volume() { compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["pocketid"]["name"])'; }
rustdesk_volume() { compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["rustdesk_data"]["name"])'; }
tar_volume_out() { docker run --rm -v "$1:/d:ro" "${CMX_DB_IMAGE:-postgres:16-alpine}" tar -C /d -cf - .; }
tar_volume_in() { docker run --rm -i -v "$1:/d" "${CMX_DB_IMAGE:-postgres:16-alpine}" sh -c 'rm -rf /d/* && tar -C /d -xf -'; }

# Docker 25 oder neuer (seit 1.0.69, „start_interval“ der Datenbank-Prüfungen): Mit älterem Docker startet keine Datenbank.
# Vorher prüfen und den Grund nennen; lässt sich die Version nicht lesen, entscheidet der Start selbst.
docker_ok() {
  local v; v="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"
  [[ "$v" =~ ^([0-9]+)\. ]] && ((BASH_REMATCH[1] < 25)) || return 0
  echo "Docker $v ist zu alt: CMX One braucht Docker 25 oder neuer. Zuerst Docker auf diesem Server aktualisieren." >&2
  return 1
}

need_env() {
  [[ -f .env ]] || { echo "deploy/.env fehlt – zuerst: deploy/cmx.sh init" >&2; exit 1; }
  if release_mode && [[ ! "${CMX_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Release-Betrieb: CMX_VERSION in deploy/.env fehlt oder ist ungültig (z. B. 1.0.0)." >&2; exit 1
  fi
  for f in db_password database_url instance_key; do
    [[ -s secrets/$f ]] || { echo "Secret secrets/$f fehlt oder ist leer." >&2; exit 1; }
  done
  if [[ ! -s secrets/oidc_client_secret ]]; then
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then echo "Client-Secret fehlt – zuerst: deploy/cmx.sh pocket-setup" >&2
    else echo "Secret secrets/oidc_client_secret fehlt oder ist leer." >&2; fi
    exit 1
  fi
}

case "${1:-}" in
  release)
    load_env
    release_mode || { echo "release nur im Release-Betrieb (CMX_REGISTRY und CMX_VERSION in deploy/.env)." >&2; exit 1; }
    new="${2:?Version angeben, z. B.: deploy/cmx.sh release 1.2.0}"; new="${new#v}"
    [[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Ungültige Version: $new" >&2; exit 1; }
    src="$(mktemp -d)"; trap 'rm -rf "$src"' EXIT
    echo "Stand v$new holen …"
    git clone -q --depth 1 --branch "v$new" "${CMX_GIT_URL:-https://github.com/reinhardjung/cmx-one.git}" "$src" 2>/dev/null \
      || { echo "Tag v$new nicht gefunden – abgebrochen, nichts verändert." >&2; exit 1; }
    pv="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$src/package.json")"
    [[ "$pv" == "$new" ]] || { echo "package.json hat Version $pv, nicht $new – abgebrochen." >&2; exit 1; }
    imgs=(app web); if [[ "${CMX_KOPIA:-0}" == "1" ]]; then imgs+=(backup); fi
    for t in "${imgs[@]}"; do
      echo "Abbild $t bauen …"
      docker build -q --target "$t" -f "$src/deploy/Dockerfile" -t "${CMX_REGISTRY}$t:$new" "$src" >/dev/null \
        || { echo "Bauen von $t fehlgeschlagen – abgebrochen, nichts verändert." >&2; exit 1; }
    done
    # Betriebsskript der neuen Version übernehmen – nur wenn es selbst schon „release“ kennt (ältere Tags nicht)
    if grep -q '^  release)' "$src/deploy/cmx.sh"; then
      cp "$src/deploy/cmx.sh" "$PWD/cmx.sh.next" && chmod +x "$PWD/cmx.sh.next" && platte "$PWD/cmx.sh.next" && mv "$PWD/cmx.sh.next" "$PWD/cmx.sh"
    fi
    rm -rf "$src"; trap - EXIT
    exec bash "$PWD/cmx.sh" update "$new"
    ;;
  init)
    umask 077
    mkdir -p secrets
    if [[ ! -s secrets/db_password ]]; then
      openssl rand -hex 32 > secrets/db_password
      echo "secrets/db_password erzeugt"
    fi
    printf 'postgres://cmx:%s@db:5432/cmx' "$(cat secrets/db_password)" > secrets/database_url
    if [[ ! -s secrets/instance_key ]]; then
      openssl rand -base64 32 > secrets/instance_key
      echo "secrets/instance_key erzeugt – zusätzlich ausserhalb des Servers sichern (ohne ihn sind Tresor und Zugangsdaten nicht lesbar)."
    fi
    if [[ ! -s secrets/pocketid_encryption_key ]]; then
      openssl rand -base64 32 > secrets/pocketid_encryption_key
    fi
    if [[ ! -f .env ]]; then cp .env.example .env; echo "deploy/.env aus Vorlage angelegt – Werte prüfen (Adresse, Pocket ID)."; fi
    load_env
    if [[ ! -s secrets/oidc_client_secret ]]; then
      if [[ -n "${CMX_OIDC_CLIENT_SECRET:-}" ]]; then printf '%s' "$CMX_OIDC_CLIENT_SECRET" > secrets/oidc_client_secret
      elif [[ "${CMX_POCKETID:-0}" == "1" ]]; then : > secrets/oidc_client_secret; echo "Pocket ID im Stack: Client-Secret folgt mit deploy/cmx.sh pocket-setup"
      else
        read -rsp "Pocket-ID Client-Secret: " s; echo
        printf '%s' "$s" > secrets/oidc_client_secret
      fi
    fi
    chmod 600 secrets/* .env
    # Pocket ID 3 läuft als Benutzer 65532 (v2 als 1000): Schlüssel lesbar, secrets/ bleibt 0700
    if [[ -f secrets/pocketid_encryption_key ]]; then chmod 644 secrets/pocketid_encryption_key; fi
    ;;
  up)
    need_env; load_env
    docker_ok || exit 1
    # Termix: leere Connector-Datei bis termix-setup (= Terminal nicht eingerichtet)
    if [[ "${CMX_TERMIX:-0}" == "1" && ! -e secrets/termix.json ]]; then (umask 077; : > secrets/termix.json); fi
    if [[ -n "${CMX_PROXY_NETWORK:-}" ]] && ! docker network inspect "$CMX_PROXY_NETWORK" >/dev/null 2>&1; then
      docker network create "$CMX_PROXY_NETWORK" >/dev/null
      echo "Docker-Netz $CMX_PROXY_NETWORK angelegt – den Proxy-Container damit verbinden."
    fi
    record_images
    if release_mode; then
      vpn_enable || true
      runner_enable || true
      sites_enable || true
      stats_enable || true
      virus_enable || true
      "$0" pull-images || true
      # Vorbereitung der Zusatzdienste für die Version, die gleich startet (z. B. Pocket ID 3: Datenbesitzer 65532)
      [[ -f update-services.py ]] && { python3 update-services.py prestart || echo "WARNUNG: Vorbereitung der Zusatzdienste unvollständig." >&2; }
      up_rc=0; start_all || up_rc=1
      update_service
      hostsec_service
      crowdsec_ensure || true
      haertung_ensure || true
      bash services/own-server.sh || true   # eigener Server: IP, Betriebssystem, SSH-Keys (wenn leer)
      retire_screentinker || true
      newsletter_no_pkce || true
      fleet_reader || true
      fleet_revoke || true
      termix_plugin_sync || true
      termix_plugin_ensure || true
      newsletter_no_stalwart || true
      vpn_finish || true
      templates_finish || true
      runner_finish || true
      stats_finish || true   # vor tool_groups: Adresse beim Client der Schranke
      virus_mail || true
      tool_groups || true
      hosting_agents || true   # nach vpn_finish: legt den NetBird-Einrichtungsschlüssel der Hosting-Server erst an
      # Wazuh 5: Reste von 4.x entfernen, Agent, Lesezugänge, Alarm-Abfrage (wie services/setup.sh)
      if wazuh_on && [[ -f services/wazuh/finish.sh ]]; then bash services/wazuh/finish.sh </dev/null || echo "WARNUNG: Wazuh 5 nicht vollständig eingerichtet (sudo services/setup.sh)." >&2; fi
    else
      CMX_TAG="$(version)" compose up -d --build
    fi
    compose ps
    [[ "${up_rc:-0}" == 0 ]] || exit 1
    ;;
  update)
    # Zuerst ein unterbrochenes Update aufräumen; danach mit dem cmx.sh, das dann gilt, neu beginnen
    if [[ -e "$VOR/schritt" && "${CMX_AUFGERAEUMT:-}" != 1 ]]; then
      update_aufraeumen || { echo "Das unterbrochene Update liess sich nicht aufräumen – abgebrochen." >&2; exit 1; }
      export CMX_AUFGERAEUMT=1
      exec bash "$PWD/cmx.sh" "$@"
    fi
    load_env
    release_mode || { echo "update nur im Release-Betrieb (CMX_REGISTRY und CMX_VERSION in deploy/.env). Sonst: git pull && deploy/cmx.sh up" >&2; exit 1; }
    need_env
    new="${2:?Version angeben, z. B.: deploy/cmx.sh update 1.2.0}"; new="${new#v}"
    [[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Ungültige Version: $new (erwartet z. B. 1.2.0)" >&2; exit 1; }
    old="$CMX_VERSION"
    [[ "$new" != "$old" ]] || { echo "Version $new läuft bereits."; exit 0; }
    # Zurück auf eine ältere Version: nur nach ausdrücklicher Wahl. Neuere Versionen haben die Datenbank erweitert; die
    # ältere kennt diese Erweiterungen nicht. Entweder nur das Programm zurück (Daten bleiben) oder Programm und Daten
    # auf eine Sicherung, die unter dieser älteren Version entstanden ist (Änderungen seither gehen verloren).
    # Ohne Rückfrage: CMX_YES=1 (nur Programm) bzw. CMX_YES=1 CMX_DOWNGRADE_DATA=1 (mit Daten).
    data_bak=''
    if [[ "$(printf '%s\n%s\n' "$old" "$new" | sort -V | head -1)" == "$new" ]]; then
      found=''
      for f in $(ls -1t "${CMX_BACKUP_DIR:-./backups}"/cmx-*.tar.gz 2>/dev/null); do
        [[ "$(tar -xzOf "$f" ./VERSION 2>/dev/null)" == "$new" ]] && { found="$f"; break; }
      done
      echo "Zurück von Version $old auf die ältere Version $new."
      echo "  [1] Nur das Programm zurück – alle Daten bleiben. Meist problemlos; was neuere Versionen an der"
      echo "      Datenbank ergänzt haben, kennt $new nicht (diese Felder bleiben unbenutzt)."
      if [[ -n "$found" ]]; then
        echo "  [2] Programm UND Daten zurück auf die Sicherung von Version $new: $(basename "$found")"
        echo "      Alles, was seither in CMX One erfasst wurde, geht verloren."
      else
        echo "  [2] (nicht möglich: keine Sicherung von Version $new in ${CMX_BACKUP_DIR:-./backups})"
      fi
      echo "  [q] Abbrechen"
      if [[ "${CMX_YES:-0}" == "1" ]]; then choice=1; [[ "${CMX_DOWNGRADE_DATA:-0}" == "1" ]] && choice=2
      elif [[ -r /dev/tty ]]; then read -rp "Auswahl (1/2/q): " choice </dev/tty
      else echo "Keine Eingabe möglich – mit CMX_YES=1 (nur Programm) bzw. CMX_YES=1 CMX_DOWNGRADE_DATA=1 aufrufen." >&2; exit 1; fi
      case "$choice" in
        1) ;;
        2) [[ -n "$found" ]] || { echo "Keine Sicherung von Version $new vorhanden – abgebrochen, nichts verändert." >&2; exit 1; }
           data_bak="$found"; [[ "$data_bak" = /* ]] || data_bak="$PWD/${data_bak#./}" ;;
        *) echo "Abgebrochen, nichts verändert."; exit 0 ;;
      esac
    fi
    backup_lock
    # 1. Abbilder zuerst laden – fehlt die Version in der Registry, ist noch nichts verändert
    imgs=(app web); if [[ "${CMX_KOPIA:-0}" == "1" ]]; then imgs+=(backup); fi
    echo "1/4 Abbilder von Version $new laden …"
    [[ -f services/ipv4-only.sh ]] && bash services/ipv4-only.sh | sed 's/^/    /' || true   # nie über IPv6 laden (24.12.2026)
    # Lokal gebaute Abbilder (deploy/cmx.sh build, ohne Pipeline) werden direkt verwendet
    for i in "${imgs[@]}"; do docker image inspect "${CMX_REGISTRY}$i:$new" >/dev/null 2>&1 || pull_image "${CMX_REGISTRY}$i:$new" || { echo "Abbild ${CMX_REGISTRY}$i:$new nicht ladbar – abgebrochen, nichts verändert." >&2; exit 1; }; done
    # 2. Sicherung des laufenden Stands (inkl. Export der Zusatzdienste, dauert einige Minuten)
    echo "2/4 Sicherung von Version $old (einige Minuten) …"
    bak="$(bash "$PWD/cmx.sh" backup | sed -n 's/^Sicherung: \(.*\) (.*)$/\1/p')"
    [[ -n "$bak" && -f "$bak" ]] || { echo "Sicherung fehlgeschlagen – abgebrochen, nichts verändert." >&2; exit 1; }
    [[ "$bak" = /* ]] || bak="$PWD/${bak#./}"
    echo "    $bak"
    # 2b. mit Daten zurück: Daten der älteren Sicherung einspielen, App bleibt aus bis die ältere Version startet
    #     (die neuere App würde sonst ihre Datenbank-Erweiterungen sofort wieder anwenden)
    if [[ -n "$data_bak" ]]; then
      echo "    Daten aus $(basename "$data_bak") einspielen …"
      CMX_YES=1 CMX_RESTORE_NO_START=1 bash "$PWD/cmx.sh" restore "$data_bak" \
        || { echo "Einspielen fehlgeschlagen – Stand von $old zurück: deploy/cmx.sh restore $bak" >&2; exit 1; }
    fi
    # 3. Betriebsdateien und Version umstellen, dann mit dem cmx.sh der Zielversion weitermachen
    echo "3/4 Betriebsdateien von Version $new …"
    fetch_deploy "$new" "$old" "$bak" || { echo "Abgebrochen, Version $old läuft weiter." >&2; [[ -n "$data_bak" ]] && echo "Daten wurden schon ersetzt – zurück: deploy/cmx.sh restore $bak" >&2; exit 1; }
    echo "4/4 Version $new starten …"
    set_env CMX_VERSION "$new"
    grep -q '^virus_enable()' cmx.sh || virus_weg   # ältere Version ohne Virenschutz (services/clamav bleibt beim Entpacken liegen)
    # Eine ältere Zielversion kennt „schritt“ nicht und würde ihn liegen lassen
    grep -q '^update_aufraeumen()' cmx.sh || schritt_fertig
    exec bash "$PWD/cmx.sh" _finish-update "$old" "$new" "$bak"
    ;;
  update-run)
    load_env
    update_dirs
    req=update/inbox/request
    [[ -e "$req" || -L "$req" ]] || exit 0
    # Auftrag kommt aus dem App-Container: nur eine reguläre Datei, eine Zeile, streng geprüft, Inhalt nie ausgeben.
    #   X.Y.Z | cmx X.Y.Z        CMX One auf Version X.Y.Z
    #   svc <dienst> <tag>       Zusatzdienst auf Version <tag> („tested“ = mit CMX One getestete Version)
    #   pakete <liste> <ki> [an|aus]  Pakete ein- und ausschalten: Liste mit Komma oder „alles“, KI „gross“ oder „klein“, Virenschutz
    #   vpn notzugang <ip|zu>    Notzugang 30 Minuten öffnen oder schliessen (Regel 181)
    #   vpn beitreten | vpn zurueck  gemeinsames VPN; der Beitrittscode liegt daneben in update/inbox/vpn-code
    #   restore <dienst>         Zusatzdienst: Programm und Daten auf den Stand vor dem letzten Update
    line=''
    if [[ -f "$req" && ! -L "$req" ]]; then line="$(head -c 120 "$req" | head -n 1 | tr -d '\r')"; fi
    rm -f "$req"
    read -r w1 w2 w3 w4 <<<"$line" || true
    now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
    put_state() { local t; t="$(mktemp update/.state.XXXXXX)"; printf '%s\n' "$@" > "$t"; chmod 644 "$t"; mv -f "$t" update/state; }
    log=update/update.log
    rm -f "$log" update/.result
    started="$(now)"
    semver='^[0-9]+\.[0-9]+\.[0-9]+$'; key='^[a-z0-9-]{1,32}$'; tag='^([A-Za-z0-9][A-Za-z0-9._-]{0,63}|@sha256:[0-9a-f]{64})$'
    target=''; action=''; v=''
    if [[ -z "${w2:-}" && "${w1:-}" =~ $semver ]]; then target=cmx; action=update; v="$w1"
    elif [[ "${w1:-}" == cmx && "${w2:-}" =~ $semver && -z "${w3:-}" ]]; then target=cmx; action=update; v="$w2"
    elif [[ "${w1:-}" == svc && "${w2:-}" =~ $key && "${w3:-}" =~ $tag && -z "${w4:-}" ]]; then target="$w2"; action=update; v="$w3"
    elif [[ "${w1:-}" == pakete && "${w2:-}" =~ ^[a-z]{3,10}(,[a-z]{3,10}){0,8}$ && "${w3:-}" =~ ^(gross|klein)$ && "${w4:-}" =~ ^(an|aus)?$ ]]; then target=pakete; action=update
    elif [[ "${w1:-}" == restore && "${w2:-}" =~ $key && -z "${w3:-}" ]]; then target="$w2"; action=restore
    elif [[ "${w1:-}" == vpn && "${w2:-}" == notzugang && "${w3:-}" =~ ^(zu|[0-9.]{7,15})$ && -z "${w4:-}" ]]; then target=vpn; action=update
    elif [[ "${w1:-}" == vpn && "${w2:-}" =~ ^(beitreten|zurueck)$ && -z "${w3:-}" ]]; then target=vpn; action=update
    fi
    # Beitrittscode (Geheimnis) sofort aus dem Eingang nehmen, auch bei ungültigem Auftrag; nur eine reguläre Datei
    vpn_code=''
    if [[ -f update/inbox/vpn-code && ! -L update/inbox/vpn-code ]]; then (umask 077; mkdir -p secrets; head -c 2100 update/inbox/vpn-code > secrets/.vpn-code); vpn_code=secrets/.vpn-code; fi
    rm -f update/inbox/vpn-code
    if [[ -z "$target" ]]; then
      echo "Ungültiger Update-Auftrag – nichts verändert." > "$log"; chmod 644 "$log"
      put_state state=failed target= action= version= from= "started=$started" "finished=$(now)" exit=2
      exit 0
    fi
    from=''; [[ "$target" == cmx ]] && from="$(version)"
    put_state state=running "target=$target" "action=$action" "version=$v" "from=$from" "started=$started"
    : > "$log"; chmod 644 "$log"
    rc=0
    if [[ "$target" == cmx ]]; then
      echo "Update von $from auf $v, ausgelöst in CMX One ($started)" >> "$log"
      # Ältere Version: nur das Programm zurück (CMX_YES=1), Daten bleiben; mit Daten nur auf der Kommandozeile
      CMX_YES=1 bash "$PWD/cmx.sh" update "$v" >> "$log" 2>&1 </dev/null || rc=$?
    elif [[ "$target" == vpn ]]; then
      if [[ "$w2" == notzugang ]]; then bash "$PWD/cmx.sh" vpn-notzugang "$w3" >> "$log" 2>&1 </dev/null || rc=$?
      else bash services/vpn/wechsel.sh "$w2" $vpn_code >> "$log" 2>&1 </dev/null || rc=$?; fi
    elif [[ "$target" == pakete ]]; then
      bash "$PWD/cmx.sh" pakete "$w2" "$w3" "${w4:-}" >> "$log" 2>&1 </dev/null || rc=$?
    elif [[ "$action" == restore ]]; then
      python3 update-services.py restore "$target" >> "$log" 2>&1 </dev/null || rc=$?
    else
      python3 update-services.py apply "$target" "$v" >> "$log" 2>&1 </dev/null || rc=$?
    fi
    rm -f secrets/.vpn-code
    if [[ $rc -ne 0 ]]; then st=failed; elif [[ -f update/.result ]] && [[ "$(cat update/.result)" == watching ]]; then st=watching; else st=succeeded; fi
    put_state "state=$st" "target=$target" "action=$action" "version=$v" "from=$from" "started=$started" "finished=$(now)" "exit=$rc"
    exit 0
    ;;
  # Pakete ein- und ausschalten (Regel 136), ausgelöst unter System → Pakete: pakete <liste|alles> <gross|klein> [an|aus]
  pakete)
    load_env; need_env
    release_mode || { echo "Pakete lassen sich nur im Release-Betrieb umschalten." >&2; exit 1; }
    neu="$(pakete_norm "${2:?Pakete angeben, z. B.: deploy/cmx.sh pakete business,mail gross}")" || { echo "Unbekanntes Paket in „$2“ – nichts verändert." >&2; exit 1; }
    ki="${3:-${CMX_KI:-}}"; [[ "$ki" =~ ^(gross|klein)?$ ]] || { echo "KI: gross oder klein." >&2; exit 1; }
    virus="${4:-}"; alt_virus="${CMX_VIRUS:-}"; [[ "$virus" =~ ^(an|aus)?$ ]] || { echo "Virenschutz: an oder aus." >&2; exit 1; }
    base="${CMX_BASE_DOMAIN:?CMX_BASE_DOMAIN fehlt in deploy/.env}"
    ist() { echo "${CMX_SERVICES:-} $([[ "${CMX_TERMIX:-0}" != 1 ]] || echo termix) $([[ "${CMX_RUSTDESK:-0}" != 1 ]] || echo rustdesk)"; }
    alt=" $(ist) "; alt_pakete="${CMX_PACKAGES:-}"; alt_ki="${CMX_KI:-}"
    export CMX_PACKAGES="$neu"
    dienste=''
    # von Hand abgewählte Dienste (CMX_SERVICES_OFF) bleiben weg, ausser sie laufen schon
    for sv in $(pakete_dienste); do [[ " ${CMX_SERVICES_OFF:-} " == *" $sv "* && "$alt" != *" $sv "* ]] || dienste+="${dienste:+ }$sv"; done
    soll=" $dienste $(! pakete_termix || echo termix) $(! pakete_rustdesk || echo rustdesk) "
    dazu=''; weg=''
    for sv in $soll; do [[ "$alt" == *" $sv "* ]] || dazu+=" $sv"; done
    if [[ -n "$neu" ]]; then for sv in $alt; do [[ "$soll" == *" $sv "* ]] || weg+=" $sv"; done; fi
    # 1. Adressen der neuen Dienste prüfen – fehlt eine, ist noch nichts verändert
    ip="$(curl -4 -fsS --max-time 6 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"; fehlt=''
    for sv in $dazu; do for h in $(pakete_adressen "$sv"); do
      [[ "$(dns_a "${h%%:*}.$base")" == "$ip" ]] || fehlt+=" ${h%%:*}.$base"
    done; done
    [[ -z "$fehlt" ]] || { echo "Diese Adressen zeigen nicht auf diesen Server ($ip):$fehlt"; echo "Beim Domain-Anbieter eintragen: *.$base → A → $ip, danach nochmals. Nichts verändert."; exit 1; }
    backup_lock
    if [[ -n "$weg$dazu" ]]; then
      echo "1/3 Sicherung (einige Minuten) …"
      # Mit den bisherigen Paketen: Die Sicherung soll gerade die Dienste enthalten, die gleich ausgehen
      CMX_PACKAGES="$alt_pakete" bash "$PWD/cmx.sh" backup | sed 's/^/    /' || { echo "Sicherung fehlgeschlagen – abgebrochen, nichts verändert." >&2; exit 1; }
    fi
    # Virenschutz: ein- oder ausschalten; die Signaturen (Volume) und gesperrte Dateien bleiben
    if [[ "$virus" == an ]]; then
      if [[ "${CMX_VIRUS:-}" != 1 ]]; then CMX_VIRUS=1 virus_enable || { echo "Der Virenschutz liess sich nicht laden – abgebrochen, nichts verändert." >&2; exit 1; }; fi
      set_env CMX_VIRUS 1; export CMX_VIRUS=1
    elif [[ "$virus" == aus ]]; then set_env CMX_VIRUS 0; export CMX_VIRUS=0; virus_weg; fi
    set_env CMX_PACKAGES "\"$neu\""
    set_env CMX_KI "$ki"; export CMX_KI="$ki"
    set_env CMX_SERVICES "\"$dienste\""
    if pakete_termix; then set_env CMX_TERMIX 1; else set_env CMX_TERMIX 0; fi
    if pakete_rustdesk; then set_env CMX_RUSTDESK 1; else set_env CMX_RUSTDESK 0; fi
    for sv in $soll; do case "$sv" in
      termix) set_env CMX_TERMIX_HOST "term.$base"; set_env CMX_TERMIX_SITE_ADDRESS "term.$base" ;;
      rustdesk) set_env CMX_RUSTDESK_HOST "remote.$base" ;;
    esac; done
    if [[ -n "$weg" ]]; then
      echo "2/3 Ausschalten:$weg (Daten bleiben erhalten) …"
      for sv in $weg; do
        pakete_aus "$sv" || echo "WARNUNG: $sv nicht vollständig angehalten." >&2
        case "$sv" in
          termix) ;;   # die Adresse bleibt: compose und VPN lesen sie auch ohne Termix
          rustdesk) if command -v ufw >/dev/null; then ufw delete allow 21115:21117/tcp >/dev/null 2>&1 || true; ufw delete allow 21116/udp >/dev/null 2>&1 || true; fi ;;
          *) pakete_env_weg "$sv" ;;
        esac
      done
    fi
    # Agenten auf diesem Server aus einer früheren Einrichtung wieder starten (setup.sh legt nur fehlende an)
    for sv in $dazu; do for u in $(pakete_units "$sv"); do systemctl enable --now "$u" >/dev/null 2>&1 || true; done; done
    rc=0; anlass="$dazu"
    # Dieselbe Auswahl nochmals = letzter Lauf war nicht vollständig: alles nochmals einrichten
    if [[ "$neu|$ki|${CMX_VIRUS:-}" == "$alt_pakete|$alt_ki|$alt_virus" ]]; then anlass=" $dienste"; fi
    if [[ -n "$weg$anlass" ]]; then
      echo "3/3 Einrichten:${dazu:- Menüs und Überwachung} …"
      # frisch aus .env: hier exportierte Werte des alten Stands würden sie überdecken
      env -i PATH="$PATH" HOME="${HOME:-/root}" LANG="${LANG:-C.UTF-8}" CMX_BACKUP_LOCKED=1 CMX_PAKETE_NEU="$anlass" bash services/setup.sh || rc=$?
      python3 update-services.py snapshot >/dev/null 2>&1 || true
    else
      if [[ "${CMX_OLLAMA:-0}" == "1" && -n "$(ki_modell)" && "$(ki_modell)" != "${CMX_AI_MODEL:-}" ]]; then
        echo "KI laden: $(ki_modell) …"
        ki_laden "$(ki_modell)" || { echo "Das Modell liess sich nicht laden, die bisherige KI bleibt in Betrieb." >&2; set_env CMX_KI "$alt_ki"; rc=1; }
      fi
      env -i PATH="$PATH" HOME="${HOME:-/root}" CMX_BACKUP_LOCKED=1 bash "$PWD/cmx.sh" compose up -d --no-build app $([[ "${CMX_VIRUS:-}" != 1 ]] || echo clamav) || rc=$?
    fi
    [[ -z "$virus" ]] || virus_mail
    [[ $rc -eq 0 ]] || { echo "Nicht alles liess sich einrichten, siehe oben. Unter System → Pakete nochmals auslösen." >&2; exit "$rc"; }
    echo "Fertig: ${neu:-alles}."
    ;;
  # Virenschutz einrichten, falls noch nicht entschieden und der Server gross genug ist (services/setup.sh, wenn alles läuft)
  virus)
    load_env; need_env
    virus_enable || true
    if [[ "${CMX_VIRUS:-}" == 1 && "${CMX_VIRUS_FEHLT:-0}" != 1 ]]; then CMX_TAG="$(version)" compose up -d --no-build clamav app; fi
    virus_mail
    ;;
  # Überwachung nach Dienst-Updates (Fallback nach 1 Stunde) und Stand der Dienste für CMX One (cmx-update-watch.timer)
  update-watch)
    ende=0; [[ ! -e "$VOR/schritt" ]] || ende=1   # stellt cmx.sh und .env zurück, darum danach Schluss
    update_aufraeumen >> update/watch.log 2>&1 || true
    ((ende == 0)) || exit 0
    load_env
    update_dirs
    [[ -f services/ipv4-only.sh ]] && bash services/ipv4-only.sh >/dev/null || true   # nach einem Neustart kann IPv6 wieder an sein
    termix_plugin_ensure >> update/watch.log 2>&1 || true
    [[ -f update-catalog.json ]] || exit 0
    python3 update-services.py watch >> update/watch.log 2>&1 </dev/null || true
    tail -n 500 update/watch.log > update/watch.log.tmp 2>/dev/null && mv -f update/watch.log.tmp update/watch.log; chmod 644 update/watch.log 2>/dev/null || true
    ;;
  record-images) load_env; record_images ;;
  _finish-update)
    load_env; need_env
    old="${2:?}"; new="${3:?}"; bak="${4:?}"
    platte   # beim Update von einer Version ohne diesen Schutz liegen die neuen Dateien noch nicht fest auf der Platte
    # Kopie eines anderen, älteren Updates nie verwenden
    [[ "$(schritt_wert alt) $(schritt_wert neu)" == "$old $new" ]] || rm -rf "$VOR"
    schritt start "$old" "$new" "$bak"
    [[ -f services/ipv4-only.sh ]] && bash services/ipv4-only.sh | sed 's/^/    /' || true   # auch beim Update von einer älteren Version
    # Zusatzdienste auf die mit $new getesteten Versionen (Release = getestetes Paket): überholte Handwahl entfernen,
    # Dienste mit neuer Version anhalten und ihre Daten sichern; der Start folgt unten zusammen mit CMX One
    svc_ok=1
    docker_ok || svc_ok=0
    vpn_enable || true
    runner_enable || true
    sites_enable || true
    stats_enable || true
    virus_enable || true
    # Wazuh 5 (ab 1.0.28): Zertifikate und Zugänge müssen vor dem Start da sein (sonst startet Wazuh nicht)
    if wazuh_on && [[ -f services/wazuh/prepare.sh ]]; then
      bash services/wazuh/prepare.sh </dev/null || { echo "Wazuh 5: Vorbereitung fehlgeschlagen." >&2; svc_ok=0; }
    fi
    if [[ $svc_ok == 1 && -f update-catalog.json && -f update-services.py ]]; then
      echo "    Zusatzdienste auf die getesteten Versionen von $new …"
      update_dirs
      python3 update-services.py align && python3 update-services.py prepare || svc_ok=0
      # .env neu lesen (align kann Zeilen entfernt haben; exportierte Werte würden sie sonst überdecken)
      unset $(compgen -v | grep -E '^CMX_[A-Z0-9_]+_IMAGE$') 2>/dev/null || true
      load_env
    fi
    record_images
    # Vorbereitung vor dem Start (Katalog „prestart“, z. B. Pocket ID 3: Datenbesitzer 65532)
    if [[ $svc_ok == 1 && -f update-services.py ]]; then
      python3 update-services.py prestart || svc_ok=0
    fi
    if [[ $svc_ok == 1 ]] && compose up -d --no-build --wait; then
      schritt nacharbeit "$old" "$new" "$bak"
      compose ps
      [[ -f update-services.py ]] && { python3 update-services.py settle || true; }
      update_service
      hostsec_service
      crowdsec_ensure || true
      haertung_ensure || true
      bash services/own-server.sh || true   # eigener Server: IP, Betriebssystem, SSH-Keys (wenn leer)
      retire_screentinker || true
      newsletter_no_pkce || true
      fleet_reader || true
      fleet_revoke || true
      termix_plugin_sync || true
      termix_plugin_ensure || true
      newsletter_no_stalwart || true
      vpn_finish || true
      templates_finish || true
      runner_finish || true
      stats_finish || true   # vor tool_groups: Adresse beim Client der Schranke
      virus_mail || true
      tool_groups || true
      hosting_agents || true   # nach vpn_finish: legt den NetBird-Einrichtungsschlüssel der Hosting-Server erst an
      # Wazuh 5: Reste von 4.x entfernen, Agent, Lesezugänge, Alarm-Abfrage (wie services/setup.sh)
      if wazuh_on && [[ -f services/wazuh/finish.sh ]]; then bash services/wazuh/finish.sh </dev/null || echo "WARNUNG: Wazuh 5 nicht vollständig eingerichtet (sudo services/setup.sh)." >&2; fi
      images_tidy "$new" "$old" || true
      schritt_fertig
      echo "Update von $old auf $new abgeschlossen. Sicherung von vorher: $bak"
    else
      echo "Version $new startet nicht sauber – zurück auf $old." >&2
      virus_weg   # die ältere Version kennt den Dienst nicht unbedingt; sonst startet er dort neu
      # Daten der vorbereiteten Zusatzdienste zurück; ihre alten Versionen kommen mit den Betriebsdateien von $old
      [[ -f update-services.py ]] && { python3 update-services.py unprepare || echo "WARNUNG: Daten der Zusatzdienste nicht vollständig zurück." >&2; }
      vor_update_zurueck || fetch_deploy "$old" || echo "WARNUNG: Betriebsdateien von $old nicht wiederhergestellt." >&2
      set_env CMX_VERSION "$old"
      schritt_fertig
      exec bash "$PWD/cmx.sh" _rollback "$old" "$bak"
    fi
    ;;
  _rollback)
    load_env; need_env
    compose up -d --no-build --wait || true
    compose ps
    echo "Zurück auf Version ${2:?}. Hat die neue Version die Datenbank schon umgestellt, Sicherung zurückspielen:" >&2
    echo "  deploy/cmx.sh restore ${3:?}" >&2
    exit 1
    ;;
  pull-images)
    load_env
    out=.cmx-missing-images; par="${CMX_PULL_PARALLEL:-3}"
    tmp="$(mktemp -d)"; trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$tmp"; exit 130' INT TERM
    # nur Abbilder aus einer Registry; selbst gebaute (build:) entstehen beim Start
    list="$(CMX_TAG="$(version)" compose config --format json | python3 -c 'import json,sys
for n,s in json.load(sys.stdin)["services"].items():
    if s.get("image") and not s.get("build"): print(n, s["image"])')"
    pull_one() {
      local img="$1" i
      for i in 1 2 3 4 5; do
        docker pull -q "$img" >/dev/null 2>&1 && return 0
        ((i < 5)) && { echo "  … $img: Versuch $i gescheitert, neuer Versuch in $((i * ${CMX_PULL_PAUSE:-5})) s"; sleep $((i * ${CMX_PULL_PAUSE:-5})); }
      done
      # Laden dauerhaft gescheitert: eine schon vorhandene Fassung genügt (bestehende Installation)
      docker image inspect "$img" >/dev/null 2>&1 && { echo "  ! $img nicht aktualisiert, vorhandene Fassung bleibt"; return 0; }
      return 1
    }
    n=0; total=0
    while read -r svc img; do
      [[ -n "$img" ]] || continue
      total=$((total + 1))
      ( if pull_one "$img"; then :; else echo "$svc $img" > "$tmp/$svc"; fi ) &
      n=$((n + 1)); if ((n >= par)); then wait; n=0; fi   # in Gruppen zu $par Abbildern
    done <<< "$list"
    wait
    cat "$tmp"/* 2>/dev/null | sort > "$out" || true; rm -rf "$tmp"; trap - INT TERM
    miss="$(wc -l < "$out" | tr -d ' ')"
    if ((miss)); then
      echo "✗ Abbilder: $((total - miss)) von $total geladen, $miss fehlen:"; sed 's/^/    /' "$out"; exit 1
    fi
    echo "✓ Abbilder: alle $total geladen"
    ;;
  down) load_env; compose down ;;
  status)
    load_env
    echo "Version: $(version)$(release_mode && echo " (Release-Abbilder aus ${CMX_REGISTRY})")"
    compose ps
    curl -fsS "http://${CMX_BIND:-127.0.0.1}:${CMX_HTTP_PORT:-8088}/api/v1/health" && echo || echo "Gesundheitsprüfung über Web fehlgeschlagen" >&2
    ;;
  logs) load_env; shift; compose logs -f --tail=200 "$@" ;;
  # Prüft eine Installation von aussen nach innen: DNS, HTTPS, Container, Einrichtung der Dienste. Ändert nichts.
  doctor)
    load_env
    g=$'\e[32m'; r=$'\e[31m'; y=$'\e[33m'; o=$'\e[0m'; [[ -t 1 ]] || { g=''; r=''; y=''; o=''; }
    bad=0
    pass() { echo "  ${g}✓${o} $*"; }
    fail() { echo "  ${r}✗${o} $*"; bad=$((bad + 1)); }
    hint() { echo "      ${y}→${o} $*"; }
    base="${CMX_BASE_DOMAIN:-}"
    [[ -n "$base" ]] || { echo "CMX_BASE_DOMAIN fehlt in deploy/.env" >&2; exit 1; }
    ip="$(curl -4 -fsS --max-time 6 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
    echo "CMX One $(version) · $base · Server $ip"
    echo; echo "Anwendung"
    # mit TLS (Caddy auf 443) über die öffentliche Adresse, sonst über den lokalen Port
    # Direkt nach der Einrichtung startet die App gerade neu: bis zu einer Minute nachfragen statt Fehlalarm
    for ((i = 0; i < 12; i++)); do
      gesund=0
      if curl -fsS -o /dev/null -m 10 "https://${CMX_PUBLIC_HOST:-one.$base}/api/v1/health" 2>/dev/null || curl -fsS -o /dev/null -m 5 "http://${CMX_BIND:-127.0.0.1}:${CMX_HTTP_PORT:-8088}/api/v1/health" 2>/dev/null; then gesund=1; break; fi
      sleep 5
    done
    if ((gesund)); then pass "Gesundheitsprüfung"; else fail "Gesundheitsprüfung"; hint "sudo $PWD/cmx.sh logs app"; fi
    stopped="$(compose ps -a --format '{{.Service}} {{.State}}' 2>/dev/null | awk '$2 != "running" {print $1" ("$2")"}')"
    if [[ -z "$stopped" ]]; then pass "Alle Container laufen"; else
      fail "Container nicht aktiv: $(echo "$stopped" | tr '\n' ' ')"
      # startet ein Container ständig neu, fehlt ihm meist etwas aus der Einrichtung – „up“ allein ändert daran nichts
      if [[ "$stopped" == *"(restarting)"* && -n "${CMX_SERVICES:-}" ]]; then hint "cd $PWD && sudo services/setup.sh"; else hint "sudo $PWD/cmx.sh up"; fi
    fi
    echo; echo "DNS und HTTPS"
    hosts="one login"
    # Bei gewählten Paketen gilt nur, was dazugehört; alles andere ist kein Mangel (Regel 136)
    soll=''; [[ -z "${CMX_PACKAGES:-}" ]] || soll=" $(pakete_dienste) "
    [[ "${CMX_TERMIX:-0}" == "1" ]] && hosts+=" term"
    for sv in ${CMX_SERVICES:-}; do case "$sv" in uptime|beszel|fleet|meet|video|display|git|shop|help|karte|portal|forms|stats|vpn) hosts+=" $sv";; mail) hosts+=" mail webmail";; newsletter) hosts+=" news";; patchmon) hosts+=" patch";; wazuh) hosts+=" secure";; esac; done
    # Gemeinsames VPN (Regel 181): vpn.<Domain> dieses Servers gibt es dann nicht mehr
    [[ -z "${CMX_VPN_SERVER:-}" || "${CMX_VPN_FEST:-0}" != 1 ]] || hosts="${hosts/ vpn/}"
    dns_missing=0; https_bad=0
    web_c="$(compose ps -q web 2>/dev/null | head -1 || true)"
    web_ready=$(($(date -d "$(docker inspect -f '{{.State.StartedAt}}' "$web_c" 2>/dev/null)" +%s 2>/dev/null || echo 0) + 240))
    for h in $hosts; do
      a="$(dns_a "$h.$base")"
      if [[ "$a" != "$ip" ]]; then fail "$h.$base zeigt ${a:-nirgends hin} (erwartet $ip)"; dns_missing=1; continue; fi
      code="$(site_code "$h.$base" "$ip")"
      # Kurz nach dem (Neu-)Start holt Caddy die Zertifikate und die Dienste fahren hoch: bis 4 Minuten danach nochmals fragen
      while ! site_ok "$h" "$code" && (($(date +%s) < web_ready)); do sleep 5; code="$(site_code "$h.$base" "$ip")"; done
      if site_ok "$h" "$code"; then pass "$h.$base (HTTPS $code)"; else fail "$h.$base antwortet nicht richtig (HTTPS ${code:-–})"; https_bad=1; fi
    done
    if [[ -z "${CMX_SERVICES:-}" ]]; then
      for h in $(if [[ -n "$soll" ]]; then echo karte; else echo uptime git meet; fi); do a="$(dns_a "$h.$base")"; [[ "$a" == "$ip" ]] || { fail "$h.$base zeigt ${a:-nirgends hin} (für die Zusatzdienste nötig)"; dns_missing=1; }; done
    fi
    ((dns_missing)) && hint "Beim Domain-Anbieter eintragen: *.$base → A → $ip"
    ((https_bad && !dns_missing)) && hint "DNS stimmt, Zertifikat fehlt noch: sudo $PWD/cmx.sh compose restart web, 2 Minuten warten, dann erneut doctor"
    echo; echo "Dienste (Container)"
    # je Zusatzdienst: nicht eingerichtet, Abbild fehlt, Container gestoppt, ungesund oder OK – mit passendem Befehl
    cfg="$(compose config --format json 2>/dev/null || echo '{}')"
    if [[ "${CMX_VIRUS:-}" == 1 ]]; then
      if docker ps --filter label=com.docker.compose.project=cmx-one --filter label=com.docker.compose.service=clamav --format '{{.Names}}' | grep -q .; then echo "  ✓ clamav (Virenschutz)"
      else echo "  ✗ clamav (Virenschutz) läuft nicht"; hint "sudo $PWD/cmx.sh up"; fi
    else echo "  – clamav (Virenschutz) nicht eingeschaltet"; fi
    for sv in gate uptime beszel patchmon wazuh fleet meet video display mail newsletter git gitrunner vpn shop help karte portal forms stats; do
      [[ -f "services/$sv/compose.yaml" ]] || continue
      if [[ " ${CMX_SERVICES:-} " != *" $sv "* ]]; then
        [[ -z "$soll" || "$soll" == *" $sv "* ]] || continue
        echo "  – $sv nicht eingerichtet"; [[ " ${CMX_SERVICES_OFF:-} " == *" $sv "* ]] || hint "einrichten: cd $PWD && sudo services/setup.sh"; continue
      fi
      [[ "$sv" != vpn || -z "${CMX_VPN_SERVER:-}" || "${CMX_VPN_FEST:-0}" != 1 ]] || { echo "  ✓ vpn läuft auf dem gemeinsamen VPN-Server ($CMX_VPN_SERVER)"; continue; }
      problem=""; cmd=""
      for unit in $(awk '/^services:/{f=1;next} /^[^ #]/{f=0} f && /^  [A-Za-z0-9_.-]+:/{u=$1;sub(/:.*/,"",u)} f && u && /^    image:/{print u; u=""}' "services/$sv/compose.yaml"); do
        img="$(printf '%s' "$cfg" | U="$unit" python3 -c 'import json,os,sys; print(json.load(sys.stdin).get("services",{}).get(os.environ["U"],{}).get("image",""))' 2>/dev/null)"
        c="$(docker ps -a --filter label=com.docker.compose.project=cmx-one --filter "label=com.docker.compose.service=$unit" --format '{{.Names}}' | head -1)"
        if [[ -n "$img" ]] && ! docker image inspect "$img" >/dev/null 2>&1; then problem="Abbild fehlt ($img)"; cmd="sudo $PWD/cmx.sh pull-images && sudo $PWD/cmx.sh up"; break; fi
        if [[ -z "$c" ]]; then problem="Container $unit fehlt"; cmd="cd $PWD && sudo services/setup.sh"; break; fi
        st="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c")"
        case "$st" in
          "running unhealthy"*) problem="$unit ungesund"; cmd="sudo $PWD/cmx.sh logs $unit"; break ;;
          running*) ;;
          restarting*) problem="$unit startet ständig neu"; cmd="cd $PWD && sudo services/setup.sh   (Ursache: sudo $PWD/cmx.sh logs $unit)"; break ;;
          *) problem="$unit gestoppt (${st% *})"; cmd="sudo $PWD/cmx.sh up   (Ursache: sudo $PWD/cmx.sh logs $unit)"; break ;;
        esac
      done
      if [[ -z "$problem" ]]; then pass "$sv"; else fail "$sv: $problem"; hint "$cmd"; fi
    done
    echo; echo "Dienste eingerichtet"
    if [[ -z "${CMX_SERVICES:-}" ]]; then fail "Zusatzdienste noch nie eingerichtet"; hint "cd $PWD && sudo services/setup.sh"; fi
    chk() { if grep -q '[^[:space:]]' "secrets/$2" 2>/dev/null; then pass "$1"; else fail "$1 nicht eingerichtet"; hint "$3"; fi; }
    if [[ "${CMX_TERMIX:-0}" == "1" ]]; then
      chk "Termix-Anbindung (Connector)" termix.json "cd $PWD && sudo services/setup.sh"
      if [[ "${CMX_POCKETID:-0}" == "1" ]]; then
        if grep -q '^OIDC_CLIENT_SECRET=.' secrets/termix.env 2>/dev/null; then pass "Termix: Anmeldung über Pocket ID"; else fail "Termix: Anmeldung über Pocket ID fehlt"; hint "cd $PWD && sudo ./cmx.sh termix-setup"; fi
      fi
    fi
    [[ " ${CMX_SERVICES:-} " == *" gate "* ]] && chk "Schranke (Pocket ID für Uptime, Beszel, Wazuh, Frigate, Stalwart)" gate.env "cd $PWD && sudo services/setup.sh"
    [[ " ${CMX_SERVICES:-} " == *" git "* ]] && { chk "Forgejo (Websites/Repos)" forgejo_token "cd $PWD && sudo services/setup.sh"; chk "Forgejo-Auslieferung" forgejo_deploy_token "cd $PWD && sudo services/git/setup.sh"; }
    [[ " ${CMX_SERVICES:-} " == *" uptime "* ]] && chk "Uptime Kuma" kuma_api_key "cd $PWD && sudo services/setup.sh"
    if [[ " ${CMX_SERVICES:-} " == *" mail "* ]]; then
      chk "Stalwart 1.x (Mail)" stalwart_admin_user "cd $PWD && sudo bash services/mail/bootstrap.sh"
      chk "Webmail (Bulwark)" bulwark.env "cd $PWD && sudo services/setup.sh"
      chk "Postfach je Benutzer (${CMX_MAIL_ADDRESS_SCHEME:-vorname}@${CMX_BASE_DOMAIN:-…})" stalwart_provision.json "cd $PWD && sudo bash services/mail/bootstrap.sh && sudo ./cmx.sh up"
      if [[ -s secrets/stalwart013_admin_password && ! -e secrets/stalwart_migrated ]]; then fail "Postfächer aus Stalwart 0.13 noch nicht übernommen"; hint "cd $PWD && sudo python3 services/mail/stalwart.py migrate"; fi
    fi
    [[ " ${CMX_SERVICES:-} " == *" newsletter "* ]] && chk "Newsletter (Listmonk, Token für CMX)" listmonk_api_token "cd $PWD && sudo bash services/newsletter/bootstrap.sh"
    [[ " ${CMX_SERVICES:-} " == *" stats "* ]] && chk "Besucherstatistik (Umami, Schlüssel für CMX)" umami_api_key "sudo $PWD/cmx.sh up"
    [[ " ${CMX_SERVICES:-} " == *" fleet "* ]] && chk "FleetDM (Geräte pro Kunde, Token für CMX)" fleet_api_token "cd $PWD && sudo bash services/fleet/reader.sh && sudo ./cmx.sh up"
    [[ " ${CMX_SERVICES:-} " == *" beszel "* ]] && chk "Beszel (Agent dieses Servers)" beszel-agent.env "cd $PWD && sudo services/setup.sh"
    [[ " ${CMX_SERVICES:-} " == *" patchmon "* ]] && chk "PatchMon (Administrator, Anmeldung der Agenten)" patchmon_enroll "cd $PWD && sudo services/setup.sh"
    if [[ " ${CMX_SERVICES:-} " == *" meet "* ]]; then [[ -n "${CMX_MEET_URL:-}" ]] && pass "MiroTalk ($CMX_MEET_URL)" || { fail "MiroTalk-Adresse fehlt"; hint "cd $PWD && sudo services/setup.sh"; }; fi
    [[ -s secrets/oidc_client_secret ]] && pass "Pocket ID (Anmeldung CMX One)" || { fail "Pocket ID nicht eingerichtet"; hint "sudo $PWD/cmx.sh pocket-setup"; }
    echo
    if ((bad)); then echo "${r}$bad Punkt(e) offen.${o} Die Hinweise mit → der Reihe nach abarbeiten, dann erneut: deploy/cmx.sh doctor"; exit 1; fi
    echo "${g}Alles in Ordnung.${o}"
    ;;
  # Durchreichen an docker compose mit allen aktiven Dateien (z. B. für deploy/lab/lab.sh)
  compose) load_env; shift; compose "$@" ;;
  backup)
    backup_lock
    load_env
    dir="${CMX_BACKUP_DIR:-./backups}"
    mkdir -p "$dir"
    ts="$(date +%Y%m%d-%H%M%S)"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    compose exec -T db pg_dump -U cmx -d cmx --format=custom > "$tmp/db.dump"
    compose exec -T app tar -C /data -cf - storage > "$tmp/storage.tar"
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then
      # SQLite von Pocket ID konsistent sichern: Dienst kurz anhalten (wenige Sekunden)
      compose stop pocket-id >/dev/null
      tar_volume_out "$(pocket_volume)" > "$tmp/pocketid.tar" || { compose start pocket-id >/dev/null; exit 1; }
      compose start pocket-id >/dev/null
    fi
    # RustDesk: Serverschlüssel (id_ed25519) – ohne ihn müssten alle Clients den neuen öffentlichen Schlüssel erhalten
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then tar_volume_out "$(rustdesk_volume)" > "$tmp/rustdesk.tar"
    elif docker volume inspect cmx-one_rustdesk_data >/dev/null 2>&1; then tar_volume_out cmx-one_rustdesk_data > "$tmp/rustdesk.tar"; fi   # Paket Team ausgeschaltet
    version > "$tmp/VERSION"
    # Instanzschlüssel nur verschlüsselt für den Betreiber (age), nie im Klartext in der Sicherung
    [[ -s secrets/instance_key.age ]] && cp secrets/instance_key.age "$tmp/instance_key.age"
    # Zusatzdienste (deploy/services): frischer Export, sonst der letzte vorhandene
    if [[ -x services/export.sh ]]; then ( umask 077; mkdir -p backups; services/export.sh > backups/services-export.log 2>&1 ) || echo "WARNUNG: Export der Zusatzdienste fehlgeschlagen – letzter Export wird gesichert (Grund: deploy/backups/services-export.log)" >&2; fi
    [[ -d backups/services ]] && cp -a backups/services "$tmp/services"
    # Erst fertig schreiben, prüfen und auf die Platte bringen, dann benennen: Eine abgebrochene Sicherung sieht nie wie
    # eine gültige aus (29.12.2026: nach einem harten Neustart lag ein abgeschnittenes Archiv da)
    rm -f "$dir"/.cmx-*.teil
    teil="$dir/.cmx-$ts.teil"
    (umask 077; tar -C "$tmp" -czf "$teil" .) && tar -tzf "$teil" >/dev/null \
      || { rm -f "$teil"; echo "Sicherung nicht lesbar geschrieben (Platte voll?)." >&2; exit 1; }
    chmod 600 "$teil"; platte "$teil"
    mv "$teil" "$dir/cmx-$ts.tar.gz"; platte "$dir"
    find "$dir" -name 'cmx-*.tar.gz' -mtime "+${CMX_BACKUP_KEEP_DAYS:-14}" -delete
    echo "Sicherung: $dir/cmx-$ts.tar.gz ($(du -h "$dir/cmx-$ts.tar.gz" | cut -f1))"
    ;;
  restore)
    load_env
    # Datei von «cmx.sh backup» oder ein Verzeichnis mit einem Stand aus Kopia (database/, storage/, pocket-id/ …, install.sh)
    file="${2:?Sicherungsdatei angeben}"
    [[ "$file" = /* ]] || file="$OLDPWD/$file"
    [[ -f "$file" || -s "$file/database/cmx.dump" ]] || { echo "Datei nicht gefunden: $file" >&2; exit 1; }
    if [[ "${CMX_YES:-0}" != "1" ]]; then
      read -rp "Datenbank und Dateiablage werden mit '$file' überschrieben. Fortfahren? (ja/nein) " ok
      [[ "$ok" == "ja" ]] || exit 1
    fi
    if [[ -d "$file" ]]; then
      tmp="$file"
      teil() {  # teil <name> → Inhalt wie in der Sicherungsdatei
        case "$1" in
          db.dump) cat "$tmp/database/cmx.dump" ;;
          storage.tar) tar -C "$tmp" -cf - storage ;;
          pocketid.tar) tar -C "$tmp/pocket-id" --owner=65532 --group=65532 -cf - . ;;
          rustdesk.tar) tar -C "$tmp/rustdesk" -cf - . ;;
        esac
      }
      hat() { case "$1" in pocketid.tar) [[ -d "$tmp/pocket-id" ]] ;; rustdesk.tar) [[ -d "$tmp/rustdesk" ]] ;; esac; }
    else
      tmp="$(mktemp -d)"
      trap 'rm -rf "$tmp"' EXIT
      tar -C "$tmp" -xzf "$file"
      teil() { cat "$tmp/$1"; }
      hat() { [[ -f "$tmp/$1" ]]; }
    fi
    compose stop app
    compose exec -T db psql -U cmx -d postgres -c "DROP DATABASE IF EXISTS cmx WITH (FORCE);" -c "CREATE DATABASE cmx OWNER cmx;"
    compose exec -T db pg_restore -U cmx -d cmx --no-owner < <(teil db.dump)
    # Die Sicherung selbst steht darin als laufend und hielte alle weiteren auf (wie dropRestoredJobs im Sicherungsdienst)
    for t in backup_job backup_request; do compose exec -T db psql -q -U cmx -d cmx -c "DELETE FROM $t WHERE state IN ('queued','running')" </dev/null || true; done
    compose exec -T db psql -q -U cmx -d cmx -c "DELETE FROM site_restore WHERE state NOT IN ('succeeded','failed')" </dev/null 2>/dev/null || true
    compose run --rm --no-deps -T --entrypoint sh app -c 'rm -rf /data/storage/* && tar -C /data -xf -' < <(teil storage.tar)
    if hat pocketid.tar && [[ "${CMX_POCKETID:-0}" == "1" ]]; then
      compose stop pocket-id
      tar_volume_in "$(pocket_volume)" < <(teil pocketid.tar)
      compose start pocket-id
    fi
    if hat rustdesk.tar && [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then
      compose stop rustdesk-hbbs rustdesk-hbbr
      tar_volume_in "$(rustdesk_volume)" < <(teil rustdesk.tar)
      compose start rustdesk-hbbs rustdesk-hbbr
    fi
    # Zusatzdienste (deploy/services) aus dem mitgesicherten Export
    if [[ -f "$tmp/services/SHA256SUMS" && -x services/export.sh ]]; then services/export.sh restore "$tmp/services"; fi
    # CMX_RESTORE_NO_START=1: App bleibt aus (update auf eine ältere Version startet danach deren App)
    [[ "${CMX_RESTORE_NO_START:-0}" == "1" ]] || compose start app
    echo "Wiederhergestellt aus $file"
    ;;
  # Neuer Server aus einer Sicherung (nur von install.sh, Regel 183): .env und secrets/ liegen schon da. Nur die Datenbanken
  # starten, alles einspielen, erst danach startet «up» die Dienste – so richtet sich keiner frisch ein.
  restore-neu)
    need_env; load_env
    docker_ok || exit 1
    if [[ "${CMX_TERMIX:-0}" == "1" && ! -e secrets/termix.json ]]; then (umask 077; : > secrets/termix.json); fi
    if release_mode; then "$0" pull-images || true; fi
    alle=" $(compose config --services | tr '\n' ' ')"
    compose up --no-start --no-build || echo "WARNUNG: nicht alle Container angelegt, die übrigen folgen beim Start." >&2
    compose up -d --no-build --wait db
    # Zusatzdienste einzeln: Startet eine ihrer Datenbanken nicht, kommt CMX One samt den übrigen trotzdem zurück
    for s in patchmon:dump fleet:sql.gz umami:dump listmonk:dump; do
      if [[ "$alle" == *" ${s%%:*}-db "* && -f "$2/services/${s%%:*}.${s#*:}" ]]; then compose up -d --no-build --wait --wait-timeout 180 "${s%%:*}-db" || echo "WARNUNG: ${s%%:*}-db startet nicht." >&2; fi
    done
    CMX_YES=1 CMX_RESTORE_NO_START=1 bash "$PWD/cmx.sh" restore "${2:?Verzeichnis angeben}"
    ;;
  kopia-runs)
    load_env
    [[ "${CMX_KOPIA:-0}" == "1" ]] || { echo "Kopia ist aus: CMX_KOPIA=1 in deploy/.env setzen." >&2; exit 1; }
    compose run --rm --no-deps -T -e CMX_BACKUP_POINT_IN_TIME="${2:-}" backup node dist/backup-worker.js runs
    ;;
  kopia-restore)
    load_env
    [[ "${CMX_KOPIA:-0}" == "1" ]] || { echo "Kopia ist aus: CMX_KOPIA=1 in deploy/.env setzen." >&2; exit 1; }
    which="${2:?Lauf-ID oder latest angeben (Liste: deploy/cmx.sh kopia-runs)}"
    read -rp "Datenbank, Dateiablage$([[ "${CMX_POCKETID:-0}" == "1" ]] && echo ", Pocket ID")$([[ "${CMX_RUSTDESK:-0}" == "1" ]] && echo ", RustDesk-Schlüssel")$([[ -n "${CMX_SERVICES:-}" ]] && echo ", Zusatzdienste") werden aus Kopia-Lauf '$which' ersetzt. Fortfahren? (ja/nein) " ok
    [[ "$ok" == "ja" ]] || exit 1
    stopped=(app backup)
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then stopped+=(pocket-id); fi
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then stopped+=(rustdesk-hbbs rustdesk-hbbr); fi
    compose stop "${stopped[@]}"
    status=0
    rm -rf backups/restore-services; mkdir -p backups/restore-services; chmod 700 backups/restore-services
    compose run --rm --no-deps -T -e CMX_BACKUP_POINT_IN_TIME="${3:-}" backup-restore node dist/backup-worker.js restore "$which" || status=$?
    compose start "${stopped[@]}"
    # Zusatzdienste (deploy/services) aus dem mitgesicherten Export einspielen
    if [[ $status -eq 0 && -f backups/restore-services/SHA256SUMS ]]; then services/export.sh restore backups/restore-services || status=$?; fi
    rm -rf backups/restore-services
    [[ $status -eq 0 ]] && echo "Wiederherstellung abgeschlossen." || { echo "Wiederherstellung fehlgeschlagen (Code $status)." >&2; exit $status; }
    ;;
  pocket-setup)
    load_env
    [[ "${CMX_POCKETID:-0}" == "1" ]] || { echo "Nur mit Pocket ID im Stack (CMX_POCKETID=1)." >&2; exit 1; }
    [[ -s secrets/pocketid_encryption_key ]] || { echo "Zuerst: deploy/cmx.sh init" >&2; exit 1; }
    [[ -e secrets/oidc_client_secret ]] || : > secrets/oidc_client_secret
    pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
    # kurzlebiger API-Schlüssel nur für diesen Lauf; danach Pocket ID ohne Schlüssel neu starten und prüfen
    key="$(openssl rand -hex 32)"
    close_api() {
      CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
      code="$(pid_key_code "$pid_url" "$key")"
      if [[ "$code" == "401" || "$code" == "403" ]]; then echo "Temporärer API-Schlüssel wieder deaktiviert."
      else echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2; fi
    }
    trap close_api EXIT
    CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "$CMX_PUBLIC_ORIGIN" \
      --client-id "${CMX_OIDC_CLIENT_ID:?CMX_OIDC_CLIENT_ID fehlt}" \
      --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin},${CMX_OIDC_GROUP_MEMBER:-cmx_member},${CMX_OIDC_GROUP_READONLY:-cmx_readonly}" \
      --create-groups --bootstrap-admins --sync-admins --verify-admin-emails --branding ../assets/branding
    chmod 600 secrets/oidc_client_secret
    if compose ps --status running --services 2>/dev/null | grep -qx app; then compose up -d --force-recreate --no-deps app >/dev/null; echo "App mit neuem Secret neu gestartet."; fi
    ;;
  wp-oidc-client)
    # WordPress-Anmeldung über Pocket ID (20.12.2026): je WordPress-Instanz ein eigener Client „wp-<domain>“, nur Gruppe
    # Administration. Aufruf durch den Reparatur-Dienst (cmx-hostsec.sh, Aktion wp_oidc <domain>), Secret in die
    # angegebene Datei (nur für die App lesbar). Kurzlebiger API-Schlüssel wie bei pocket-setup.
    load_env
    [[ "${CMX_POCKETID:-0}" == "1" ]] || { echo "Nur mit Pocket ID im Stack (CMX_POCKETID=1)." >&2; exit 1; }
    d="${2:-}"; out="${3:-}"
    [[ "$d" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ && ${#d} -le 253 ]] || { echo "Ungültige Domain." >&2; exit 2; }
    [[ -n "$out" ]] || { echo "Zieldatei fehlt." >&2; exit 2; }
    pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
    key="$(openssl rand -hex 32)"
    close_api() { CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true; }
    trap close_api EXIT
    CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null
    ( umask 077; : > "$out" )
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "https://$d" --client-id "wp-$d" --name "WordPress $d" \
      --callback "https://$d/wp-admin/admin-ajax.php?action=openid-connect-authorize" --logout-callback "https://$d/" --launch "https://$d/wp-admin/" \
      --no-backchannel --secret-file "$out" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}"
    ;;
  admin-sync)
    load_env
    [[ "${CMX_POCKETID:-0}" == "1" ]] || { echo "Nur mit Pocket ID im Stack (CMX_POCKETID=1)." >&2; exit 1; }
    pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
    key="$(openssl rand -hex 32)"
    close_api() {
      CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true
      code="$(pid_key_code "$pid_url" "$key")"
      [[ "$code" == "401" || "$code" == "403" ]] || echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2
    }
    trap close_api EXIT
    CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "$CMX_PUBLIC_ORIGIN" \
      --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --admins-only --verify-admin-emails
    # Tool-Gruppen (Regel 97): E-Mail der Mitglieder bestätigen, Listen für NetBird (Administrator oder nur CMX-Server) erneuern
    if [[ -f tool-groups.txt ]]; then
      printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "$CMX_PUBLIC_ORIGIN" \
        --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --verify-admin-emails --member-lists secrets/netbird_users.json
    fi
    ;;
  tool-groups)
    load_env
    [[ "${CMX_POCKETID:-0}" == "1" ]] || { echo "Nur mit Pocket ID im Stack (CMX_POCKETID=1)." >&2; exit 1; }
    tool_groups force
    ;;
  termix-setup)
    load_env
    [[ "${CMX_TERMIX:-0}" == "1" ]] || { echo "Termix ist aus: CMX_TERMIX=1 und CMX_TERMIX_HOST in deploy/.env setzen, dann deploy/cmx.sh up." >&2; exit 1; }
    host="${CMX_TERMIX_HOST:?CMX_TERMIX_HOST fehlt}"
    origin="https://$host"
    umask 077
    [[ -s secrets/termix_admin ]] || openssl rand -hex 24 > secrets/termix_admin
    [[ -s secrets/termix_connector_password ]] || openssl rand -hex 32 > secrets/termix_connector_password
    [[ -e secrets/termix.json ]] || : > secrets/termix.json
    # 1. Anmeldung über Pocket ID (nur Gruppe Administration, wie Altversion)
    issuer=''; discovery=''
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then
      pid_url="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
      key="$(openssl rand -hex 32)"
      close_api() { CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || true; }
      trap close_api EXIT
      CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id
      printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "$origin" --client-id cmx-termix --name Termix \
        --callback "$origin/users/oidc/callback" --no-backchannel --secret-file secrets/termix_oidc_secret \
        --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}"
      close_api; trap - EXIT
      issuer="https://${CMX_LOGIN_HOST:?CMX_LOGIN_HOST fehlt}"
      discovery="$(curl -fsS "$pid_url/.well-known/openid-configuration")"
    elif [[ -n "${CMX_TERMIX_OIDC_CLIENT_SECRET:-}" ]]; then
      # externer Identitätsanbieter: Client „cmx-termix“ dort anlegen (Redirect-URI $origin/users/oidc/callback)
      printf '%s' "$CMX_TERMIX_OIDC_CLIENT_SECRET" > secrets/termix_oidc_secret
      issuer="${CMX_OIDC_ISSUER%/}"
      discovery="$(curl -fsS "$issuer/.well-known/openid-configuration")"
    else
      echo "Hinweis: ohne Pocket ID im Stack und ohne CMX_TERMIX_OIDC_CLIENT_SECRET nur Anmeldung mit dem Notfall-Administrator."
    fi
    if [[ -n "$issuer" ]]; then
      DISCOVERY="$discovery" ISSUER="$issuer" ADMIN_GROUP="${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" python3 - <<'PY'
import json, os
d = json.loads(os.environ['DISCOVERY']); issuer = os.environ['ISSUER']
for k in ('authorization_endpoint', 'token_endpoint', 'userinfo_endpoint'):
    if not str(d.get(k, '')).startswith(issuer + '/'):
        raise SystemExit('Unerwarteter OIDC-Endpunkt: ' + k)
secret = open('secrets/termix_oidc_secret').read().strip()
env = {
    'OIDC_CLIENT_ID': 'cmx-termix', 'OIDC_CLIENT_SECRET': secret, 'OIDC_ISSUER_URL': issuer,
    'OIDC_AUTHORIZATION_URL': d['authorization_endpoint'], 'OIDC_TOKEN_URL': d['token_endpoint'], 'OIDC_USERINFO_URL': d['userinfo_endpoint'],
    'OIDC_SCOPES': 'openid email profile groups', 'OIDC_ADMIN_GROUP': os.environ['ADMIN_GROUP'], 'OIDC_GROUP_CLAIM': 'groups',
    'EXTERNAL_FORCE_HTTPS': 'true', 'EXTERNAL_ALLOW_REGISTRATION': 'true', 'OIDC_SILENT_LOGIN_DEFAULT': 'true',
}
if any('\n' in v for v in env.values()):
    raise SystemExit('Ungültiger Wert für termix.env')
fd = os.open('secrets/termix.env', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f:
    f.write(''.join(f'{k}={v}\n' for k, v in env.items()))
print('Termix-Anmeldung über ' + issuer + ' eingerichtet.')
PY
    fi
    # 2. Notfall-Administrator (Registrierung nur für die Ersteinrichtung kurz offen) und Connector
    compose up -d --wait termix
    run_termix() { compose exec -T termix node -e "$(cat termix-connector.js)"; }
    probe="$(python3 -c 'import json,sys; print(json.dumps({"mode":"probe","admin_password":open("secrets/termix_admin").read().strip()}))' | run_termix)"
    if [[ "$probe" != *'"admin":true'* ]]; then
      echo "Ersteinrichtung: Notfall-Administrator cmx-admin wird angelegt."
      CMX_TERMIX_ALLOW_REGISTRATION=true compose up -d --wait termix
    fi
    sso=0; if [[ -n "$issuer" ]]; then sso=1; fi
    # 7.3 CMX-Schlüssel: neues Paar nur für den Fall, dass Termix noch keinen CMX-Zugang hat; der private Teil
    # wird nur über stdin übergeben und danach gelöscht
    keydir="$(mktemp -d)"
    trap 'rm -rf "$keydir"' EXIT
    ssh-keygen -q -t ed25519 -N '' -C "cmx-one@${CMX_PUBLIC_HOST:-cmx}" -f "$keydir/key" </dev/null
    status=0
    result="$(CMX_KEYDIR="$keydir" CMX_SSO="$sso" CMX_INSTALLATION="${CMX_PUBLIC_HOST:?CMX_PUBLIC_HOST fehlt}" CMX_DASHBOARD="${CMX_PUBLIC_ORIGIN%/}/servers" python3 - <<'PY' | run_termix
import json, os
prev = {}
try:
    prev = json.load(open('secrets/termix.json'))
except Exception:
    pass
print(json.dumps({'mode': 'setup', 'admin_password': open('secrets/termix_admin').read().strip(),
                  'password': open('secrets/termix_connector_password').read().strip(), 'user_id': prev.get('userId'),
                  'installation': os.environ['CMX_INSTALLATION'], 'dashboard': os.environ['CMX_DASHBOARD'],
                  'plugin_manifest': json.load(open('termix-plugin/manifest.json')), 'sso': os.environ['CMX_SSO'] == '1',
                  'ssh_private_key': open(os.environ['CMX_KEYDIR'] + '/key').read()}))
PY
)" || status=$?
    # Registrierung in jedem Fall wieder schliessen
    compose up -d --wait termix
    [[ $status -eq 0 ]] || exit $status
    CMX_SSO="$sso" python3 -c 'import json,os; print(json.dumps({"mode":"verify","sso":os.environ["CMX_SSO"]=="1","admin_password":open("secrets/termix_admin").read().strip()}))' | run_termix >/dev/null
    RESULT="$result" ORIGIN="$origin" INSTALLATION="$CMX_PUBLIC_HOST" CMX_KEYDIR="$keydir" python3 - <<'PY'
import json, os
r = json.loads(os.environ['RESULT'])
if not isinstance(r.get('user_id'), str) or not isinstance(r.get('share_role_id'), int) or not isinstance(r.get('credential_id'), int):
    raise SystemExit('Termix hat den Connector nicht bestätigt.')
# öffentlicher CMX-Schlüssel kommt aus Termix (Quelle der Wahrheit); die Datei ist nur eine Kopie zum Nachlesen
pub = 'secrets/termix_ssh_key.pub'
if not str(r.get('public_key', '')).startswith('ssh-ed25519 '):
    raise SystemExit('Termix lieferte keinen öffentlichen CMX-Schlüssel.')
fd = os.open(pub, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f:
    f.write(r['public_key'] + ' cmx-one@' + os.environ['INSTALLATION'] + '\n')
if r.get('credential_created'):
    print('Neuer CMX-Schlüssel in Termix hinterlegt (öffentlicher Teil: deploy/secrets/termix_ssh_key.pub).')
cfg = {'url': 'http://termix:8080', 'publicUrl': os.environ['ORIGIN'], 'username': 'cmx-connector',
       'password': open('secrets/termix_connector_password').read().strip(), 'userId': r['user_id'],
       'shareRoleId': r['share_role_id'], 'installation': os.environ['INSTALLATION'],
       'credentialId': r['credential_id'], 'publicKey': r['public_key']}
fd = os.open('secrets/termix.json', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f:
    json.dump(cfg, f)
print('Connector gespeichert (secrets/termix.json).')
PY
    # eingerichtete Plugin-Version merken (termix_plugin_sync übernimmt erst eine neuere)
    python3 -c 'import json; print(json.load(open("termix-plugin/manifest.json"))["version"])' > secrets/termix_plugin_version
    if compose ps --status running --services 2>/dev/null | grep -qx app; then compose up -d --force-recreate --no-deps app >/dev/null; echo "App mit Termix-Anbindung neu gestartet."; fi
    tool_groups || true   # neuer Client cmx-termix: Tool-Gruppe Terminal erlauben (Regel 97)
    echo "Termix: $origin – Anmeldung mit Pocket ID (Gruppe ${CMX_OIDC_GROUP_ADMIN:-cmx_admin}, dazu Tool-Gruppe cmx_tool_terminal); Notfall-Administrator cmx-admin, Passwort in deploy/secrets/termix_admin."
    ;;
  vpn-sperre)
    # NetBird-Sperre: Benutzer/Schlüssel pflegen, dann Sperre prüfen; mit auto|an|aus vorher umstellen (Notschalter)
    load_env
    if [[ -n "${2:-}" ]]; then
      [[ "$2" =~ ^(auto|an|aus)$ ]] || { echo "Erwartet: vpn-sperre [auto|an|aus]" >&2; exit 2; }
      set_env CMX_VPN_SPERRE "$2"; export CMX_VPN_SPERRE="$2"
    fi
    [[ " ${CMX_SERVICES:-} " == *" vpn "* && -f services/vpn/lock.sh ]] || { echo "NetBird ist nicht aktiv."; exit 0; }
    if [[ -z "${CMX_VPN_SERVER:-}" && -s secrets/netbird_pat ]] && python3 services/vpn/netbird.py pflege; then hosting_agents >/dev/null || true; fi
    bash services/vpn/lock.sh
    ;;
  vpn-notzugang)
    # Befristeter Notzugang (Regel 181), ausgelöst in CMX One mit Passkey: 30 Minuten, genau eine öffentliche IPv4-Adresse
    load_env
    [[ " ${CMX_SERVICES:-} " == *" vpn "* ]] || { echo "NetBird ist nicht aktiv."; exit 1; }
    mkdir -p vpn
    if [[ "${2:-}" == zu ]]; then rm -f vpn/notzugang
    else
      python3 -c 'import ipaddress,sys; a=ipaddress.IPv4Address(sys.argv[1]); sys.exit(0 if a.is_global else 1)' "${2:-}" 2>/dev/null \
        || { echo "„${2:-}“ ist keine öffentliche IPv4-Adresse." >&2; exit 2; }
      printf '%s %s\n' "$2" "$(($(date +%s) + 1800))" > vpn/notzugang
      # pünktlich schliessen; sonst täte es der Timer der Sperre innert 5 Minuten
      systemd-run --quiet --collect --on-active=1801 /bin/bash "$PWD/cmx.sh" vpn-sperre >/dev/null 2>&1 || true
    fi
    bash services/vpn/lock.sh
    ;;
  passkey-notfall)
    # Regel 182: nur wer auf dem Server Administrator ist, kommt hierher. Angemeldet sein muss man in CMX One trotzdem
    load_env
    case "${2:-}" in
      "") until="now() + interval '30 minutes'"; note="Notzugang auf dem Server: 30 Minuten ohne Passkey-Bestätigung" ;;
      aus) until="'-infinity'"; note="Notzugang auf dem Server beendet" ;;
      *) echo "Erwartet: passkey-notfall [aus]" >&2; exit 2 ;;
    esac
    compose exec -T db psql -U cmx -d cmx -q -1 -v ON_ERROR_STOP=1 \
      -c "UPDATE confirmation_override SET until = $until" \
      -c "INSERT INTO audit_log (actor_name, entity, entity_id, action, summary) VALUES ('System', 'session', 'passkey-notfall', 'login', '$note')"
    if [[ -z "${2:-}" ]]; then
      echo "Heikle Aktionen gehen für die Administration bis $(date -d '+30 minutes' +%H:%M) ohne Passkey. Vorher beenden: ./cmx.sh passkey-notfall aus"
    else echo "Der Passkey wird wieder verlangt."; fi
    ;;
  hosting-agents)
    # Anmeldedaten der Agenten für Hosting-Server (Beszel, PatchMon) bereitstellen, App bei neuen Werten neu starten
    load_env
    hosting_agents
    ;;
  newsletter-smtp)
    # Passwort des Versanddienstes (z. B. SES-SMTP) verdeckt einlesen, dann Listmonk neu einrichten
    load_env
    [[ -n "${CMX_NEWSLETTER_SMTP_HOST:-}" ]] || { echo "Zuerst CMX_NEWSLETTER_SMTP_HOST, _USER und CMX_NEWSLETTER_FROM in deploy/.env eintragen." >&2; exit 1; }
    umask 077; mkdir -p secrets
    read -rsp "SMTP-Passwort für ${CMX_NEWSLETTER_SMTP_USER:-?}: " s; echo
    [[ -n "$s" ]] || { echo "Kein Passwort eingegeben." >&2; exit 1; }
    printf '%s' "$s" > secrets/newsletter_smtp_password; unset s
    chmod 600 secrets/newsletter_smtp_password
    python3 services/newsletter/listmonk.py
    ;;
  ai-model)
    load_env
    [[ "${CMX_OLLAMA:-0}" == "1" ]] || { echo "Ollama im Stack ist aus: CMX_OLLAMA=1 in deploy/.env setzen (oder separaten KI-Server verwenden)." >&2; exit 1; }
    model="${2:-qwen2.5:7b}"
    [[ "$model" =~ ^qwen[0-9][A-Za-z0-9._-]*:[A-Za-z0-9._-]+$ ]] || { echo "Nur getaggte Qwen-Modelle, z. B. qwen2.5:7b" >&2; exit 1; }
    compose up -d ollama
    compose exec -T ollama ollama pull "$model"
    # vollständigen Digest über die App lesen (gleicher Weg wie CMX selbst)
    digest="$(compose exec -T app node -e '
      fetch("http://ollama:11434/api/tags").then((r) => r.json()).then((j) => {
        const m = (j.models || []).find((x) => x.name === process.argv[1] || x.model === process.argv[1]);
        if (!m) process.exit(2);
        console.log(String(m.digest).replace(/^sha256:/, ""));
      }, () => process.exit(3));' "$model")" || { echo "Modell nicht gefunden – läuft die App (deploy/cmx.sh up)?" >&2; exit 1; }
    echo
    echo "Modell geladen. Zur Freigabe in deploy/.env eintragen und 'deploy/cmx.sh up' ausführen:"
    echo "  CMX_AI_URL=http://ollama:11434"
    echo "  CMX_AI_MODEL=$model"
    echo "  CMX_AI_MODEL_DIGEST=$digest"
    ;;
  *)
    sed -n '2,22p' "$0"
    exit 1
    ;;
esac
