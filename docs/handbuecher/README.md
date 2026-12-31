# Handbücher, die CMX One mitbringt

Jedes PDF hier liegt auf jeder Installation unter **Dateien → Support → „Handbücher“** (Regel 180). „Alarmregeln CMX One.pdf“
entsteht im Server selbst (`apps/server/src/pdf/alert-rules-pdf.ts`).

- **Neue Fassung:** Quelle in `quelle/` ändern, PDF neu erzeugen und hier ersetzen. Beim nächsten Update entsteht auf jedem
  Server eine neue Version derselben Datei.
- **Neues Handbuch:** PDF hier ablegen und in `SYSTEM_DOCS` (`apps/server/src/pdf/system-docs.ts`) eintragen. Der Schlüssel
  bleibt danach für immer gleich.
- **Nur Allgemeines:** `beispiel.ch` als Domain, keine Server, IP-Adressen, Kundendaten oder internen Notizen.

PDF erzeugen (Python-Paket `markdown` und Chrome/Chromium nötig, Pfad steht in `build.py`):

```sh
cd docs/handbuecher/quelle
python3 build.py installation.md ../installation.pdf --logo cmx-logo.png
python3 build.py web-firewall/web-firewall.md ../web-firewall.pdf --logo cmx-logo.png
(cd backup && python3 build.py backup.md ../../backup.pdf --logo ../cmx-logo.png)
cd netzwerkplan && python3 plaene.py && python3 build.py netzwerkplan.md ../../netzwerkplan.pdf --logo ../cmx-logo.png
```
