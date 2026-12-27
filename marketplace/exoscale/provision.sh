#!/usr/bin/env bash
# Läuft beim Bau in der Vorlage (als root): Updates, Docker, Befehl cmx-start, Hinweis nach der Anmeldung.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
cloud-init status --wait >/dev/null || true
apt-get() { command apt-get -o DPkg::Lock::Timeout=600 "$@"; }

apt-get update -qq
apt-get dist-upgrade -y -qq
apt-get install -y -qq ca-certificates curl gnupg python3 openssl ufw unattended-upgrades cron bind9-dnsutils

# Docker aus derselben Quelle und mit denselben Paketen wie install.sh
. /etc/os-release
install -m 0755 -d /etc/apt/keyrings
curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update -qq
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

install -m 755 /tmp/cmx-start /usr/local/bin/cmx-start
install -m 755 /tmp/motd /etc/update-motd.d/99-cmx-one

apt-get autoremove -y -qq --purge
apt-get clean
