#!/usr/bin/env bash
# Daten der Zusatzdienste (deploy/services) für die Sicherung bereitstellen – als root aus deploy/:
#   services/export.sh            → backups/services/ (atomar ersetzt), danach von cmx.sh backup und Kopia gesichert
#   services/export.sh restore <verzeichnis>   → Dienste aus einem Export wiederherstellen (überschreibt deren Daten)
# Datenbanken als Abzug (pg_dump/mysqldump), SQLite-/RocksDB-Daten bei kurz angehaltenem Dienst, Zugänge (secrets/)
# nur verschlüsselt: zugang.tgz.enc mit dem Instanzschlüssel (Regel 183), secrets.tgz.age zusätzlich für den Betreiber
# (age, CMX_RECOVERY_RECIPIENTS). Der Instanzschlüssel selbst ist nie im Klartext dabei. Nicht gesichert: Frigate-Aufnahmen,
# Wazuh-Indexer-Ereignisse und -Schwachstellen-Datenbank (gross, bauen sich neu auf). Siehe docs/WIEDERHERSTELLUNGSSCHLUESSEL.md.
set -euo pipefail
cd "$(dirname "$0")/.."
. ./.env
P=cmx-one
OUT=backups/services
SERVICES=" ${CMX_SERVICES:-} "
has() { [[ "$SERVICES" == *" $1 "* ]]; }
running() { docker ps --format '{{.Names}}' | grep -qx "$P-$1-1"; }
vol_tar() {  # vol_tar <volume> <datei> [ausschluss …]
  local v="${P}_$1" f="$2" ex=(); shift 2
  for x in "$@"; do ex+=(--exclude="$x"); done
  docker volume inspect "$v" >/dev/null 2>&1 || { echo "  – Volume $v fehlt"; return 0; }
  docker run --rm -v "$v:/v:ro" -v "$PWD/$TMP:/o" alpine:3.20 tar -C /v "${ex[@]}" -czf "/o/$f" . </dev/null
}
live_tar() {  # live_tar <volume> <datei> [ausschluss …]: Volume eines laufenden Dienstes; ändert sich eine Datei während tar läuft,
  # bricht tar ab → bis zu dreimal versuchen (Sicherung vor Update 1.0.44 auf blumio, 22.12.2026: wazuh5_queue)
  local i
  for i in 1 2 3; do
    vol_tar "$@" && return 0
    echo "  – $1: Daten änderten sich beim Sichern, Versuch $i von 3" >&2; sleep 5
  done
  return 1
}
paused() {  # paused <container> <befehl …>: Dienst kurz anhalten (konsistente Dateien), immer wieder starten
  local c="$1"; shift
  if running "$c"; then docker stop -t 20 "$P-$c-1" >/dev/null; fi
  local rc=0; "$@" || rc=$?
  docker start "$P-$c-1" >/dev/null 2>&1 || true
  return $rc
}

