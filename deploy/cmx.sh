#!/usr/bin/env bash
# CMX One Next – Betrieb auf dem VPS (Phase 7).
#   init              Secrets erzeugen (DB-Passwort, Instanzschlüssel), .env aus Vorlage anlegen
#   up                Abbilder bauen und starten (Migrationen laufen beim Start der App)
#   down              stoppen (Daten bleiben in den Volumes)
#   status            Container, Gesundheit, Version
#   logs [dienst]     Protokolle folgen
#   backup            Datenbank (pg_dump) + Dateiablage sichern, alte Sicherungen nach CMX_BACKUP_KEEP_DAYS löschen
#   restore <datei>   Sicherung zurückspielen (überschreibt Datenbank und Dateiablage, mit Rückfrage)
set -euo pipefail
cd "$(dirname "$0")"

compose() {
  local files=(-f compose.yaml)
  if [[ "${CMX_TLS:-0}" == "1" ]]; then files+=(-f compose.tls.yaml); fi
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
}

need_env() {
  [[ -f .env ]] || { echo "deploy/.env fehlt – zuerst: deploy/cmx.sh init" >&2; exit 1; }
  for f in db_password database_url oidc_client_secret instance_key; do
    [[ -s secrets/$f ]] || { echo "Secret secrets/$f fehlt oder ist leer." >&2; exit 1; }
  done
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
    if [[ ! -s secrets/oidc_client_secret ]]; then
      if [[ -n "${CMX_OIDC_CLIENT_SECRET:-}" ]]; then printf '%s' "$CMX_OIDC_CLIENT_SECRET" > secrets/oidc_client_secret
      else
        read -rsp "Pocket-ID Client-Secret: " s; echo
        printf '%s' "$s" > secrets/oidc_client_secret
      fi
    fi
    if [[ ! -f .env ]]; then cp .env.example .env; echo "deploy/.env aus Vorlage angelegt – Werte prüfen (Adresse, Pocket ID)."; fi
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
    compose start app
    echo "Wiederhergestellt aus $file"
    ;;
  *)
    sed -n '2,10p' "$0"
    exit 1
    ;;
esac
