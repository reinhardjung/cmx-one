#!/bin/sh
# Virenschutz (Regel 188), läuft im Container: neue Signaturen viermal am Tag, ClamAV nach einem Absturz neu starten.
# Nach zu wenig Arbeitsspeicher wächst die Pause, damit ein kleiner Server nicht ständig damit beschäftigt ist.
set -u
trap 'kill $(jobs -p) 2>/dev/null; exit 0' TERM INT
# Erster Start ohne mitgelieferte Signaturen (leeres Volume aus einer Wiederherstellung)
until [ -f /var/lib/clamav/main.cvd ] || [ -f /var/lib/clamav/main.cld ]; do
  sed -e 's|^TestDatabases .*||' -e 's|^NotifyClamd .*||' -e '$a TestDatabases no' /etc/clamav/freshclam.conf > /tmp/erstes.conf
  freshclam --stdout --config-file=/tmp/erstes.conf || { echo "Signaturen nicht ladbar, neuer Versuch in 15 Minuten"; sleep 900 & wait $!; }
done
( while :; do freshclam --daemon --foreground --stdout --checks=4 --user=clamav; sleep 900; done ) &
pause=30
while :; do
  rm -f /tmp/clamd.sock
  start=$(date +%s)
  clamd --foreground &
  wait $!
  [ $(($(date +%s) - start)) -lt 3600 ] || pause=30
  echo "ClamAV beendet, neuer Start in $pause Sekunden"
  sleep "$pause" & wait $!
  pause=$((pause * 2)); [ "$pause" -le 1800 ] || pause=1800
done
