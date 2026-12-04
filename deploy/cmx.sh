#!/usr/bin/env bash
# CMX One Next – Betrieb auf dem VPS (Phase 7).
#   init              Secrets erzeugen (DB-Passwort, Instanzschlüssel), .env aus Vorlage anlegen
#   up                Abbilder bauen und starten (Migrationen laufen beim Start der App)
#   down              stoppen (Daten bleiben in den Volumes)
#   status            Container, Gesundheit, Version
#   logs [dienst]     Protokolle folgen
#   backup            Datenbank (pg_dump) + Dateiablage sichern, alte Sicherungen nach CMX_BACKUP_KEEP_DAYS löschen
#   restore <datei>   Sicherung zurückspielen (überschreibt Datenbank und Dateiablage, mit Rückfrage)
#   pocket-setup      (CMX_POCKETID=1) Gruppen + OIDC-Client in Pocket ID anlegen/abgleichen, Client-Secret
#                     speichern; leere Admin-Gruppe mit den Pocket-ID-Administratoren füllen
#   ai-model <modell> (CMX_OLLAMA=1) Qwen-Modell in Ollama laden und Name + Digest zur Freigabe anzeigen
#   kopia-runs        (CMX_KOPIA=1) Sicherungsläufe im Kopia-Repository auflisten
#   kopia-restore <lauf|latest>  (CMX_KOPIA=1) Datenbank, Dateiablage, Pocket ID, RustDesk aus Kopia wiederherstellen
# Optionale Dienste in deploy/.env: CMX_POCKETID=1, CMX_OLLAMA=1, CMX_RUSTDESK=1 (+ CMX_RUSTDESK_HOST), CMX_KOPIA=1, CMX_TLS=1 …
set -euo pipefail
cd "$(dirname "$0")"

compose() {
  local files=(-f compose.yaml)
  if [[ "${CMX_TLS:-0}" == "1" ]]; then files+=(-f compose.tls.yaml); fi
  if [[ "${CMX_POCKETID:-0}" == "1" ]]; then files+=(-f compose.pocketid.yaml); fi
  if [[ "${CMX_ORBSTACK:-0}" == "1" ]]; then files+=(-f compose.orbstack.yaml); fi
  if [[ "${CMX_OLLAMA:-0}" == "1" ]]; then files+=(-f compose.ollama.yaml); fi
  if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then files+=(-f compose.rustdesk.yaml); fi
  if [[ "${CMX_KOPIA:-0}" == "1" ]]; then
    files+=(-f compose.kopia.yaml)
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then files+=(-f compose.kopia.pocketid.yaml); fi
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then files+=(-f compose.kopia.rustdesk.yaml); fi
  fi
  # nur für Tests/Sonderfälle: zusätzliche Compose-Datei (z. B. lokaler Probelauf)
  # hinter einem bestehenden Proxy-Container: web zusätzlich in dessen Docker-Netz
  if [[ -n "${CMX_PROXY_NETWORK:-}" ]]; then files+=(-f compose.proxy.yaml); fi
  if [[ -n "${CMX_COMPOSE_EXTRA:-}" ]]; then files+=(-f "$CMX_COMPOSE_EXTRA"); fi
  docker compose "${files[@]}" "$@"
}

# Version: git-Stand, sonst VERSION-Datei des ausgelieferten Pakets
version() { git rev-parse --short HEAD 2>/dev/null || cat ../VERSION 2>/dev/null || echo latest; }

load_env() {
  if [[ -f .env ]]; then set -a; . ./.env; set +a; fi
  # Permissions-Policy für den eingebetteten MiroTalk-Raum: Ursprung als Zeichenkette ("https://meet…")
  if [[ -n "${CMX_MEET_URL:-}" ]]; then export CMX_MEET_POLICY="\"${CMX_MEET_URL%/}\""; else export CMX_MEET_POLICY=''; fi
}

# Volume von Pocket ID (Name aus Compose) und tar über einen Hilfscontainer
pocket_volume() { compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["pocketid"]["name"])'; }
rustdesk_volume() { compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["rustdesk_data"]["name"])'; }
tar_volume_out() { docker run --rm -v "$1:/d:ro" "${CMX_DB_IMAGE:-postgres:16-alpine}" tar -C /d -cf - .; }
tar_volume_in() { docker run --rm -i -v "$1:/d" "${CMX_DB_IMAGE:-postgres:16-alpine}" sh -c 'rm -rf /d/* && tar -C /d -xf -'; }

