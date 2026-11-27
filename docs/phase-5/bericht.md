# Phase 5 – Pocket ID und Sicherheit: Abschlussbericht

Stand: 27.11.2026. Kein Deployment, keine produktiven Systeme berührt. Die Anmeldung wurde gegen eine **isolierte Pocket-ID-Testinstanz** geprüft: Container `cmx-pocketid-test`, v2.19.1, nur auf 127.0.0.1, synthetische Benutzer. Die bestehende lokale Pocket-ID-Installation wurde nicht verändert. Im Betrieb läuft Pocket ID auf demselben VPS wie CMX One (Phase 7).

## 1. Umgesetzter Umfang

### Anmeldung über Pocket ID (OIDC)

- **Ablauf:** Authorization Code Flow mit PKCE (S256), vertraulicher Client (`client_secret_basic`). Keine Fremdbibliothek, nur `node:crypto` und `fetch` (`apps/server/src/auth/oidc.ts`).
- **Prüfung des ID-Tokens:**
  - Signatur über die Schlüssel von Pocket ID (JWKS), neue Schlüssel werden bei Bedarf nachgeladen.
  - Nur asymmetrische Verfahren (RS*/ES*); `none` und `HS*` werden abgewiesen.
  - Geprüft werden `iss`, `aud`, `azp`, `exp`, `iat`, `nonce` und `sub`.
  - Der `iss`-Parameter in der Antwort schützt vor einer Verwechslung mit einem fremden Anbieter (Mix-Up).
- **Login-Zustand (`state`):** zufällig, nur einmal verwendbar, 10 Minuten gültig. Er ist zusätzlich an den Browser gebunden (Cookie `cmx_oidc`), das schützt vor untergeschobenen Anmeldungen (Login-CSRF). Rücksprungziele sind nur App-intern erlaubt.
- **Benutzer und Rollen:**
  - Der Benutzer wird über `sub` angelegt oder abgeglichen.
  - Die Rolle wird bei jeder Anmeldung aus den Pocket-ID-Gruppen übernommen: `cmx_admin`, `cmx_member`, `cmx_readonly`, per `CMX_OIDC_GROUP_*` umbenennbar.
  - Ohne CMX-Gruppe gibt es keinen Zugang; die Ablehnung wird protokolliert.
  - Ein lokal deaktivierter Benutzer wird abgewiesen.
- **Schutz der Tokens:**
  - Der Browser erhält nur das Sitzungscookie (HttpOnly, SameSite=Strict, Secure).
  - Access- und Refresh-Token werden verworfen.
  - Das ID-Token wird nur für die zentrale Abmeldung aufbewahrt, verschlüsselt mit AES-256-GCM unter einem eigens abgeleiteten Schlüssel (Instanzschlüssel, HKDF).
- **Abmeldung und Widerruf:**
  - Die Sitzung wird auf dem Server widerrufen; danach leitet CMX zur zentralen Abmeldung bei Pocket ID weiter (RP-Initiated Logout mit `id_token_hint`).
  - Meldet Pocket ID eine Abmeldung direkt an CMX (Back-Channel-Logout, `POST /auth/backchannel-logout`), werden alle Sitzungen dieses Benutzers widerrufen.
  - Abgelaufene Sitzungen und deaktivierte Benutzer werden bei jeder Anfrage abgewiesen.
- **Fehlerzustände:** Für „kein Zugang“, „abgebrochen“, „Anmeldung ungültig“, „Pocket ID nicht erreichbar“ und „deaktiviert“ zeigt die Anmeldeseite eine verständliche Meldung. Interne Details gehen nur ins Serverprotokoll.
- **Kein Fallback:**
  - Die Produktion startet nur mit Pocket ID, einem `https`-Issuer und einem Instanzschlüssel.
  - Die Entwicklungsanmeldung ist dort gesperrt.
  - `/auth/login` führt immer zu Pocket ID, sobald es konfiguriert ist.

### Tresor und Zugangsdaten (Entscheidungen O10/O14)