export_all() {
  TMP="$OUT.neu"; rm -rf "$TMP"; mkdir -p "$TMP"; chmod 700 "$TMP"
  local n=0
  if has patchmon && running patchmon-db; then
    docker exec "$P-patchmon-db-1" pg_dump -U patchmon -d patchmon --format=custom </dev/null > "$TMP/patchmon.dump"
    [[ -s "$TMP/patchmon.dump" ]] || { echo "✗ PatchMon-Abzug leer"; exit 1; }
    n=$((n+1))
  fi
  if has fleet && running fleet-db; then
    docker exec "$P-fleet-db-1" sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers fleet' </dev/null 2>/dev/null | gzip > "$TMP/fleet.sql.gz"
    [[ "$(gunzip -c "$TMP/fleet.sql.gz" | grep -c '^CREATE TABLE' || true)" -gt 0 ]] || { echo "✗ FleetDM-Abzug leer"; exit 1; }
    n=$((n+1))
  fi
  if has stats && running umami-db; then
    docker exec "$P-umami-db-1" pg_dump -U umami -d umami --format=custom </dev/null > "$TMP/umami.dump"
    [[ -s "$TMP/umami.dump" ]] || { echo "✗ Umami-Abzug leer"; exit 1; }
    n=$((n+1))
  fi
  if has newsletter && running listmonk-db; then
    docker exec "$P-listmonk-db-1" pg_dump -U listmonk -d listmonk --format=custom </dev/null > "$TMP/listmonk.dump"
    [[ -s "$TMP/listmonk.dump" ]] || { echo "✗ Listmonk-Abzug leer"; exit 1; }
    vol_tar listmonk_uploads listmonk-uploads.tgz
    n=$((n+1))
  fi
  # NetBird (Geräte, Regeln, Schlüssel): wenige Sekunden angehalten; bestehende Verbindungen der Geräte laufen weiter
  if has vpn && docker volume inspect "${P}_netbird_data" >/dev/null 2>&1; then paused netbird vol_tar netbird_data netbird.tgz; n=$((n+1)); fi
  if has mail; then paused stalwart vol_tar stalwart_store stalwart.tgz; vol_tar stalwart_etc stalwart-etc.tgz; vol_tar bulwark_data bulwark.tgz; n=$((n+1)); fi
  if has uptime; then paused uptime-kuma vol_tar uptime_data uptime-kuma.tgz; n=$((n+1)); fi
  # Forgejo (SQLite, Repos, Pakete): kurz angehalten für einen konsistenten Stand; Runner-Cache wird nicht gesichert
  if has git; then paused forgejo vol_tar forgejo_data forgejo.tgz; n=$((n+1)); fi
  if has beszel; then paused beszel vol_tar beszel_data beszel.tgz; n=$((n+1)); fi
  if has video; then vol_tar frigate_config frigate-config.tgz; n=$((n+1)); fi
  if has wazuh; then
    # Wazuh 5: Konfiguration und Schlüsselspeicher (etc), API-Benutzer (api) und Agenten-Register (queue: global.db
    # gehört zu client.keys in etc – beide zusammen, sonst passen Agenten und Register nicht mehr zusammen)
    # Ohne queue/vd (Schwachstellen-Datenbank samt Ladestand, 10 GB): Fehlt sie, lädt Wazuh sie beim Start vollständig neu
    # (Quellcode v5.0.0, databaseFeedManager.hpp); bis dahin ruhen nur die Schwachstellen-Prüfungen. Sie brauchte auf blumio
    # 8,5 von 23 Minuten eines Updates und 790 MB je Sicherung (25.12.2026).
    # (wie bisher bei laufendem Manager: ein Anhalten dauert bei Wazuh 5 bis zu einer Minute)
    # Klappt es nicht, gilt für Wazuh der letzte Export; die übrigen Dienste werden trotzdem frisch gesichert
    if live_tar wazuh5_etc wazuh5-etc.tgz && live_tar wazuh5_api_configuration wazuh5-api.tgz && live_tar wazuh5_queue wazuh5-queue.tgz ./vd; then
      n=$((n+1))
    else
      echo "WARNUNG: Wazuh nicht frisch exportiert – es gilt der letzte Export" >&2
      rm -f "$TMP"/wazuh5-*.tgz
      for f in wazuh5-etc.tgz wazuh5-api.tgz wazuh5-queue.tgz; do [[ -f "$OUT/$f" ]] && cp -a "$OUT/$f" "$TMP/$f"; done
    fi
  fi
  if [[ "${CMX_TERMIX:-0}" == "1" ]]; then paused termix vol_tar termix_data termix.tgz; n=$((n+1)); fi
  # Alle Zugänge dieses Servers, verschlossen mit dem Instanzschlüssel: Auf einem neuen Server genügen damit die Sicherung und
  # der Instanzschlüssel (install.sh). Geprüft wird das wöchentlich (apps/server/src/backup/access.ts, gleiches Format).
  if [[ -s secrets/instance_key ]]; then
    tar -C . --exclude=secrets/instance_key --exclude=secrets/instance_key.age -czf - secrets .env \
      | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt -pass file:secrets/instance_key > "$TMP/zugang.tgz.enc"
  fi
  # Zugänge und Zertifikate zusätzlich für den Betreiber
  if [[ -n "${CMX_RECOVERY_RECIPIENTS:-}" ]] && command -v age >/dev/null; then
    args=(); for r in $CMX_RECOVERY_RECIPIENTS; do args+=(-r "$r"); done
    tar -C . -czf - secrets .env | age "${args[@]}" > "$TMP/secrets.tgz.age"
  fi
  # Ausgeschaltete Pakete (Regel 136): Ihr letzter Stand bleibt in jeder Sicherung, bis sie wieder eingeschaltet sind
  if [[ -n "${CMX_PACKAGES:-}" ]]; then
    for f in patchmon.dump fleet.sql.gz umami.dump listmonk.dump listmonk-uploads.tgz netbird.tgz stalwart.tgz stalwart-etc.tgz bulwark.tgz uptime-kuma.tgz forgejo.tgz beszel.tgz frigate-config.tgz \
      wazuh5-etc.tgz wazuh5-api.tgz wazuh5-queue.tgz termix.tgz; do
      if [[ ! -e "$TMP/$f" && -f "$OUT/$f" ]]; then cp -a "$OUT/$f" "$TMP/$f"; fi
    done
  fi
  ( cd "$TMP" && sha256sum * > SHA256SUMS )
  date -u +%Y-%m-%dT%H:%M:%SZ > "$TMP/EXPORTED_AT"
  rm -rf "$OUT.alt"; [[ -d "$OUT" ]] && mv "$OUT" "$OUT.alt"; mv "$TMP" "$OUT"; rm -rf "$OUT.alt"
  echo "✓ Dienste exportiert: $n ($(du -sh "$OUT" | cut -f1)) → $OUT"
}

