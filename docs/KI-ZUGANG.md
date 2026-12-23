# KI-Zugang (MCP) – CMX One per Sprache steuern

Stand: 13.12.2026. Entscheid: CMX One bleibt die Wahrheit (Kunden, Server, Websites, Belege), die KI steuert.
Statt alles über die Oberfläche zu klicken, sagt man z. B. in Claude: „Schreib Kunde Sohn eine Rechnung über die
Betreuung Dezember“ oder „Leg für XY eine neue Astro-Website an – auf welchem Server ist noch Platz?“.

## Hauptclient: der eingebaute KI-Assistent (Entscheid 14.12.2026)

Die KI von CMX One ist die **lokale KI der Installation** (Ollama mit freigegebenem Qwen-Modell), nicht Claude,
ChatGPT oder ein anderer Cloud-Dienst. Sie ist als **KI-Assistent** (Menü „KI“) direkt eingebaut:

- Sie nutzt **dieselben Werkzeuge** wie die MCP-Schnittstelle unten (`TOOLS` in `apps/server/src/mcp/mcp.ts`), immer
  mit den Rechten des angemeldeten Benutzers.
- **Lesen** (suchen, Datensätze, Websites, Vorschau einer Auslieferung) führt CMX direkt aus.
- **Ändern** (anlegen, ändern, ausliefern) wird nur als **Vorschlag** gespeichert und erst nach „Freigeben“ ausgeführt –
  mit den Rechten des Freigebenden zum Zeitpunkt der Freigabe, protokolliert (`ai_chat` im Protokoll).
- Texte aus Tickets, E-Mails und Notizen gelten für die KI als nicht vertrauenswürdige Daten.
- Installationsweit läuft eine Inferenz zugleich (gemeinsame Warteschlange mit der KI-Auswertung 1.14).
- Modell: Werkzeugaufrufe brauchen ein ausreichend grosses Modell. `qwen2.5:1.5b` reicht für Zusammenfassungen,
  für den Assistenten wird mindestens `qwen2.5:7b` empfohlen (ca. 8 GB RAM frei), besser `qwen2.5:14b`.

| Teil | Wo |
|---|---|
| Schleife, Freigaben, Routen `/api/v1/ai/chats…` | `apps/server/src/ai/assistant.ts` |
| Werkzeugaufrufe zu Ollama | `ollamaToolChat` in `apps/server/src/ai/ollama.ts` |
| Gemeinsame Warteschlange | `apps/server/src/ai/queue.ts` |
| Tabellen `ai_chat`, `ai_chat_message` | `apps/server/migrations/0074_ai_assistant.sql` |
| Oberfläche | `apps/web/src/modules/assistant/Assistant.tsx` |
| Tests | `tests/server/assistant.test.ts` |

## KI-Mitarbeiter „Cemi“ (22.12.2026, Regel 117)

Bereitet Tickets vor und schreibt den Einleitungssatz des Tagesüberblicks. Anders als der Assistent hat er **keine
Werkzeuge**: Die KI füllt feste Felder aus, CMX prüft jeden Text und verwirft ihn im Zweifel. Ein Minutentakt sucht neue
Tickets der gewählten Gruppen; seine Aufträge laufen nur, wenn gerade kein Mensch die KI braucht.

| Modell | Was er kann |
|---|---|
| keine KI | Tagesüberblick, Kunde zur Mail-Domain, passender Eintrag aus „Wissen“ |
| unter 7B (`qwen2.5:1.5b`) | zusätzlich Einleitungssatz und Zusammenfassung |
| ab 7B (`qwen2.5:7b`, ca. 8 GB RAM frei) | zusätzlich Priorität und Antwortentwurf |

Gemessen auf einem Server mit 8 Kernen ohne Grafikkarte (`qwen2.5:7b`): 9 bis 23 Sekunden je Text. CMX verwirft Texte mit
fremden Schriftzeichen oder Zahlen ohne Beleg und begrenzt die Länge jeder Antwort. Entwürfe vor dem Senden immer lesen.

| Teil | Wo |
|---|---|
| Auswahl, Regeln, Prüfung der Texte | `packages/contracts/src/employee.ts` |
| Vorbereiten, Minutentakt | `apps/server/src/ai/employee.ts` |
| Routen `/api/v1/employee…` | `apps/server/src/routes/employee.ts` |
| Tabellen `ai_employee…`, `ai_day_intro`, `ai_ticket_prep…` | `apps/server/migrations/0139_ai_employee.sql` |
| Oberfläche | `apps/web/src/modules/employee/` |
| Tests | `tests/unit/employee.test.ts`, `tests/server/employee.test.ts`, `tests/e2e/employee.spec.ts` |

## Claude für Websites (23.12.2026, Regel 122)

Die einzige Stelle, an der CMX One einen fremden KI-Dienst nutzt: „Mit Claude generieren“ in Astro- und
WordPress-Instanzen. Grenzen und Datenschutz stehen in `SECURITY.md`. Der Assistent und Cemi bleiben lokal.