- **Schlüssel:** Jeder Benutzer hat einen eigenen 256-Bit-Datenschlüssel. Er ist mit einem aus dem Instanzschlüssel abgeleiteten Schlüssel verpackt; der Instanzschlüssel liegt nicht in der Datenbank. Jeder Chiffretext ist an Tabelle, Spalte und Datensatz gebunden (AAD).
- **Tresor:** Notizen und Dateien (`apps/server/src/routes/vault.ts`, `apps/web/src/modules/files/Vault.tsx`).
  - Titel, Notiztext, Dateiname und Dateiinhalt werden verschlüsselt gespeichert.
  - Lesen dürfen der Besitzer und Admins; jeder Admin-Zugriff wird als `access` protokolliert.
  - Ändern und Löschen darf nur der Besitzer.
  - Dateien werden vor der Auslieferung vollständig entschlüsselt und auf Echtheit geprüft.
- **Zugangsdaten:** Felder Bezeichnung, Server oder Instanz, Benutzername, Passwort, Adresse, Port und Notiz (`apps/server/src/entities.ts`, `apps/web/src/modules/server/Credentials.tsx`).
  - Benutzername, Passwort, Adresse und Notiz werden verschlüsselt gespeichert.
  - Sichtbar für Besitzer, Admins und gezielte Freigaben; ändern darf nur der Besitzer.
  - Das Passwort kommt nur über „Anzeigen“ oder „Kopieren“; jeder Abruf wird protokolliert.
  - Zugangsdaten sind vom CSV-Export ausgenommen.
- **Sichtbarkeit je Datensatz** als neue allgemeine Fähigkeit der Engine (`rowAccess`). Sie gilt in Liste, Detail, Speichern, Papierkorb, endgültigem Löschen, Suche und Duplikat. Nicht sichtbare Datensätze liefern 404, nur lesbare 403.
- **Rollen:** Mitglieder verwalten eigene Zugangsdaten (`credentials.read/write/delete`). Die Rolle `readonly` hat keinen Zugriff auf Zugangsdaten.

## 2. Tatsächlich ausgeführte Prüfungen

| Prüfung | Ergebnis |
|---|---|
| `npm run typecheck` | bestanden |
| `npm test` (Unit-Tests und Vertragssuite gegen Mock, jetzt inkl. Tresor und Zugangsdaten) | 42/42 |
| `npm run test:server` (Server und PostgreSQL) | 128/128 |
| davon OIDC gegen Test-Identitätsanbieter (`tests/server/oidc.test.ts`) | 30 |
| davon Tresor und Zugangsdaten (`tests/server/vault.test.ts`) | 11 |
| `npm run test:e2e:oidc` gegen **echtes Pocket ID** und echtes Backend, ohne Entwicklungsanmeldung | 3/3 |
| `npm run test:e2e` (Frontend Edition, Mock, inkl. Bildvergleiche) | 71/71 |
| `npm run test:e2e:backend` (Browser gegen echtes Backend) | 20/20, 3 Mock-Steuerungstests übersprungen |
| `npm run check:contracts` | kein JSON/JSONB, kein Mock im Produktionsbuild |
| `npm audit` | 0 Schwachstellen |

**Negativfälle der OIDC-Tests (gegen den Test-Identitätsanbieter):**
- Signatur gefälscht.
- `alg: none` und `HS256` (Verwechslung des Signaturverfahrens).
- Falsches `aud` oder `iss`.
- Token abgelaufen.
- Falsche `nonce` (Wiederverwendung eines Tokens).
- `sub` fehlt.
- Unbekannter Signaturschlüssel (`kid`).
- Untergeschobene Anmeldung ohne passendes Browser-Cookie; dabei wird nachweislich kein Token abgerufen.
- `state` doppelt verwendet oder abgelaufen.
- Abbruch beim Identitätsanbieter.
- Fremder `iss`-Parameter in der Antwort (Mix-Up).
- Identitätsanbieter nicht erreichbar.
- Rücksprung auf eine fremde Seite (Open Redirect).
- Ungültige Back-Channel-Logout-Tokens: falsche Signatur, ohne Ereignis, mit `nonce`, falsches `aud`.

**Positivfälle der OIDC-Tests:**
- Rücksprung zur ursprünglichen Seite.
- Rolle aus Gruppe, auch beim Gruppenwechsel.
- ID-Token nur verschlüsselt gespeichert, Access- und Refresh-Token nicht.
- Abmeldung mit `id_token_hint`.
- Back-Channel-Logout widerruft alle Sitzungen.

