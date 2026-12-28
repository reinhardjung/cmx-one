import website from "./content/website.json";

/** Name der Website; steht hinter jedem Seitentitel. Pflege: src/content/website.json oder Keystatic. */
export const SITE_NAME = website.name;
/** Beschreibung für Seiten ohne eigene. */
export const SITE_DESCRIPTION = website.description;
/** Sprache nach BCP 47, für lang-Attribut und Datumsformat. */
export const SITE_LOCALE = website.locale;
/** Seiten, die nicht in Suchmaschinen und Sitemap gehören. */
export const NOINDEX_ROUTES: string[] = ["/404"];
