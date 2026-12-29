/**
 * CMX-Plugin in Termix (Regel 164, 29.12.2026): Die einmalige Plugin-Auswahl von Termix schaltete es auf
 * cloudmeister.one aus. Der Connector erledigt die Auswahl selbst; ist das Plugin aus, schaltet CMX One es wieder ein.
 * Termix ist hier nachgestellt (Antworten wie 26.12.2), Docker ebenso.
 */
import { execFile, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
// startet echte Prozesse (bash, python3, node); auf ausgelasteten Rechnern langsamer als 5 Sekunden
vi.setConfig({ testTimeout: 30_000 });
const servers: Server[] = [];
afterEach(() => void servers.splice(0).forEach((s) => s.close()));

interface State { plugin: string; pending: boolean; picker: boolean; afterEnable: string }
async function termix(over: Partial<State>) {
  const state: State = { plugin: 'active', pending: false, picker: true, afterEnable: 'active', ...over };
  const calls: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const send = (status: number, v: unknown, h = {}) => res.writeHead(status, { 'Content-Type': 'application/json', ...h }).end(JSON.stringify(v));
      const key = `${req.method} ${req.url}`;
      if (key === 'GET /plugin-api/cmx-one/config') return state.plugin === 'active' ? send(401, {}) : send(503, { pluginId: 'cmx-one' });
      if (key === 'POST /users/auth/password/verify') {
        const ok = JSON.parse(body).password === 'geheim';
        return ok ? send(200, {}, { 'Set-Cookie': 'jwt=x; Path=/' }) : send(401, {});
      }
      if (!req.headers.cookie) return send(401, {});
      if (req.method !== 'GET' && !req.url!.startsWith('/users/')) calls.push(`${key} ${body}`);
      if (key === 'GET /plugins/onboarding') return state.picker ? send(200, { pending: state.pending }) : send(404, {});
      if (key === 'POST /plugins/onboarding/apply') state.pending = false;
      if (key === 'PATCH /plugins/cmx-one/state') state.plugin = state.afterEnable;
      if (key === 'GET /plugins') return send(200, [{ id: 'cmx-one', state: state.plugin, lastError: null }]);
      send(200, {});
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { state, calls, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const local = (text: string, base: string) => text.replaceAll('http://localhost:8080', base);

const APPLY = 'POST /plugins/onboarding/apply {"choices":{}}';
const ENABLE = 'PATCH /plugins/cmx-one/state {"enabled":true}';

describe('Connector: Modus „ensure“', () => {
  const run = (base: string, password = 'geheim') =>
    new Promise<{ code: number | null; out: string; err: string }>((done) => {
      const p = spawn(process.execPath, ['-e', local(readFileSync(join(DEPLOY, 'termix-connector.js'), 'utf8'), base)]);
      let out = '', err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => done({ code, out, err }));
      p.stdin.end(JSON.stringify({ mode: 'ensure', admin_password: password }));
    });

  it('erledigt die offene Plugin-Auswahl, ohne ein Plugin zu ändern', async () => {
    const t = await termix({ pending: true });
    expect(await run(t.base)).toMatchObject({ code: 0, out: '{"settled":true,"enabled":false}' });
    expect(t.calls).toEqual([APPLY]);
  });

  it('schaltet ein ausgeschaltetes Plugin ein; läuft alles, ändert es nichts', async () => {
    const t = await termix({ plugin: 'disabled' });
    expect((await run(t.base)).out).toBe('{"settled":false,"enabled":true}');
    expect((await run(t.base)).out).toBe('{"settled":false,"enabled":false}');
    expect(t.calls).toEqual([ENABLE]);
  });

  it('kommt mit älterem Termix ohne Plugin-Auswahl zurecht und meldet Fehlschläge', async () => {
    expect((await run((await termix({ picker: false })).base)).code).toBe(0);
    const t = await termix({ plugin: 'disabled', afterEnable: 'failed' });
    const failed = await run(t.base);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('lässt sich nicht einschalten');
    const wrong = await run(t.base, 'falsch');
    expect(wrong.code).toBe(1);
    expect(wrong.err).not.toContain('falsch');
  });
});

describe('cmx.sh termix_plugin_ensure', () => {
  /** Ordner mit der echten Funktion und einem nachgestellten docker, das „exec“ hier ausführt */
  async function box(over: Partial<State>, running = true) {
    const t = await termix(over);
    const dir = mkdtempSync(join(tmpdir(), 'cmx-termix-'));
    for (const d of ['secrets', 'bin']) mkdirSync(join(dir, d));
    cpSync(join(DEPLOY, 'termix-connector.js'), join(dir, 'termix-connector.js'));
    writeFileSync(join(dir, 'secrets/termix.json'), '{}');
    writeFileSync(join(dir, 'secrets/termix_admin'), 'geheim\n');
    const text = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');
    writeFileSync(join(dir, 'fn.sh'), `set -euo pipefail\n${/^termix_plugin_ensure\(\) \{\n[\s\S]*?^\}/m.exec(text)![0]}\ntermix_plugin_ensure\n`);
    // docker ps → Container; docker exec [-i] c node -e CODE → hier ausführen, Adresse auf das nachgestellte Termix
    writeFileSync(join(dir, 'bin/docker'), `#!/usr/bin/env bash
echo "$1" >> "${dir}/docker.log"
if [[ "$1" == ps ]]; then ${running ? 'echo c1' : ':'}; exit 0; fi
code="\${!#}"; exec "${process.execPath}" -e "\${code//http:\\/\\/localhost:8080/${t.base.replaceAll('/', '\\/')}}"
`);
    chmodSync(join(dir, 'bin/docker'), 0o755);
    const run = () =>
      new Promise<{ code: number; out: string }>((done) =>
        execFile('bash', ['fn.sh'], { cwd: dir, env: { ...process.env, CMX_TERMIX: '1', PATH: `${dir}/bin:${process.env.PATH}` } }, (e, so, se) => done({ code: e ? Number(e.code) : 0, out: so + se })),
      );
    return { ...t, dir, run, has: (f: string) => existsSync(join(dir, 'secrets', f)) };
  }

  it('erledigt einmal die Plugin-Auswahl und meldet sich danach nicht mehr an, solange das Plugin läuft', async () => {
    const b = await box({ pending: true });
    expect(await b.run()).toEqual({ code: 0, out: '' });
    expect(b.has('termix_picker_done')).toBe(true);
    b.state.pending = true; // würde bei einer weiteren Anmeldung wieder erledigt
    await b.run();
    expect(b.calls).toEqual([APPLY]);
  });

  it('schaltet das Plugin wieder ein, wenn es später ausgeschaltet wird', async () => {
    const b = await box({});
    await b.run();
    b.state.plugin = 'disabled';
    const r = await b.run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('war aus und ist wieder eingeschaltet');
    expect(b.calls).toEqual([ENABLE]);
  });

  it('macht nach einem Fehlschlag 15 Minuten Pause und versucht es dann erneut', async () => {
    const b = await box({ plugin: 'disabled', afterEnable: 'failed' });
    expect((await b.run()).code).toBe(1);
    expect(b.has('termix_picker_done')).toBe(false);
    expect((await b.run()).code).toBe(0);
    expect(b.calls).toHaveLength(1);
    const old = new Date(Date.now() - 16 * 60_000);
    utimesSync(join(b.dir, 'secrets/termix_ensure_failed'), old, old);
    b.state.afterEnable = 'active';
    expect((await b.run()).code).toBe(0);
    expect(b.has('termix_ensure_failed')).toBe(false);
    expect(b.has('termix_picker_done')).toBe(true);
  });

  it('tut nichts, wenn Termix nicht läuft (Sicherung, Update)', async () => {
    const b = await box({ plugin: 'disabled' }, false);
    expect(await b.run()).toEqual({ code: 0, out: '' });
    expect(b.calls).toEqual([]);
  });
});

it('läuft bei up, Update und in update-watch', () => {
  const cmx = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');
  expect(cmx.match(/^ {6}termix_plugin_sync \|\| true\n {6}termix_plugin_ensure \|\| true$/gm)).toHaveLength(2);
  expect(cmx).toMatch(/^ {2}update-watch\)[\s\S]{0,400}termix_plugin_ensure >> update\/watch\.log/m);
});
