# Sicherheitsmodell (Phase 0)

- **Isolation:** eine Installation/Datenbank je Kunde; keine Mandanten-ID, kein gemeinsamer Speicher.
- **Identität (umgesetzt Phase 5):** Pocket ID (OIDC, Code-Flow + PKCE) ausschliesslich serverseitig, Rollen aus Pocket-ID-Gruppen, RP-Initiated- und Back-Channel-Logout; Browser erhält nur ein HttpOnly-Session-Cookie. Tokens/Sessions nur als Hash gespeichert (`user_session.token_hash`), Widerruf über `revoked_at`, zentrale Abmeldung.
- **Autorisierung:** jede API-Operation prüft `<modul>.<aktion>` serverseitig; UI blendet nur aus. Nachgewiesen im Mock (Unit: `forbidden`/`unauthenticated`).
- **CSRF/Origin:** Double-Submit-Token + Origin/Referer-Prüfung für alle Mutationen.
- **Mock-Ausschluss:** Mock-Adapter und simulierte Anmeldung nur bei `__CMX_ADAPTER__='mock'`; Produktionsbuild erzwingt `http` und bricht bei `VITE_CMX_ADAPTER=mock` ab (`scripts/check-no-mock-in-prod.mjs`, bestanden).
- **Uploads:** Grössenlimit, Sperrliste ausführbarer Typen, Speicherung unter zufälligem `storage_key`, SHA-256, Virenscan mit ClamAV (umgesetzt 31.12.2026, Regel 188).
- **SSH:** nur öffentliche Schlüssel; private Schlüssel werden in UI, Adapter und DB-Constraint abgewiesen.
- **Zugangsdaten / Tresor (Entscheidung O14, umgesetzt Phase 5):** serverseitige Verschlüsselung im Ruhezustand mit Datenschlüssel je Benutzer, verpackt mit dem Instanzschlüssel ausserhalb der DB; Lesen: Besitzer, Admins (protokolliert), bei Zugangsdaten zusätzlich gezielte Freigaben; Passwortabruf nur ausdrücklich und protokolliert. Der frühere Entwurf mit Client-Verschlüsselung/Passphrase ist ersetzt.
- **Audit:** append-only `audit_log` (Anmeldung, Export, Import, CRUD).
- **KI:** nur Ollama/Qwen im privaten Netz; Rechte der Quelldaten vor Inferenz prüfen; KI-Ausgaben erhalten keine Befugnisse und führen keine Befehle aus.
- **Geheimnisse:** keine im Repo (`.gitignore` für `.env*`); Testdaten synthetisch (`*.example.invalid`, Dokumentations-IP-Bereich 192.0.2.0/24).
