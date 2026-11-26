# Sicherheitsmodell (Phase 0)

- **Isolation:** eine Installation/Datenbank je Kunde; keine Mandanten-ID, kein gemeinsamer Speicher.
- **Identität:** Pocket ID (OIDC, Code-Flow + PKCE) ausschliesslich serverseitig; Browser erhält nur ein HttpOnly-Session-Cookie. Tokens/Sessions nur als Hash gespeichert (`user_session.token_hash`), Widerruf über `revoked_at`, zentrale Abmeldung.
- **Autorisierung:** jede API-Operation prüft `<modul>.<aktion>` serverseitig; UI blendet nur aus. Nachgewiesen im Mock (Unit: `forbidden`/`unauthenticated`).
- **CSRF/Origin:** Double-Submit-Token + Origin/Referer-Prüfung für alle Mutationen.
- **Mock-Ausschluss:** Mock-Adapter und simulierte Anmeldung nur bei `__CMX_ADAPTER__='mock'`; Produktionsbuild erzwingt `http` und bricht bei `VITE_CMX_ADAPTER=mock` ab (`scripts/check-no-mock-in-prod.mjs`, bestanden).
- **Uploads:** Grössenlimit, Sperrliste ausführbarer Typen, Speicherung unter zufälligem `storage_key`, SHA-256, Virenscan-Option (Phase 6).
- **SSH:** nur öffentliche Schlüssel; private Schlüssel werden in UI, Adapter und DB-Constraint abgewiesen.
- **Zugangsdaten / Tresor:** keine provisorische Lösung. Tresor: Client-Verschlüsselung, Server speichert nur Chiffrat und verpackte Schlüssel (`vault`, `vault_entry`).
- **Audit:** append-only `audit_log` (Anmeldung, Export, Import, CRUD).
- **KI:** nur Ollama/Qwen im privaten Netz; Rechte der Quelldaten vor Inferenz prüfen; KI-Ausgaben erhalten keine Befugnisse und führen keine Befehle aus.
- **Geheimnisse:** keine im Repo (`.gitignore` für `.env*`); Testdaten synthetisch (`*.example.invalid`, Dokumentations-IP-Bereich 192.0.2.0/24).
