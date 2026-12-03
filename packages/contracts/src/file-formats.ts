/**
 * 6.4 Dateiformate wie Altversion CMX Files (`config/office-formats.json`, VideoPlayer, TextExtractor).
 * Gemeinsame Quelle für Server, Mock und Oberfläche.
 */

/** Office-Formate je Kategorie; nur die letzte Endung zählt, Gross-/Kleinschreibung egal. */
export const OFFICE_FORMATS = {
  Textdokumente: ['doc', 'docx', 'odt', 'pages', 'rtf'],
  Tabellen: ['xls', 'xlsx', 'ods', 'numbers', 'csv'],
  Präsentationen: ['ppt', 'pptx', 'odp', 'key'],
} as const;
const OFFICE = new Set<string>(Object.values(OFFICE_FORMATS).flat());

export const fileExtension = (name: string) => {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : '';
};

/** Office-Dokument (lokal bearbeiten: herunterladen, als neue Version hochladen oder per WebDAV öffnen) */
export const isOfficeFile = (name: string, mimeType = '') => OFFICE.has(fileExtension(name)) && !/^(application\/pdf|image\/|video\/)/.test(mimeType);

/** Im Browser abspielbare Videos (Video-Player) */
export const PLAYABLE_VIDEO = /^video\/(mp4|webm|ogg|quicktime)$/;
