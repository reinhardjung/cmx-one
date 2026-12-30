/**
 * System → Daten: Ordner „CSV“ im Gesamtexport (29.12.2026, Reiny, Regel 40). Dieselben Daten lesbar für Excel und andere
 * Programme: deutsche Spaltentitel, Namen statt interner Schlüssel. Der Import beachtet den Ordner nicht. Nie hinein
 * gehören Passwörter, Zugangsdaten, Tresor und geschützte Zusatzfelder.
 */
import { toCsv } from './portability/tables';

export const CSV_FOLDER = 'CSV/';

export const CSV_README = [
  'CSV-Dateien aus CMX One',
  '',
  'Hier liegen deine Daten zum Lesen in Excel und zum Übernehmen in andere Programme: je Bereich eine Datei.',
  'Trennzeichen ist das Semikolon, der Zeichensatz ist UTF-8, das Datum steht als TT.MM.JJJJ.',
  '',
  'CMX One beachtet diese Dateien beim Import nicht. Änderungen daran kommen also nicht in CMX One an.',
  'Einträge im Papierkorb, Passwörter und Zugangsdaten sind nicht enthalten.',
  '',
].join('\r\n');

/** Texte dürfen in Excel keine Formel werden; reine Nummern wie „+41 44 123 45 67“ und „-12.50“ bleiben, wie sie sind */
export function csvCell(v: string): string {
  const s = v.replace(/\r\n?/g, '\n').trim();
  return /^[=+\-@]/.test(s) && !/^[+-][\d\s()./-]*$/.test(s) ? `'${s}` : s;
}
export const csvDay = (d: string | null | undefined): string => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');

export const csvFile = (name: string, header: string[], rows: string[][]) => ({
  name: `${CSV_FOLDER}${name}.csv`,
  data: new TextEncoder().encode(toCsv(header.map(csvCell), rows.map((r) => r.map(csvCell)))),
});
export const csvReadme = () => ({ name: `${CSV_FOLDER}LIESMICH.txt`, data: new TextEncoder().encode(`\uFEFF${CSV_README}`) });