need_env() {
  [[ -f .env ]] || { echo "deploy/.env fehlt – zuerst: deploy/cmx.sh init" >&2; exit 1; }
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
    ;;
  up)
    need_env; load_env
    if [[ -n "${CMX_PROXY_NETWORK:-}" ]] && ! docker network inspect "$CMX_PROXY_NETWORK" >/dev/null 2>&1; then
      docker network create "$CMX_PROXY_NETWORK" >/dev/null
      echo "Docker-Netz $CMX_PROXY_NETWORK angelegt – den Proxy-Container damit verbinden."
    fi
    CMX_TAG="$(version)" compose up -d --build
    compose ps
    ;;
  down) load_env; compose down ;;
  status)
    load_env
    compose ps
    curl -fsS "http://${CMX_BIND:-127.0.0.1}:${CMX_HTTP_PORT:-8088}/api/v1/health" && echo || echo "Gesundheitsprüfung über Web fehlgeschlagen" >&2
    ;;
  logs) load_env; shift; compose logs -f --tail=200 "$@" ;;
  backup)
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
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then tar_volume_out "$(rustdesk_volume)" > "$tmp/rustdesk.tar"; fi
    version > "$tmp/VERSION"
    tar -C "$tmp" -czf "$dir/cmx-$ts.tar.gz" .
    chmod 600 "$dir/cmx-$ts.tar.gz"
    find "$dir" -name 'cmx-*.tar.gz' -mtime "+${CMX_BACKUP_KEEP_DAYS:-14}" -delete
    echo "Sicherung: $dir/cmx-$ts.tar.gz ($(du -h "$dir/cmx-$ts.tar.gz" | cut -f1))"
    ;;
  restore)
    load_env
    file="${2:?Sicherungsdatei angeben}"
    [[ "$file" = /* ]] || file="$OLDPWD/$file"
    [[ -f "$file" ]] || { echo "Datei nicht gefunden: $file" >&2; exit 1; }
    read -rp "Datenbank und Dateiablage werden mit '$file' überschrieben. Fortfahren? (ja/nein) " ok
    [[ "$ok" == "ja" ]] || exit 1
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    tar -C "$tmp" -xzf "$file"
    compose stop app
    compose exec -T db psql -U cmx -d postgres -c "DROP DATABASE IF EXISTS cmx WITH (FORCE);" -c "CREATE DATABASE cmx OWNER cmx;"
    compose exec -T db pg_restore -U cmx -d cmx --no-owner < "$tmp/db.dump"
    compose run --rm --no-deps -T --entrypoint sh app -c 'rm -rf /data/storage/* && tar -C /data -xf -' < "$tmp/storage.tar"
    if [[ -f "$tmp/pocketid.tar" && "${CMX_POCKETID:-0}" == "1" ]]; then
      compose stop pocket-id
      tar_volume_in "$(pocket_volume)" < "$tmp/pocketid.tar"
      compose start pocket-id
    fi
    if [[ -f "$tmp/rustdesk.tar" && "${CMX_RUSTDESK:-0}" == "1" ]]; then
      compose stop rustdesk-hbbs rustdesk-hbbr
      tar_volume_in "$(rustdesk_volume)" < "$tmp/rustdesk.tar"
      compose start rustdesk-hbbs rustdesk-hbbr
    fi
    compose start app
    echo "Wiederhergestellt aus $file"
    ;;
  kopia-runs)
    load_env
    [[ "${CMX_KOPIA:-0}" == "1" ]] || { echo "Kopia ist aus: CMX_KOPIA=1 in deploy/.env setzen." >&2; exit 1; }
    compose run --rm --no-deps -T backup node dist/backup-worker.js runs
    ;;
  kopia-restore)
    load_env
    [[ "${CMX_KOPIA:-0}" == "1" ]] || { echo "Kopia ist aus: CMX_KOPIA=1 in deploy/.env setzen." >&2; exit 1; }
    which="${2:?Lauf-ID oder latest angeben (Liste: deploy/cmx.sh kopia-runs)}"
    read -rp "Datenbank, Dateiablage$([[ "${CMX_POCKETID:-0}" == "1" ]] && echo ", Pocket ID")$([[ "${CMX_RUSTDESK:-0}" == "1" ]] && echo ", RustDesk-Schlüssel") werden aus Kopia-Lauf '$which' ersetzt. Fortfahren? (ja/nein) " ok
    [[ "$ok" == "ja" ]] || exit 1
    stopped=(app backup)
    if [[ "${CMX_POCKETID:-0}" == "1" ]]; then stopped+=(pocket-id); fi
    if [[ "${CMX_RUSTDESK:-0}" == "1" ]]; then stopped+=(rustdesk-hbbs rustdesk-hbbr); fi
    compose stop "${stopped[@]}"
    status=0
    compose run --rm --no-deps -T backup-restore node dist/backup-worker.js restore "$which" || status=$?
    compose start "${stopped[@]}"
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
      code="$(curl -s -o /dev/null -w '%{http_code}' -H "X-API-Key: $key" "$pid_url/api/users" || true)"
      if [[ "$code" == "401" || "$code" == "403" ]]; then echo "Temporärer API-Schlüssel wieder deaktiviert."
      else echo "WARNUNG: API-Schlüssel antwortet noch ($code) – Pocket ID prüfen!" >&2; fi
    }
    trap close_api EXIT
    CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id
    printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid_url" --origin "$CMX_PUBLIC_ORIGIN" \
      --client-id "${CMX_OIDC_CLIENT_ID:?CMX_OIDC_CLIENT_ID fehlt}" \
      --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin},${CMX_OIDC_GROUP_MEMBER:-cmx_member},${CMX_OIDC_GROUP_READONLY:-cmx_readonly}" \
      --create-groups --bootstrap-admins --branding ../assets/branding
    chmod 600 secrets/oidc_client_secret
    if compose ps --status running --services 2>/dev/null | grep -qx app; then compose up -d --force-recreate --no-deps app >/dev/null; echo "App mit neuem Secret neu gestartet."; fi
    ;;
  ai-model)
    load_env
    [[ "${CMX_OLLAMA:-0}" == "1" ]] || { echo "Ollama im Stack ist aus: CMX_OLLAMA=1 in deploy/.env setzen (oder separaten KI-Server verwenden)." >&2; exit 1; }
    model="${2:-qwen2.5:1.5b}"
    [[ "$model" =~ ^qwen[0-9][A-Za-z0-9._-]*:[A-Za-z0-9._-]+$ ]] || { echo "Nur getaggte Qwen-Modelle, z. B. qwen2.5:1.5b" >&2; exit 1; }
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
    sed -n '2,13p' "$0"
    exit 1
    ;;
esac
