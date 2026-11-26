/** ADR-04: Keine JSON-/JSONB-Datenbankfelder. Prüft alle SQL-Dateien im Repository. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    if (['node_modules', '.git', 'dist', 'dist-preview'].includes(f)) continue;
    const p = join(d, f);
    statSync(p).isDirectory() ? walk(p) : p.endsWith('.sql') && files.push(p);
  }
};
walk(root);
const bad = [];
for (const f of files) {
  readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    const code = l.replace(/--.*$/, '');
    if (/\bjsonb?\b/i.test(code)) bad.push(`${f}:${i + 1}: ${l.trim()}`);
  });
}
if (bad.length) {
  console.error('FEHLER: JSON/JSONB gefunden:\n' + bad.join('\n'));
  process.exit(1);
}
console.log(`OK: ${files.length} SQL-Datei(en) ohne JSON/JSONB.`);
