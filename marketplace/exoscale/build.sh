#!/usr/bin/env bash
# Vorlage bauen: ./build.sh [JJJJMMTT]   → build/cmx-one-<Datum>.qcow2 und build/image.yaml
# CMX_ACCEL=tcg, wenn der Rechner keine Hardware-Unterstützung (KVM) hat.
# CMX_SOURCE=https://… ist die Adresse, unter der die Datei später zum Abruf liegt (steht in image.yaml).
set -euo pipefail
cd "$(dirname "$0")"
stand="${1:-$(date -u +%Y%m%d)}"
[[ "$stand" =~ ^[0-9]{8}$ ]] || { echo "Stand als JJJJMMTT angeben, z. B. 20270101" >&2; exit 1; }
name="cmx-one-$stand"
rm -rf build
packer init template.pkr.hcl
keys="$(mktemp -d)"; trap 'rm -rf "$keys"' EXIT
ssh-keygen -q -t ed25519 -N '' -C cmx-build -f "$keys/id"
packer build -var "name=$name" -var "accelerator=${CMX_ACCEL:-kvm}" \
  -var "ssh_public_key=$(cat "$keys/id.pub")" -var "ssh_private_key_file=$keys/id" template.pkr.hcl

qemu-img check "build/$name.qcow2"
size="$(qemu-img info --output=json "build/$name.qcow2" | python3 -c 'import json,sys; print(json.load(sys.stdin)["virtual-size"])')"
[[ "$size" == 10737418240 ]] || { echo "Virtuelle Grösse ist $size statt 10 GiB" >&2; exit 1; }

# Angaben für Exoscale. «family» vergibt Exoscale beim ersten Mal; danach hier nie mehr ändern.
cat > build/image.yaml <<YAML
family: "CMX One"
version: "$stand"
name: "CMX One (Ubuntu 24.04)"
username: ubuntu
password: true
sshkeyenabled: true
uefi: false
size: $size
source: "${CMX_SOURCE:-}"
image: "$name.qcow2"
checksum: "$(md5sum "build/$name.qcow2" | cut -d' ' -f1)"
YAML
cat build/image.yaml
