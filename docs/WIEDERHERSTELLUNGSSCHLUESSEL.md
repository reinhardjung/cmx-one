# CMX One – Wiederherstellungsschlüssel des Betreibers

Stand: 08.12.2026 · gilt ab CMX One 0.1.7

## Worum es geht

Jede CMX-One-Installation erzeugt einen eigenen **Instanzschlüssel**. Mit ihm sind Tresor, gespeicherte
Zugangsdaten und die Zugangsdaten der Anbindungen (SMTP, Payrexx, S3 …) verschlüsselt. Er liegt auf dem Server in
`deploy/secrets/instance_key` und absichtlich **nicht** in den Sicherungen.

Bisher musstest du diesen Schlüssel bei jeder Installation von Hand sichern. **Neu:** Du hast als Betreiber
**ein einziges Schlüsselpaar** für alle Kunden:

- Den **öffentlichen Schlüssel** (`age1…`) bekommt jede Installation. Er ist nicht geheim.
- Jede Installation verschlüsselt ihren Instanzschlüssel damit zu `instance_key.age`. Diese Datei kommt automatisch
  in jede Sicherung und als Anhang in die Betreiber-Mail.
- Öffnen kann `instance_key.age` **nur dein privater Schlüssel**. Wer eine Sicherung oder die Mail stiehlt, kann
  damit nichts anfangen.

```
Kunde A ─┐                         ┌─ Sicherung (S3/Kopia)
Kunde B ─┼─ Instanzschlüssel ──age──┤  instance_key.age
Kunde C ─┘   (je Installation)  ▲   └─ Betreiber-Mail (Anhang)
                                 │
                    dein öffentlicher Schlüssel (age1…)

Wiederherstellung: instance_key.age + dein privater Schlüssel → Instanzschlüssel
```

> **Die eine Regel:** Dein privater Schlüssel öffnet im Ernstfall die Tresore aller Kunden. Er kommt nie auf
> einen Server, nie in eine Mail, nie in einen Chat, nie in ein Ticket – auch nicht zu Claude.

---

## A. Einmalig einrichten (ca. 20 Minuten)

### A1. `age` auf dem Mac installieren (Mac, Terminal)

```sh
brew install age
age --version
```

Erwartet: eine Versionsnummer (z. B. `v1.2.x`).

### A2. Schlüsselpaar erzeugen – Variante wählen

**Variante 1: YubiKey (empfohlen, wenn du einen hast).** Der private Schlüssel verlässt den YubiKey nie.

```sh
brew install age-plugin-yubikey
age-plugin-yubikey            # führt durch die Einrichtung: Slot wählen, PIN, „Touch required“ = ja
```

Am Ende zeigt das Programm zwei Dinge:
- **Recipient** (`age1yubikey1…`) = dein öffentlicher Schlüssel
- **Identity** (`AGE-PLUGIN-YUBIKEY-1…`) = Verweis auf den Schlüssel im YubiKey, kein Geheimnis an sich

Speichere beide im Passwort-Manager. Wichtig: Einen **zweiten YubiKey** genauso einrichten und dessen Recipient
ebenfalls an Claude geben (siehe A4). Sonst ist bei Verlust des YubiKeys alles weg.

**Variante 2: Passwort-Manager (ohne YubiKey).**

```sh
age-keygen -o ~/Desktop/cmx-recovery.key
```

Die Ausgabe zeigt `Public key: age1…` – das ist dein öffentlicher Schlüssel. Die Datei
`cmx-recovery.key` enthält den privaten Schlüssel (`AGE-SECRET-KEY-1…`).

### A3. Privaten Schlüssel sicher ablegen

1. Im Passwort-Manager einen Eintrag **„CMX Wiederherstellungsschlüssel (Betreiber)“** anlegen:
   - Variante 2: den ganzen Inhalt von `cmx-recovery.key` als sichere Notiz einfügen.
   - Variante 1: Recipient und Identity beider YubiKeys eintragen.
2. **Papierkopie:** Den Inhalt (Variante 2) bzw. die Identities (Variante 1) ausdrucken, Datum dazuschreiben und
   in den Safe legen. Fällt der Passwort-Manager aus, hast du ihn trotzdem.
3. Variante 2: Die Datei vom Schreibtisch **löschen und den Papierkorb leeren**. Sie soll nur noch im
   Passwort-Manager und auf Papier existieren.

### A4. Öffentlichen Schlüssel hinterlegen

Den **öffentlichen** Schlüssel (`age1…`, bei YubiKey beide Recipients) an Claude geben oder selbst in
`deploy/.env` eintragen:

```
CMX_RECOVERY_RECIPIENTS="age1… age1…"
```

Ab dann verschlüsselt jede Installation ihren Instanzschlüssel automatisch.

