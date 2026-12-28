#!/usr/bin/env bash
# Gebaute Vorlage prüfen: startet zwei Server daraus wie beim Kunden (Kopien, die Vorlage bleibt unverändert) und
# schaut, ob Anmeldung, Docker und cmx-start da sind, die Disk mitwächst und beide Server eigene Schlüssel haben.
#   ./check.sh build/cmx-one-<Datum>.qcow2
set -euo pipefail
img="$(readlink -f "${1:?Datei angeben}")"
accel="${CMX_ACCEL:-kvm}"
cpu=host; [[ "$accel" == kvm ]] || cpu=max
tmp="$(mktemp -d)"
cleanup() { for p in "$tmp"/*.pid; do [[ -s "$p" ]] && kill "$(cat "$p")" 2>/dev/null; done; rm -rf "$tmp"; }
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N '' -f "$tmp/id"

run() {  # run <port> <befehl>
  ssh -i "$tmp/id" -p "$1" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=20 ubuntu@127.0.0.1 "$2"
}
for n in 1 2; do
  qemu-img create -q -f qcow2 -b "$img" -F qcow2 "$tmp/$n.qcow2" 20G
  mkdir "$tmp/seed$n"
  printf 'instance-id: pruefung-%s\nlocal-hostname: pruefung-%s\n' "$n" "$n" > "$tmp/seed$n/meta-data"
  printf '#cloud-config\nssh_authorized_keys:\n  - %s\n' "$(cat "$tmp/id.pub")" > "$tmp/seed$n/user-data"
  xorriso -as mkisofs -quiet -V cidata -J -r -o "$tmp/seed$n.iso" "$tmp/seed$n" 2>/dev/null
  qemu-system-x86_64 -accel "$accel" -cpu "$cpu" -smp 2 -m 2048 -display none -daemonize -pidfile "$tmp/$n.pid" \
    -drive "file=$tmp/$n.qcow2,if=virtio" -drive "file=$tmp/seed$n.iso,media=cdrom,readonly=on" \
    -netdev "user,id=n0,hostfwd=tcp:127.0.0.1:$((22200 + n))-:22" -device virtio-net,netdev=n0
done

fail=0
expect() {  # expect <was> <befehl, der auf dem Server gelingen muss>
  if run "$port" "$2" >/dev/null 2>&1; then echo "✓ Server $n: $1"; else echo "✗ Server $n: $1"; fail=1; fi
}
for n in 1 2; do
  port=$((22200 + n))
  for _ in $(seq 1 90); do run "$port" true 2>/dev/null && break; sleep 5; done
  run "$port" 'cloud-init status --wait' >/dev/null || true
  expect "Anmeldung als ubuntu mit dem eigenen Schlüssel" 'sudo -n true'
  expect "Hinweis nach der Anmeldung" 'sudo run-parts /etc/update-motd.d | grep -q "sudo cmx-start"'
  expect "cmx-start vorhanden" 'bash -n /usr/local/bin/cmx-start'
  expect "Docker läuft" 'sudo docker info'
  expect "Disk ist auf 20 GB gewachsen" '(( $(df -Pk / | awk "NR==2 {print \$2}") > 17000000 ))'
  expect "keine Installation und kein Bau-Benutzer" '[ ! -e /opt/cmx-one ] && ! id packer'
  run "$port" 'cat /etc/machine-id; sudo cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d" " -f2; sudo cat /var/lib/docker/engine-id; echo' > "$tmp/ids$n"
done
if [[ "$(grep -c . "$tmp/ids1")" -ge 3 && -z "$(grep -Fxf "$tmp/ids1" "$tmp/ids2" | grep . || true)" ]]; then echo "✓ Beide Server haben eigene Schlüssel und Kennungen"
else echo "✗ Die Server teilen sich Schlüssel oder Kennungen"; fail=1; fi
exit "$fail"
