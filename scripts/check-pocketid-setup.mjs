/**
 * Prüfung am echten Pocket ID (27.12.2026): Der Installer legt den ersten Administrator selbst an, sein einmaliger
 * Anmeldelink führt zum Passkey, und die Einrichtungsadresse, die er ohne Rückfragen nennt, stimmt für die verwendete
 * Version. Anlass: Pocket ID 3 hat /setup entfernt, install.sh nannte die Seite weiter. Startet das Abbild aus
 * deploy/compose.pocketid.yaml wie der Installer (zuerst mit kurzlebigem API-Schlüssel, dann ohne), führt die echten
 * Abschnitte aus install.sh aus und räumt auf. Nach jeder neuen Pocket-ID-Version ausführen (braucht Docker und Chromium):
 * node scripts/check-pocketid-setup.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.POCKETID_CHECK_PORT ?? 11411);
const NAME = 'cmx-pocketid-setup-check';
const base = `http://localhost:${PORT}`;
const image = readFileSync(join(ROOT, 'deploy/compose.pocketid.yaml'), 'utf8').match(/\$\{CMX_POCKETID_IMAGE:-([^}]+)\}/)[1];
const dir = mkdtempSync(join(tmpdir(), 'cmx-pocketid-'));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const cleanup = () => {
  spawnSync('docker', ['rm', '-f', NAME]);
  spawnSync('docker', ['volume', 'rm', '-f', NAME]);
};

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : ` – ${detail}`}`);
};

async function start(key) {
  // sauber anhalten: nach einem harten Ende hält Pocket ID die vorige Instanz noch für aktiv
  spawnSync('docker', ['stop', NAME]);
  spawnSync('docker', ['rm', '-f', NAME]);
  docker('run', '-d', '--name', NAME, '--label', `com.docker.compose.project=${NAME}`, '--label', 'com.docker.compose.service=pocket-id', '-p', `127.0.0.1:${PORT}:1411`, '-v', `${NAME}:/app/data`, '-e', `APP_URL=${base}`,
    '-e', `ENCRYPTION_KEY=${'cmx-pruefung-'.repeat(4)}`, '-e', `STATIC_API_KEY=${key}`, '-e', 'ANALYTICS_DISABLED=true', '-e', 'VERSION_CHECK_DISABLED=true', image);
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/.well-known/openid-configuration`).then((r) => r.ok, () => false)) return;
    if (i > 60) throw new Error(`Pocket ID startet nicht\n${docker('logs', '--tail', '30', NAME)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Die echten Abschnitte aus install.sh, Fragen und cmx.sh sind Attrappen */