### A5. Einmal testen (Pflicht, ca. 5 Minuten)

Nach der nächsten Einrichtung kommt die Betreiber-Mail mit `instance_key.age` im Anhang. Auf dem Mac:

```sh
# Variante 2 (Passwort-Manager): privaten Schlüssel kurz in eine Datei legen
pbpaste > /tmp/k.txt                           # vorher den Eintrag aus dem Passwort-Manager kopieren
age -d -i /tmp/k.txt ~/Downloads/instance_key.age | shasum -a 256
rm -P /tmp/k.txt

# Variante 1 (YubiKey eingesteckt):
age -d -i <(age-plugin-yubikey --identity) ~/Downloads/instance_key.age | shasum -a 256
```

Dann auf dem Server die Prüfsumme des echten Schlüssels anzeigen lassen (Mac, Terminal):

```sh
ssh -i ~/.ssh/cmx-one cloudmeister@169.58.39.191 'sudo sha256sum /opt/cmx-one/deploy/secrets/instance_key'
```

**Beide Prüfsummen müssen gleich sein.** Dann funktioniert die Wiederherstellung. (Es wird nur die Prüfsumme
verglichen, der Schlüssel selbst erscheint nie auf dem Bildschirm.)

---

## B. Pro Installation (0 Minuten)

Nichts mehr abtippen oder kopieren. Nur kurz kontrollieren:

- [ ] Die Betreiber-Mail „CMX One <Domain>: Installation eingerichtet“ ist angekommen.
- [ ] Sie hat `instance_key.age` im Anhang.
- [ ] Mail im Kundenordner ablegen (sie enthält keine Passwörter).

Wenn ein Kunde ausdrücklich verlangt, dass du seinen Tresor **nicht** öffnen kannst: `CMX_RECOVERY_RECIPIENTS`
bei ihm leer lassen. Dann muss er seinen Instanzschlüssel selbst sichern (Installer zeigt ihn an, wie bisher).

---

## C. Regelmässig (einmal pro Jahr, ca. 10 Minuten)

- [ ] Test aus **A5** mit einer beliebigen Kundeninstallation wiederholen.
- [ ] Papierkopie im Safe noch da und lesbar?
- [ ] YubiKey-Variante: beide YubiKeys funktionieren noch (Test A5 mit jedem einmal).

---

## D. Ernstfall: Server weg, aus Sicherung wiederherstellen

Ab CMX One 1.0.83 spielt der Installer die Sicherung selbst zurück. Ausführlich steht es im Handbuch
„Sicherung und Wiederherstellung“ (Dateien → Support → Handbücher).

1. `instance_key.age` holen (aus der Betreiber-Mail) und auf dem Mac entschlüsseln. Die Ausgabe direkt in den
   Passwort-Manager legen, nicht in eine Datei (Mac, Terminal):

   ```sh
   age -d -i /tmp/k.txt instance_key.age | pbcopy
   rm -P /tmp/k.txt
   ```
2. Auf dem neuen, leeren Server den Installer starten und **Aus einer Sicherung wiederherstellen** wählen. Er fragt nach
   dem Zugang zum S3-Speicher, dem Repository-Passwort, dem gewünschten Stand und dem Instanzschlüssel. Dieselbe Domain
   verwenden, sonst gelten die Passkeys nicht mehr.
3. In CMX anmelden, Tresor öffnen: Die Einträge müssen lesbar sein.

---

## E. Was du nie tun darfst

| Nie | Warum |
|---|---|
| privaten Schlüssel auf einen Server legen | wer den Server übernimmt, hat alle Kunden |
| privaten Schlüssel per Mail, Chat, Ticket oder an Claude schicken | landet in Postfächern und Protokollen |
| nur **eine** Kopie haben (nur Passwort-Manager oder nur ein YubiKey) | Verlust = alle Tresore unlesbar |
| `instance_key.age` mit dem privaten Schlüssel zusammen aufbewahren | dann reicht ein Diebstahl |

---

## F. Status der Umsetzung

- [x] Konzept entschieden (08.12.2026)
- [ ] Du: Schritte A1–A4 (Schlüsselpaar, Ablage, öffentlichen Schlüssel an Claude)
- [x] Claude: Verschlüsselung in `services/setup.sh`, `instance_key.age` in der täglichen Sicherung
      (`cmx.sh backup`) und als Mail-Anhang, Installer fragt nach `CMX_RECOVERY_RECIPIENTS` (08.12.2026)
- [ ] Claude: `instance_key.age` zusätzlich in die Kopia-Sicherung auf S3 (sobald Kopia eingerichtet ist)
- [ ] Du: Betreiber-E-Mail für cloudmeister.one festlegen (Adresse bei einem anderen Anbieter)
- [ ] Du: Test A5 nach der ersten Mail
