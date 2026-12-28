#!/usr/bin/env bash
# Letzter Schritt beim Bau (als root): alles entfernen, was pro Server eigen sein muss, prüfen und ausschalten.
# Bleibt etwas zurück, schaltet das Skript NICHT aus; Packer bricht dann nach shutdown_timeout ab.
set -euo pipefail

# Docker legt beim ersten Start eine eigene Kennung an
systemctl stop docker.socket docker containerd
rm -rf /var/lib/docker /var/lib/containerd /etc/docker/key.json

# Kennung des Servers, SSH-Schlüssel, Netz- und Cloud-Init-Stand des Baus
rm -f /etc/ssh/ssh_host_*
cloud-init clean --logs --seed --machine-id --configs all
rm -f /etc/sudoers.d/90-cloud-init-users /var/lib/dbus/machine-id /var/lib/systemd/random-seed
rm -rf /var/lib/dhcp/* /var/lib/systemd/network/* /root/.ssh /root/.bash_history /root/.cache

# Benutzer des Baus; den Benutzer «ubuntu» legt Cloud-Init beim Kunden mit dessen Schlüssel an
userdel -rf packer 2>/dev/null || true
rm -f /etc/subuid- /etc/subgid- /etc/passwd- /etc/shadow- /etc/group- /etc/gshadow-

rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*
journalctl --rotate >/dev/null 2>&1 || true
rm -rf /var/log/journal/*
find /var/log -type f -exec truncate -s 0 {} +

# Prüfung
bad=""
[[ -z "$(find / -xdev -name authorized_keys -size +0 -print -quit)" ]] || bad+=" authorized_keys"
compgen -G '/etc/ssh/ssh_host_*' >/dev/null && bad+=" ssh_host_keys"
grep -q '^packer:' /etc/passwd && bad+=" benutzer-packer"
[[ -z "$(awk -F: '$2 !~ /^[!*]/ {print $1}' /etc/shadow)" ]] || bad+=" kennwort"
[[ ! -e /opt/cmx-one ]] || bad+=" /opt/cmx-one"
if [[ -n "$bad" ]]; then echo "✗ Vorlage nicht sauber:$bad" >&2; exit 1; fi

fstrim -av || true
sync
poweroff
