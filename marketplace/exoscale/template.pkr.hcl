# CMX One – Server-Vorlage (QCOW2) für den Marktplatz von Exoscale. Bau und Ablauf: README.md in diesem Ordner.
# Enthält Ubuntu 24.04, Docker und den Befehl cmx-start. CMX One und die Zusatzdienste lädt erst der Installer
# auf dem Server des Kunden; in der Vorlage liegen weder Programme von Dritten noch Schlüssel oder Kennwörter.
packer {
  required_plugins {
    qemu = {
      source  = "github.com/hashicorp/qemu"
      version = "~> 1.1"
    }
  }
}

variable "accelerator" {
  type        = string
  default     = "kvm"
  description = "kvm oder tcg (ohne Hardware-Unterstützung, deutlich langsamer)"
}

variable "output_dir" {
  type    = string
  default = "build"
}

variable "name" {
  type        = string
  description = "Dateiname ohne Endung, z. B. cmx-one-20270101"
}

variable "ssh_public_key" {
  type        = string
  description = "Schlüssel nur für diesen Bau, von build.sh erzeugt"
}

variable "ssh_private_key_file" {
  type = string
}

source "qemu" "cmx" {
  iso_url      = "https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img"
  iso_checksum = "file:https://cloud-images.ubuntu.com/noble/current/SHA256SUMS"
  disk_image   = true

  # Vorgaben von Exoscale: echtes QCOW2, virtuelle Grösse mindestens 10 GB, ohne Vorbelegung
  format           = "qcow2"
  disk_size        = "10G"
  disk_interface   = "virtio"
  disk_compression = true
  net_device       = "virtio-net"

  accelerator = var.accelerator
  cpu_model   = var.accelerator == "kvm" ? "host" : "max"
  cpus        = 2
  memory      = 2048
  headless    = true

  # Nur für den Bau: Benutzer «packer» mit einem Schlüssel, den build.sh für diesen Lauf erzeugt.
  # cleanup.sh löscht ihn am Schluss wieder.
  cd_label = "cidata"
  cd_content = {
    "meta-data" = "instance-id: cmx-build\n"
    "user-data" = <<-EOT
      #cloud-config
      users:
        - name: packer
          shell: /bin/bash
          sudo: ALL=(ALL) NOPASSWD:ALL
          ssh_authorized_keys:
            - ${var.ssh_public_key}
    EOT
  }
  communicator         = "ssh"
  ssh_username         = "packer"
  ssh_private_key_file = var.ssh_private_key_file
  ssh_timeout          = "20m"

  shutdown_command = "sudo bash /tmp/cleanup.sh"
  shutdown_timeout = "10m"

  output_directory = var.output_dir
  vm_name          = "${var.name}.qcow2"
}

build {
  sources = ["source.qemu.cmx"]

  provisioner "file" {
    sources     = ["cmx-start", "motd", "cleanup.sh"]
    destination = "/tmp/"
  }
  provisioner "shell" {
    script          = "provision.sh"
    execute_command = "sudo env {{ .Vars }} bash {{ .Path }}"
  }
}
