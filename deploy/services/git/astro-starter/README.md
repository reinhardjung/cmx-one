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
- **Immer statisch:** Die Website wird zu reinem HTML gebaut. Formulare, Shop und Login laufen über CMX One, nicht in der Website.
- **Formulare:** Komponente `src/components/Formular.astro` mit der Formular-Adresse aus CMX One (Instanz-Editor → Formulare). CMX sendet jede Einsendung als E-Mail an die dort eingetragenen Empfänger.
- **Geheimnisse** (SMTP, Zahlungsschlüssel) gehören nie ins Repo und nicht in die Website.
