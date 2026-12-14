#!/usr/bin/env bash
# Mail nach dem Start: Stalwart 1.x einrichten (services/mail/stalwart.py), Postfächer aus Stalwart 0.13 übernehmen,
# Zertifikat von Caddy wöchentlich nachziehen. Aufruf aus deploy/ durch services/setup.sh (wiederholbar).
set -uo pipefail
. ./.env
# Umstieg von Stalwart 0.13: dessen Administratorpasswort beiseitelegen (für die Übernahme), bevor der neue Server
# seinen eigenen Administrator in secrets/stalwart_admin_password ablegt
if [[ -s secrets/stalwart_admin_password && ! -s secrets/stalwart_admin_user && ! -s secrets/stalwart013_admin_password ]]; then
  mv secrets/stalwart_admin_password secrets/stalwart013_admin_password
  echo "✓ Stalwart: Zugang des bisherigen Servers (0.13) für die Übernahme beiseitegelegt"
fi
rc=0
python3 services/mail/stalwart.py setup || rc=1
if [[ $rc -eq 0 ]]; then python3 services/mail/stalwart.py migrate || rc=1; fi
# Caddy erneuert das Zertifikat alle ~60 Tage; Stalwart bekommt es wöchentlich (bei Änderung mit Neustart)
rm -f /etc/cron.d/cmx-stalwart-cert
echo "17 4 * * 1 root cd $PWD && python3 services/mail/stalwart.py cert >> /var/log/cmx-stalwart-cert.log 2>&1" > /etc/cron.d/cmx-stalwart
chmod 644 /etc/cron.d/cmx-stalwart
[[ -s secrets/bulwark.env ]] && echo "✓ Webmail (Bulwark): https://${CMX_WEBMAIL_HOST}"
exit $rc
