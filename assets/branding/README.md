# Branding (Standardbilder)

| Datei | Verwendung |
|---|---|
| `cmx-logo.png` | Standardlogo CMX One (Wolke mit Unendlich-Schleife, aus CMX One `portal/static/logo.png`). Zugeschnittene Kopie für die Oberfläche: `apps/web/public/cmx-logo.png`. |
| `pocket-id/bahnhof-aus.png` | Anmeldung Pocket ID: Bahnhof unbeleuchtet (erste 2 Sekunden). |
| `pocket-id/bahnhof-an.png` | Anmeldung Pocket ID: Bahnhof beleuchtet (danach, bleibt stehen). |
| `pocket-id/anmeldung.png` | Daraus erzeugtes animiertes PNG (läuft einmal: 2 s aus, Überblenden, an), wird von `deploy/cmx.sh pocket-setup` als Anmeldebild in Pocket ID hochgeladen. |
| `pocket-id/avatar.png` | Standard-Avatar: Profilbild in Pocket ID für alle Benutzer ohne eigenes Bild (`pocket-setup`) und Benutzerbild unten links in CMX One (verkleinerte Kopie `apps/web/public/avatar.png`, 128 px). |

Neu erzeugen nach Änderung eines Bahnhof-Bildes: `deploy/branding.sh` (braucht ffmpeg und python3), danach
`deploy/cmx.sh pocket-setup`. Das Skript richtet das unbeleuchtete Bild automatisch am beleuchteten aus
(`deploy/branding-align.py`: Skalierung und Verschiebung mit der besten Deckung der Umrisse) und stellt den Bahnhof
mittig auf eine hohe, transparente Fläche (1000 × 2382 px). Pocket ID füllt seine Bildfläche mit `object-fit: cover`;
so wird nur leerer Rand abgeschnitten und das Gebäude bleibt bei jeder Fenstergrösse ganz sichtbar. Anpassbar über
`CMX_LOGIN_IMAGE_WIDTH` (1000), `CMX_LOGIN_IMAGE_ASPECT` (0.42) und `CMX_LOGIN_IMAGE_FILL` (0.88).

Zwischenspeicher: Pocket ID liefert die Bilder stets unter derselben Adresse und erlaubt dem Browser, sie bis zu einem
Tag weiterzuverwenden. `deploy/Caddyfile.pocketid` kürzt das für `/api/application-images/*` auf 5 Minuten
(`max-age=300, must-revalidate`), damit ein neues Branding spätestens nach 5 Minuten bei allen ankommt.
