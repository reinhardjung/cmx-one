/**
 * SECURITY.md: Produktionsbuilds dürfen keine Mock-Anmeldung/-Daten enthalten.
 * Baut die Produktion und durchsucht das Ergebnis nach eindeutigen Mock-Markern.
 * Prüft zusätzlich, dass ein Produktionsbuild mit VITE_CMX_ADAPTER=mock abbricht.
 */
import { execSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const web = new URL('../apps/web/', import.meta.url).pathname;
execSync('npx vite build --mode production --outDir dist', { cwd: web, stdio: 'inherit' });
const MARKERS = ['Simuliert anmelden', 'cmx.mock.state', 'Mock-Steuerung', 'Testbenutzer', 'example.invalid', 'createMockApi'];
const files = [];
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
walk(join(web, 'dist'));
const hits = [];
for (const f of files.filter((f) => /\.(js|html|css)$/.test(f))) {
  const s = readFileSync(f, 'utf8');
  for (const m of MARKERS) if (s.includes(m)) hits.push(`${f}: ${m}`);
}
if (hits.length) {
  console.error('FEHLER: Mock-Bestandteile im Produktionsbuild:\n' + hits.join('\n'));
  process.exit(1);
}
const r = spawnSync('npx', ['vite', 'build', '--mode', 'production', '--outDir', 'dist-should-fail'], { cwd: web, env: { ...process.env, VITE_CMX_ADAPTER: 'mock' }, encoding: 'utf8' });
if (r.status === 0) {
  console.error('FEHLER: Produktionsbuild mit VITE_CMX_ADAPTER=mock wurde nicht abgebrochen.');
  process.exit(1);
}
console.log(`OK: ${files.length} Dateien geprüft, keine Mock-Marker. Produktionsbuild mit Mock-Adapter wird verweigert.`);
