# Branding (Standardbilder)

| Datei | Verwendung |
|---|---|
| `cmx-logo.png` | Standardlogo CMX One (Wolke mit Unendlich-Schleife, aus CMX One `portal/static/logo.png`). Zugeschnittene Kopie für die Oberfläche: `apps/web/public/cmx-logo.png`. |
| `pocket-id/bahnhof-aus.png` | Anmeldung Pocket ID: Bahnhof unbeleuchtet (erste 2 Sekunden). |
| `pocket-id/bahnhof-an.png` | Anmeldung Pocket ID: Bahnhof beleuchtet (danach, bleibt stehen). |
| `pocket-id/anmeldung.png` | Daraus erzeugtes animiertes PNG (läuft einmal: 2 s aus, Überblenden, an), wird von `deploy/cmx.sh pocket-setup` als Anmeldebild in Pocket ID hochgeladen. |
| `pocket-id/avatar.png` | Standard-Avatar: Profilbild in Pocket ID für alle Benutzer ohne eigenes Bild (`pocket-setup`) und Benutzerbild unten links in CMX One (verkleinerte Kopie `apps/web/public/avatar.png`, 128 px). |

Neu erzeugen nach Änderung eines Bahnhof-Bildes: `deploy/branding.sh`.