const src = readFileSync(join(ROOT, 'install.sh'), 'utf8');
const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
function installer(yes = false) {
  mkdirSync(join(dir, 'deploy/secrets'), { recursive: true });
  writeFileSync(join(dir, 'deploy/.env'), `CMX_POCKETID_PORT=${PORT}\nCMX_OPERATOR_EMAIL=pruefung@example.org\n`);
  const script = `set -euo pipefail
cd '${dir}/deploy'; YES=${yes ? 1 : 0} DIR='${dir}' yellow='' login=login.beispiel.ch bold='' cyan='' grey='' off=''; export LC_ALL=C
step() { :; }; later() { warn "$*"; }; note() { echo "| $*"; }; ok() { echo "ok $*"; }; warn() { echo "warn $*"; }; spin() { echo "spin $1"; }
ask() { echo "? $1 [$2]"; case "$1" in Vorname) REPLY='Jörg "J."' ;; Nachname) REPLY=Prüfung ;; *E-Mail*) REPLY=pruefung@example.org ;; *) REPLY="$2" ;; esac; }
${src.match(/^env_line\(\) .*$/m)[0]}
${part('valid_mail()', 'ask_access() {')}
${part('# Konto des ersten Administrators', '# Postfach je Benutzer')}
${part('# Erster Administrator (27.12.2026)', '# Was ist zu fragen?')}
[[ $YES == 1 || "$(admin_state)" != open ]] || ask_admin
echo '--- Fragen gestellt'
${part('setup_url=', 'if ! SPIN_SOFT=1 spin "Container laden')}
echo '--- öffentlich'
${part('[[ "$YES" == "1" ]] || create_admin', '# ------')}
${part('show_link() {', 'echo\n}\n').replace('project=cmx-one', `project=${NAME}`)}`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

let browser;
/** Seite öffnen, Weiterleitungen abwarten: Pfad und ob dort ein Konto angelegt werden kann */
async function visit(path) {
  const page = await browser.newPage();
  await page.goto(base + path, { waitUntil: 'networkidle' });
  const res = { path: new URL(page.url()).pathname, form: await page.locator('input[autocomplete="username"]').count() > 0 };
  await page.close();
  return res;
}

try {
  cleanup();
  console.log(image);
  await start('k'.repeat(64));
  // wie pocket-setup: der Schlüssel wird benutzt (Pocket ID darf das nicht als ersten Benutzer zählen)
  await fetch(`${base}/api/admin/users`, { headers: { 'X-API-Key': 'k'.repeat(64) } });
  await start('');
  // auf den Runnern von GitHub ist Chrome vorinstalliert; anderer Browser: POCKETID_CHECK_BROWSER=/pfad
  const executablePath = process.env.POCKETID_CHECK_BROWSER;
  browser = await chromium.launch(executablePath ? { executablePath } : process.env.CI ? { channel: 'chrome' } : {});

  const auto = installer(true);
  const path = auto.out.match(/https:\/\/login\.beispiel\.ch(\/\S+)/)?.[1];
  check('ohne Rückfragen nennt der Installer die Einrichtungsadresse und legt nichts an', auto.code === 0 && !!path && !auto.out.includes('?'), auto.out);
  const open = await visit(path);
  check(`${path} zeigt die Einrichtung und leitet nicht zur Anmeldung um`, open.path === path && open.form, JSON.stringify(open));

  const run = installer();
  const [before, after] = run.out.split('--- öffentlich');
  check('nach den Fragen am Anfang fragt er nur noch am Schluss, ob es einen neuen Link braucht', (run.out.split('--- Fragen gestellt')[1].match(/^\?/gm) ?? []).length === 1, run.out);
  check('der Installer legt den Administrator an, bevor die Anmeldung öffentlich ist', run.code === 0 && before.includes('ok Administrator «joergj» angelegt'), run.out);
  check('die Einrichtungsseite ist danach für alle zu', !(await visit(path)).form);
  const link = after?.match(/http:\/\/localhost\S+\/lc\/\S+/)?.[0];
  check('er zeigt einen Anmeldelink', !!link, run.out);
  check('kein Merker bleibt zurück, ein weiterer Lauf fragt nicht nochmals', !existsSync(join(dir, 'deploy/secrets/.admin_ohne_passkey')) && !installer().out.includes('?'));

  // Link öffnen und Passkey anlegen, wie es der Partner tut (Passkey-Gerät von Chromium nachgebildet)
  const page = await browser.newPage({ locale: 'de-CH' });
  page.setDefaultTimeout(10_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(link, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('button', { name: 'Nicht angemeldet bleiben' }).click();
  await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
  let keys = [];
  for (let i = 0; i < 20 && !keys.length; i++) {
    await page.waitForTimeout(500);
    keys = (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
  }
  check('der Link meldet an, und der Passkey lässt sich anlegen', keys.length === 1, page.url());
  const second = await (await browser.newContext({ locale: 'de-CH' })).newPage();
  await second.goto(link, { waitUntil: 'networkidle' });
  await second.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await second.waitForTimeout(3000);
  const used = new URL(second.url()).pathname.startsWith('/login') && !(await second.getByRole('button', { name: 'Nicht angemeldet bleiben' }).count());
  check('der Link gilt nur einmal', used, second.url());
} catch (e) {
  failed++;
  console.error(`✗ ${e.stack ?? e}`);
} finally {
  await browser?.close();
  cleanup();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen` : 'alles ok');
process.exit(failed ? 1 : 0);
