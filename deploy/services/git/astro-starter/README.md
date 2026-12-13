# Kunden-Website (CMX One)

Astro + Tailwind, Inhalte mit Keystatic. Erstellt aus der Vorlage `cmx/astro-starter`.

## Arbeiten

```bash
npm install
npm run dev     # Vorschau unter http://localhost:4321
npm run cms     # Keystatic unter http://localhost:4321/keystatic (schreibt nach src/content/)
git push        # main → CI baut → CMX One liefert aus
```

- **Eigenes Design:** Farben und Schriften in `src/styles/global.css` (`@theme`), Aufbau in `src/pages/`.
- **Starwind UI** (Komponenten zum Kopieren): `npx starwind@latest init`, dann z. B. `npx starwind@latest add button`.
- **Website mit Server** (Formulare, Shop): Art in CMX auf „mit Server“; gebaut wird dann das `Dockerfile`.
- **Geheimnisse** (SMTP, Zahlungsschlüssel) nie ins Repo – in CMX One unter der Website eintragen.