**Tresor und Zugangsdaten:**
- Klartext steht weder in der Datenbank noch im Audit-Protokoll noch im Dateispeicher.
- Vertauschte Chiffretexte (anderer Datensatz oder andere Spalte) und manipulierte Dateien werden erkannt.
- Mit falschem oder fehlendem Instanzschlüssel ist kein Zugriff möglich.
- Volle Rechtematrix mit vier echten OIDC-Benutzern: Besitzerin, Kollege, Admin, Nur-Lesen.
- Freigabe erteilen und wieder entziehen.
- Protokollierung von Admin-Zugriffen und Passwortabrufen.

**Bei den Tests gefundene und behobene Fehler:**
- Nach der Abmeldung lief die Web-App weiter und brach mit einem eigenen Seitenwechsel die zentrale Abmeldung bei Pocket ID ab. Nur der Test mit echtem Pocket ID hat das gezeigt.
- Der Tastatur-Test war unter Last wackelig; er wartet jetzt auf einen stabilen Fokus.

## 3. Betrieb (Vorgaben für Phase 7)

**Pocket ID:**
- OIDC-Client „CMX One“ anlegen:
  - Callback `https://<cmx-domain>/auth/callback`
  - Logout-Callback `https://<cmx-domain>/`
  - Back-Channel-Logout-URL `https://<cmx-domain>/auth/backchannel-logout`
  - PKCE aktiv
- Gruppen `cmx_admin`, `cmx_member` und `cmx_readonly` anlegen.

**Server-Umgebung:**
- `CMX_OIDC_ISSUER`, `CMX_OIDC_CLIENT_ID`, `CMX_OIDC_CLIENT_SECRET_FILE`
- `CMX_INSTANCE_KEY_FILE` (32 Byte, Base64)
- `CMX_PUBLIC_ORIGIN` (https)
- `CMX_TRUST_PROXY=1` hinter Caddy

**Instanzschlüssel:**
- Getrennt von den Datenbank-Backups sichern. Ohne ihn sind Tresor und Zugangsdaten nicht wiederherstellbar.
- Die Schlüsselrotation ist vorbereitet (Version im Format), aber noch nicht automatisiert.

## 4. Abweichungen, offene Punkte, Risiken

| Punkt | Stand / Risiko |
|---|---|
| Back-Channel-Logout mit echtem Pocket ID | Gegen den Test-Identitätsanbieter vollständig geprüft. Mit echtem Pocket ID nicht ausgelöst, weil dafür der Container den Server erreichen und ein zweiter Client beteiligt sein muss. **Nachweis auf dem VPS in Phase 7.** |
| Rollenwechsel in Pocket ID | Wirkt bei der nächsten Anmeldung; laufende Sitzungen behalten ihre Rolle bis zum Ablauf (8 h) oder zum Widerruf. Eine regelmässige Neuprüfung ohne Refresh-Token ist nicht umgesetzt. |
| Passkey-Anmeldung in den Tests | Ersetzt durch Einmal-Anmeldecodes der Pocket-ID-Admin-API. Die Passkey-Zeremonie selbst ist Sache von Pocket ID und wurde nicht getestet. |
| Bestätigungsseite von Pocket ID | v2.19.1 zeigt trotz `skipConsent` „Anmelden bei CMX One“; ein Klick ist nötig. Das ist Verhalten von Pocket ID, kein Fehler von CMX. |
| Serverseitige Verschlüsselung | Schützt gegen Datenbank- und Backup-Diebstahl, nicht gegen einen kompromittierten Server mit Instanzschlüssel. Das ist mit O14 (Admins lesen ohne Passphrase) so gewollt. |
| Schlüsselrotation | Formatversion vorhanden, Rotationswerkzeug fehlt. |
| Eigene Kryptografie-Bausteine | Nur Standardverfahren aus `node:crypto` (AES-256-GCM, HKDF-SHA256, RS256/ES256-Prüfung). Ein externes Sicherheitsreview bleibt empfohlen. |
| Mock | Tresor und Zugangsdaten sind im Mock unverschlüsselt im Browser-Speicher und klar als simulierte Daten gekennzeichnet. |