restore_all() {
  local D="${1:?Verzeichnis mit dem Export angeben}" nicht=''
  ( cd "$D" && sha256sum -c --quiet SHA256SUMS ) || { echo "✗ Prüfsummen stimmen nicht – abgebrochen"; exit 1; }
  vol_in() {  # vol_in <volume> <datei>
    local v="${P}_$1"; [[ -f "$D/$2" ]] || return 0
    docker volume create "$v" >/dev/null
    docker run --rm -v "$v:/v" -v "$(cd "$D" && pwd):/i:ro" alpine:3.20 sh -c "find /v -mindepth 1 -delete && tar -C /v -xzf /i/$2" </dev/null
    echo "  ✓ $1"
  }
  echo "Dienste werden angehalten und aus $D wiederhergestellt …"
  for c in stalwart uptime-kuma beszel frigate wazuh-manager termix forgejo netbird listmonk; do docker stop -t 20 "$P-$c-1" >/dev/null 2>&1 || true; done
  vol_in stalwart_store stalwart.tgz; vol_in stalwart_etc stalwart-etc.tgz; vol_in bulwark_data bulwark.tgz; vol_in uptime_data uptime-kuma.tgz; vol_in beszel_data beszel.tgz
  vol_in frigate_config frigate-config.tgz
  vol_in wazuh5_etc wazuh5-etc.tgz; vol_in wazuh5_api_configuration wazuh5-api.tgz; vol_in wazuh5_queue wazuh5-queue.tgz; vol_in termix_data termix.tgz
  vol_in forgejo_data forgejo.tgz; vol_in netbird_data netbird.tgz; vol_in listmonk_uploads listmonk-uploads.tgz
  if [[ -f "$D/patchmon.dump" ]]; then
    if running patchmon-db && docker exec -i "$P-patchmon-db-1" pg_restore -U patchmon -d patchmon --clean --if-exists --no-owner < "$D/patchmon.dump"; then echo "  ✓ patchmon"; else nicht+=" patchmon"; fi
  fi
  if [[ -f "$D/fleet.sql.gz" ]]; then
    if running fleet-db && gunzip -c "$D/fleet.sql.gz" | docker exec -i "$P-fleet-db-1" sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" fleet' 2>/dev/null; then echo "  ✓ fleet"; else nicht+=" fleet"; fi
  fi
  if [[ -f "$D/listmonk.dump" ]]; then
    if running listmonk-db && docker exec -i "$P-listmonk-db-1" pg_restore -U listmonk -d listmonk --clean --if-exists --no-owner < "$D/listmonk.dump"; then echo "  ✓ listmonk"; else nicht+=" listmonk"; fi
  fi
  if [[ -f "$D/umami.dump" ]]; then
    if running umami-db && docker exec -i "$P-umami-db-1" pg_restore -U umami -d umami --clean --if-exists --no-owner < "$D/umami.dump"; then echo "  ✓ umami"; else nicht+=" umami"; fi
  fi
  for c in stalwart uptime-kuma beszel frigate wazuh-manager termix forgejo netbird listmonk; do docker start "$P-$c-1" >/dev/null 2>&1 || true; done
  [[ -z "$nicht" ]] || echo "✗ Datenbank nicht zurückgespielt:$nicht. Sobald sie läuft, nochmals: services/export.sh restore <verzeichnis>"
  echo "Fertig. Zugänge des Servers (zugang.tgz.enc) bleiben unverändert; auf einem neuen Server setzt sie install.sh ein."
}

case "${1:-export}" in
  export) export_all ;;
  restore) shift; restore_all "$@" ;;
  *) echo "export | restore <verzeichnis>" >&2; exit 2 ;;
esac