1. In der [Claude Console](https://platform.claude.com/) einen eigenen Workspace mit eigenem Schlüssel anlegen und dort ein
   Ausgabenlimit setzen. Abgerechnet wird über die Console, getrennt von einem Claude-Abo.
2. Einstellungen → KI-Zugang → „Claude für Websites“: Schlüssel eintragen, Limits prüfen (Vorgabe 5 USD je Lauf, 50 USD je
   Monat), den AGB zustimmen, einschalten, „Zugang prüfen“ (ruft nur die Modell-Liste ab).
3. In der Instanz unter „Website erstellen“ die Beschreibung speichern und „Mit Claude generieren“ wählen.

Modelle und Preise stehen fest in `packages/contracts/src/claude.ts` und müssen bei Preisänderungen dort angepasst werden.

| Teil | Wo |
|---|---|
| Einstellungen, Verbrauch, Zustimmung | `apps/server/src/routes/claude.ts`, Migration 0143 |
| Aufrufe an Claude, Fehlertexte | `apps/server/src/websites/claude-client.ts` |
| Ablauf eines Laufs | `apps/server/src/websites/generate.ts`, Migrationen 0144 und 0145 |
| Regeln für generierte Dateien | `apps/server/src/websites/site-rules.ts` |
| Vorgaben an Claude | `apps/server/src/websites/prompts/` |
| Oberfläche | `apps/web/src/modules/server/SiteGenerator.tsx`, `apps/web/src/shell/ClaudeSettingsPanel.tsx` |
| Tests | `tests/unit/site-rules.test.ts`, `tests/server/site-generation.test.ts`, `tests/server/claude-settings.test.ts`, `tests/e2e/site-generation*.spec.ts` |

**Externer Zugang (MCP) ist standardmässig aus.** Wer trotzdem ein fremdes MCP-Programm anbinden will, setzt
`CMX_MCP_EXTERNAL=1`; ohne diesen Schalter antwortet `/mcp` mit 404.

## Wie es funktioniert (externer Zugang, optional)

- **Endpunkt:** `POST https://<cmx>/mcp` (Model Context Protocol, Streamable HTTP, nur JSON, kein SSE).
- **Anmeldung:** persönlicher API-Schlüssel (`Authorization: Bearer cmx_…`), erstellt unter
  Einstellungen → KI-Zugang. Nur der SHA-256 wird gespeichert, der Schlüssel einmal angezeigt, Ablauf wählbar.
- **Rechte:** die des Benutzers, dem der Schlüssel gehört, zusätzlich begrenzt durch die Stufe:

| Stufe | Darf |
|---|---|
| `read` | Datensätze, Websites und Auslieferungen lesen |
| `write` | zusätzlich anlegen/ändern (Kontakte, Belege, Projekte, Aufgaben, Tickets, Termine, Zeiten, Instanzen), Websites anlegen, Auslieferung prüfen |
| `deploy` | zusätzlich Website ausliefern/zurücksetzen – nur mit `intentHash` aus der Vorschau |

- **Nie über MCP:** Löschen, Tresor, Zugangsdaten, SSH-Schlüssel, Bankkonten, Zahlungen, Terminal, Snippet-Ausführung.
- **Belege** nur mit Status `draft` oder `review`; Nummer, Bankverbindung und QR-Rechnung vergibt CMX, versendet wird in
  der Oberfläche.
- **Gleiche Wege:** Jedes Werkzeug ruft intern dieselbe Route wie die Oberfläche auf (Validierung, Datensatzrechte,
  optimistische Sperre, Protokoll). Herkunftsprüfung: Browser-Anfragen fremder Herkunft werden abgelehnt;
  10 Fehlversuche je IP in 15 Minuten sperren.

## Werkzeuge

`describe_resource`, `list_records`, `get_record`, `create_record`, `update_record`, `list_websites`, `get_website`,
`create_website`, `preview_website_deploy`, `deploy_website`.

## In Claude einbinden

Claude-App (Desktop) → Einstellungen → Entwickler → Konfiguration bearbeiten; den Eintrag aus CMX
(Einstellungen → KI-Zugang, nach dem Erstellen angezeigt) einfügen, App neu starten:

```json
{ "mcpServers": { "cmx-one": { "command": "npx", "args": ["-y", "mcp-remote", "https://one.cloudmeister.one/mcp", "--header", "Authorization: Bearer cmx_…"] } } }
```

Claude Code: `claude mcp add --transport http cmx-one https://one.cloudmeister.one/mcp --header "Authorization: Bearer cmx_…"`

## Umsetzung

| Teil | Wo |
|---|---|
| Tabelle `api_key` | `apps/server/migrations/0071_api_keys.sql` |
| Schlüssel, Prüfung, Fehlversuchsbremse | `apps/server/src/mcp/api-keys.ts` |
| MCP-Endpunkt und Werkzeuge | `apps/server/src/mcp/mcp.ts` (in `app.ts` vor dem Router, Caddy `@api … /mcp`) |
| Oberfläche | `apps/web/src/shell/ApiKeysPanel.tsx` (Einstellungen → KI-Zugang, auch im Modul Server) |
| Tests | `tests/server/mcp.test.ts`, MCP-Fall in `tests/server/websites.test.ts` |

## Später

- OAuth für MCP (dann auch als „Connector“ direkt in claude.ai ohne lokalen `mcp-remote`).
- Weitere Werkzeuge: Zeiten erfassen aus Terminen, Server bei hosttech bestellen (sobald deren API angebunden ist),
  Monitoring/Alarme abfragen.
- Routine mit der lokalen KI: neue Alarm-Tickets automatisch einschätzen und vorsortieren, Wochenbericht.
