/**
 * Prüfung am echten MiroTalk (Regel 98): Fremde können unter meet.<Domain> kein Meeting eröffnen, Gastgeber mit dem
 * Zugang von CMX schon, Gäste treten ohne Konto über den Einladungslink bei. Startet MiroTalk (Abbild und Umgebung aus
 * deploy/services/meet/compose.yaml) und Caddy mit der echten site.caddy in einem eigenen Compose-Projekt und räumt
 * danach auf. Nach jedem neuen MiroTalk-Digest ausführen (braucht Docker): node scripts/check-meet-protection.mjs
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const WEB = Number(process.env.MEET_CHECK_PORT ?? 18080);
const API = WEB + 1;
const web = `http://127.0.0.1:${WEB}`;
const dir = mkdtempSync(join(tmpdir(), 'cmx-meet-'));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
const compose = (...a) => sh('docker', ['compose', '-p', 'cmx-meet-check', '-f', 'compose.yaml', '-f', 'services/meet/compose.yaml', '-f', 'check.yaml', ...a], { env: { ...process.env, CMX_MEET_HOST: 'meet.test', CMX_BASE_DOMAIN: 'example.test', CMX_PUBLIC_ORIGIN: 'https://one.example.test' } });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : ` – ${detail}`}`);
};
const get = async (path, headers = {}, base = web) => {
  const r = await fetch(base + path, { redirect: 'manual', headers });
  return { status: r.status, to: r.headers.get('location') ?? '', body: await r.text() };
};
const isRoomPage = (r) => r.status === 200 && r.body.includes('RoomClient.js');

/** Socket.IO über WebSocket (Engine.IO 4), nur was die Prüfung braucht */
async function socket() {
  const ws = new WebSocket(`${web.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
  const acks = new Map();
  let n = 0;
  await new Promise((ok, fail) => {
    ws.onerror = () => fail(new Error('WebSocket nicht verbunden'));
    ws.onmessage = ({ data }) => {
      if (data.startsWith('0')) ws.send('40');
      else if (data === '2') ws.send('3');
      else if (data.startsWith('40')) ok();
      else if (data.startsWith('43')) {
        const [, id, json] = data.match(/^43(\d+)([\s\S]*)$/);
        acks.get(Number(id))?.(JSON.parse(json)[0]);
      }
    };
  });
  return {
    call: (event, payload) =>
      new Promise((ok, fail) => {
        const id = n++;
        acks.set(id, ok);
        setTimeout(() => fail(new Error(`${event}: keine Antwort`)), 10_000).unref();
        ws.send(`42${id}${JSON.stringify([event, payload])}`);
      }),
    emit: (event, payload) => ws.send(`42${JSON.stringify([event, payload])}`),
    close: () => ws.close(),
  };
}
/** wie RoomClient.js: Berechtigung holen, Raum anlegen, beitreten */
async function enter(room, name, token) {
  const q = new URLSearchParams(token ? { room } : { room, name });
  const r = await get(`/createRoomToken?${q}`, token ? { authorization: `Bearer ${token}` } : {});
  const create = r.status === 200 ? JSON.parse(r.body).token : null;
  const s = await socket();
  const created = await s.call('createRoom', { room_id: room, token: create });
  const joined = await s.call('join', { room_id: room, peer_info: { peer_id: '', peer_uuid: `u-${name}`, peer_name: name, peer_presenter: true, ...(token ? { peer_token: token } : {}) } });
  const me = joined?.peers ? JSON.parse(joined.peers).map(([, p]) => p.peer_info).find((p) => p.peer_name === name) : null;
  return { s, created, joined, inRoom: !!me, presenter: !!me?.peer_presenter };
}

try {
  mkdirSync(join(dir, 'secrets'));
  mkdirSync(join(dir, 'meet-rec'));
  chmodSync(join(dir, 'meet-rec'), 0o777);
  mkdirSync(join(dir, 'srv'));
  cpSync(join(ROOT, 'deploy/services/meet'), join(dir, 'services/meet'), { recursive: true });
  writeFileSync(join(dir, 'secrets/meet.env'), `JWT_SECRET=${'0123456789abcdef'.repeat(4)}\n`);
  const cmx = readFileSync(join(ROOT, 'deploy/cmx.sh'), 'utf8');
  const fn = cmx.match(/^meet_host_secrets\(\) \{\n[\s\S]*?\n\}\n/m)?.[0];
  if (fn) sh('bash', ['-ec', `${fn}\nmeet_host_secrets`]);
  copyFileSync(join(ROOT, 'apps/web/public/favicon.svg'), join(dir, 'srv/favicon.svg'));
  writeFileSync(join(dir, 'Caddyfile'), 'import /etc/caddy/sites/*.caddy\n');
  // Zugriffsprotokoll wie in deploy/compose.yaml (site.caddy importiert cmx_zugriffe)
  cpSync(join(ROOT, 'deploy/Caddyfile.zugriffe'), join(dir, 'Caddyfile.zugriffe'));
  writeFileSync(join(dir, 'compose.yaml'), 'services:\n  app: { image: "caddy:2-alpine", networks: [internal] }\n  web:\n    image: caddy:2-alpine\n    volumes: [ "./Caddyfile:/etc/caddy/Caddyfile:ro", "./srv:/srv:ro", "./Caddyfile.zugriffe:/etc/caddy/sites/00-zugriffe.caddy:ro" ]\n    networks: [internal]\nnetworks: { internal: {} }\n');
  writeFileSync(join(dir, 'check.yaml'), `services:\n  web:\n    environment: { CMX_MEET_HOST: ":80" }\n    ports: ["127.0.0.1:${WEB}:80"]\n  mirotalk:\n    ports: !override ["127.0.0.1:${API}:3010"]\n`);
  compose('up', '-d', '--quiet-pull', 'mirotalk', 'web');
  for (let i = 0; ; i++) {
    if ((await get('/config').catch(() => null))?.status === 200) break;
    if (i > 60) throw new Error(`MiroTalk startet nicht\n${compose('logs', '--tail', '40')}`);
    await new Promise((r) => setTimeout(r, 1000));
  }

  const env = existsSync(join(dir, 'secrets/meet-host.env')) ? Object.fromEntries(readFileSync(join(dir, 'secrets/meet-host.env'), 'utf8').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : {};
  const room = `cmx-${'a1'.repeat(16)}`;
  const other = `cmx-${'b2'.repeat(16)}`;

  console.log('Fremde');
  check('Startseite ohne Raum-Formular', !/<form/.test((await get('/')).body));
  for (const p of ['/join?room=Fremd', '/join/?room=Fremd', '/join/Fremd', '/customizeRoom', '/activeRooms', '/login', '/join?room=Fremd&token=x', '/JOIN/Fremd'])
    check(`${p} führt zur Startseite`, await get(p).then((r) => r.status === 302 && r.to === '/'), JSON.stringify(await get(p).then((r) => [r.status, r.to])));
  check('/api ist von aussen zu', (await get('/api/v1/token')).status === 403);
  const s1 = await enter('Fremd', 'Eva');
  check('kein eigener Raum über die Schnittstelle', !s1.inRoom, JSON.stringify(s1.created));
  s1.s.close();

  console.log('Gast vor dem Gastgeber');
  const first = await get(`/join?room=${room}`);
  check('Einladungslink behält den Raum', first.status === 302 && first.to.startsWith(`/join/${room}`), `${first.status} ${first.to}`);
  const wait = await get(first.to || `/join/${room}`);
  check('wartet auf den Gastgeber', wait.status === 302 && wait.to === `/whoAreYou/${room}`, `${wait.status} ${wait.to}`);
  check('Warteseite erreichbar', (await get(`/whoAreYou/${room}`)).status === 200);
  const early = await enter(room, 'Gast früh');
  check('kann den Raum nicht selbst eröffnen', !early.inRoom);
  early.s.close();

  console.log('Gastgeber aus CMX');
  const tr = await fetch(`http://127.0.0.1:${API}/api/v1/token`, { method: 'POST', headers: { authorization: env.API_KEY_SECRET ?? '', 'content-type': 'application/json' }, body: JSON.stringify({ username: env.CMX_MEET_HOST_USER, password: env.CMX_MEET_HOST_PASSWORD, presenter: true, expire: '12h' }) });
  const token = (await tr.json()).token;
  check('MiroTalk stellt CMX ein Zugangs-Token aus', !!token, String(tr.status));
  check('Raumseite öffnet', isRoomPage(await get(`/join?room=${room}&roomPassword=0&name=Ada&audio=1&video=1&token=${token}`)));
  const host = await enter(room, 'Ada', token);
  check('eröffnet den Raum als Gastgeber', host.inRoom && host.presenter, JSON.stringify(host.created));

  console.log('Gast über den Einladungslink, Gastgeber ist da (gleiche IP-Adresse)');
  check('Raumseite öffnet', isRoomPage(await get(`/join/${room}?room=${room}`)));
  const guest = await enter(room, 'Gast');
  check('tritt ohne Konto bei', guest.inRoom, JSON.stringify(guest.joined)?.slice(0, 200));
  check('ist nicht Gastgeber', !guest.presenter);
  for (const [name, h] of [['ohne Token', {}], ['falsches Token', { authorization: 'Bearer x' }], ['gefälschte IP', { authorization: 'Bearer x', 'x-forwarded-for': '127.0.0.1' }]])
    check(`keine Berechtigung für weitere Räume (${name})`, (await get(`/createRoomToken?room=${other}&name=Ada`, h)).status === 403);
  const s2 = await enter(other, 'Eva');
  check('kein eigener Raum neben dem laufenden', !s2.inRoom);
  s2.s.close();

  console.log('Aufnahme (Transkript) nur durch den Gastgeber');
  // wie der Browser des Gastgebers nach dem Beitritt (gespeicherte Einstellung „nur Gastgeber“ aus)
  host.s.emit('roomAction', { room_id: room, peer_name: 'Ada', peer_uuid: 'u-Ada', action: 'hostOnlyRecordingOff' });
  await new Promise((r) => setTimeout(r, 500));
  const byGuest = await guest.s.call('serverRecording', { action: 'start' });
  check('Gast kann nicht aufnehmen', !!byGuest.error && !(await host.s.call('serverRecording', { action: 'status' })).active, JSON.stringify(byGuest));
  const byHost = await host.s.call('serverRecording', { action: 'start' });
  check('Gastgeber startet die Aufnahme auf dem Server', byHost.active === true, JSON.stringify(byHost));
  check('Gast kann sie nicht stoppen', !!(await guest.s.call('serverRecording', { action: 'stop' })).error);
  await host.s.call('serverRecording', { action: 'stop' });
  await new Promise((r) => setTimeout(r, 1000));
  const manifest = compose('exec', '-T', 'mirotalk', 'sh', '-c', 'cat /src/app/rec/ServerRec_*/manifest.json; rm -rf /src/app/rec/ServerRec_*');
  check('Aufnahme liegt für CMX bereit (manifest.json)', manifest.includes(`"room_id": "${room}"`), manifest.slice(0, 200));

  console.log('Gastgeber geht');
  host.s.close();
  await new Promise((r) => setTimeout(r, 1000));
  check('Raumseite bleibt für Gäste offen', isRoomPage(await get(`/join/${room}`)));
  const late = await enter(room, 'Gast spät');
  check('neuer Gast tritt bei, wird nicht Gastgeber', late.inRoom && !late.presenter);
  const again = await enter(room, 'Ada', token);
  check('Gastgeber kommt als Gastgeber zurück', again.inRoom && again.presenter);
  for (const x of [guest, late, again]) x.s.close();
} catch (e) {
  failed++;
  console.error(`✗ ${e.stack ?? e}`);
} finally {
  if (!process.env.MEET_CHECK_KEEP) {
    try { compose('down', '-v', '--timeout', '2'); } catch { /* nichts gestartet */ }
    rmSync(dir, { recursive: true, force: true });
  } else console.log(dir);
}
console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen` : 'alles ok');
process.exit(failed ? 1 : 0);
