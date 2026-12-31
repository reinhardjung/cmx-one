import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error Plugin ohne Typen
import { hostScript, validateHost } from '../../deploy/termix-plugin/backend.mjs';
import { parseWafHits } from '../../apps/server/src/hostsec/parse';
import { judgeWaf, wafKind, type WafHitRow, type WafSite } from '../../apps/server/src/hostsec/waf-watch';

/** Web-Firewall auswerten (Regel 179): Abfrage auf dem Server, Trennung von Angriffen und Fehlalarmen */
const base = { installation: 'one.example.ch', host_id: 1, fingerprint: null, action: 'security_status' };
const DAY = 86_400_000;

/** nur den Teil „waf_hits“ des echten Skripts ausführen, Pfade ins Testverzeichnis gebogen */
function run(logs: Record<string, object[] | null>, since: number) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-waf-'));
  mkdirSync(join(dir, 'etc'));
  for (const [domain, lines] of Object.entries(logs)) {
    writeFileSync(join(dir, 'etc', `${domain}.caddy`), '');
    if (lines) writeFileSync(join(dir, `cmx-coraza-${domain}.log`), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n{"transaction": abgeschnitten`);
  }
  const s = hostScript(validateHost({ ...base, waf_since: since })) as string;
  const from = s.lastIndexOf('printf', s.indexOf("'waf_hits'"));
  const part = s.slice(from, s.lastIndexOf('printf', s.indexOf("'crowdsec_active'"))).replaceAll('/etc/caddy/cmx/', `${dir}/etc/`).replaceAll('/var/log/caddy/', `${dir}/`);
  return execFileSync('sh', ['-c', part], { encoding: 'utf8' });
}
const entry = (id: string, secondsAgo: number, x: { ip?: string; uri?: string; headers?: Record<string, string[]>; rules?: number[]; blocked?: boolean; score?: number } = {}) => ({
  transaction: { id, unix_timestamp: (Math.floor(Date.now() / 1000) - secondsAgo) * 1e9, client_ip: x.ip ?? '198.51.100.7', is_interrupted: x.blocked ?? false, request: { method: 'POST', uri: x.uri ?? '/kontakt?token=geheim', headers: { host: ['a.ch'], ...x.headers }, body: 'privat' } },
  messages: [...(x.rules ?? [942100, 949110]), 980170].map((r) => ({ data: { id: r, msg: r === 9900002 || r === 949110 ? `Inbound (Total Score: ${x.score ?? 15})` : 'm', data: 'Matched Data: privat' } })),
});

describe('Abfrage der Web-Firewall auf dem Server', () => {
  it('nur mit gültigem Zeitpunkt und nur beim Sicherheitsstatus; gültiges Skript', () => {
    expect(hostScript(validateHost(base))).not.toContain('waf_hits');
    const s = hostScript(validateHost({ ...base, waf_since: 1_790_000_000 })) as string;
    for (const sh of ['sh', 'bash']) execFileSync(sh, ['-n', '-c', s]);
    for (const bad of ['1', -1, 1.5, '$(id)']) expect(() => validateHost({ ...base, waf_since: bad })).toThrow('invalid_host_action');
    expect(() => validateHost({ ...base, action: 'containers', waf_since: 1 })).toThrow('invalid_host_action');
  });

  it('liefert nur Anfragen über dem Limit seit dem letzten Mal, ohne Parameter, Inhalte und Cookies', () => {
    const now = Math.floor(Date.now() / 1000);
    const out = run(
      {
        'a.ch': [
          entry('alt', 7200),
          entry('unter-limit', 60, { rules: [942100] }),
          entry('besuch', 60, { headers: { referer: ['https://a.ch/kontakt'], cookie: ['x=1; wordpress_logged_in_abc=geheim'] }, rules: [942100, 9900002], score: 10 }),
          entry('fremd', 50, { ip: '203.0.113.9', headers: { referer: ['https://a.ch.boese.example/'], cookie: ['notwordpress_logged_in_x=1'] }, blocked: true }),
          entry('fremd2', 40, { ip: '203.0.113.9', uri: '/.env' }),
          entry('gerade-eben', 0),
        ],
        'b.ch': [entry('b1', 7200)],
        'c.ch': null,
      },
      now - 3600,
    );
    expect(out).not.toMatch(/geheim|privat|token/);
    const r = parseWafHits(`\n${out}\n@@CMX:end\n`)!;
    expect(Math.abs(r.now.getTime() / 1000 - now)).toBeLessThan(15);
    expect(r.sites.get('a.ch')!.count).toBe(3);
    expect(r.sites.get('b.ch')).toEqual({ count: 0, hits: [] });
    expect(r.sites.get('c.ch')).toEqual({ count: null, hits: [] });
    expect(r.sites.get('a.ch')!.hits.map(({ tx, client, path, rules, score, loggedIn, sameSite, blocked, paths }) => ({ tx, client, path, rules, score, loggedIn, sameSite, blocked, paths }))).toEqual([
      { tx: 'besuch', client: '198.51.100.7', path: '/kontakt', rules: [942100], score: 10, loggedIn: true, sameSite: true, blocked: false, paths: 1 },
      { tx: 'fremd', client: '203.0.113.9', path: '/kontakt', rules: [942100], score: 15, loggedIn: false, sameSite: false, blocked: true, paths: 2 },
      { tx: 'fremd2', client: '203.0.113.9', path: '/.env', rules: [942100], score: 15, loggedIn: false, sameSite: false, blocked: false, paths: 2 },
    ]);
  });

  it('Antwort des Plugins der vorigen Version: nichts ausgewertet', () => {
    expect(parseWafHits('\n@@CMX:caddy\nv2\n@@CMX:end\n')).toBeNull();
  });
});

describe('Angriff oder Fehlalarm', () => {
  const now = Date.now();
  const site = (x: Partial<WafSite> = {}): WafSite => ({ domain: 'a.ch', mode: 'detection', since: new Date(now - 20 * DAY), unreadSince: null, hits: 3, instanceId: 'i', unapplied: false, overdue: false, appliedAt: null, exclusions: [], policy: 'detection', stage: 0, stageAt: new Date(now - 20 * DAY), limit: 5, version: 1, retry: false, ...x });
  const hit = (x: Partial<WafHitRow> = {}): WafHitRow => ({ domain: 'a.ch', at: new Date(now - DAY), client: 'x', path: '/kontakt', rules: [942100], loggedIn: false, sameSite: true, blocked: false, paths: 1, score: 5, ...x });
  const judge = (s: Partial<WafSite>, hits: WafHitRow[]) => judgeWaf([site(s)], hits, now)[0]!;

  it('nur Angriffe in 14 Tagen: bereit; Angriffe sind fremde Herkunft, Scanner und viele Adressen', () => {
    const attacks = [hit({ sameSite: false }), hit({ rules: [913100, 942100], client: 'y' }), hit({ paths: 5, client: 'z' })];
    expect(judge({}, attacks)).toMatchObject({ ready: true, findings: [] });
    expect(judge({ since: new Date(now - 13 * DAY) }, attacks).ready).toBe(false);
    expect(judge({ mode: 'blocking' }, attacks).ready).toBe(false);
    expect(judge({ unreadSince: new Date() }, attacks).ready).toBe(false);
    expect(judge({ unapplied: true }, attacks).ready).toBe(false);
    expect(judge({ appliedAt: new Date(now - DAY) }, attacks).ready).toBe(false);
  });

  it('zwei Besucher oder ein angemeldeter: Fehlalarm, nicht bereit; ein einzelner: unklar, hält nicht auf', () => {
    expect(judge({}, [hit(), hit({ client: 'y', rules: [942100, 941100] })])).toMatchObject({ ready: false, findings: [{ path: '/kontakt', rules: [941100, 942100], visitors: 2, sure: true }] });
    expect(judge({}, [hit({ loggedIn: true, paths: 30 })])).toMatchObject({ ready: false, findings: [{ visitors: 1, loggedIn: true, sure: true }] });
    expect(judge({}, [hit(), hit()])).toMatchObject({ ready: true, findings: [{ visitors: 1, sure: false }] });
    expect(judge({}, [hit({ at: new Date(now - 15 * DAY) }), hit({ client: 'y', at: new Date(now - 15 * DAY) })])).toMatchObject({ ready: true, findings: [] });
  });

  it('angewendete Ausnahme erledigt den Punkt, eine nur gespeicherte nicht', () => {
    const hits = [hit({ loggedIn: true })];
    const exclusions = [{ ruleId: 942100, path: '/kontakt' }];
    expect(judge({ exclusions, appliedAt: new Date(now - 3600_000) }, hits).findings).toEqual([]);
    expect(judge({ exclusions, unapplied: true }, hits).findings).toHaveLength(1);
    expect(judge({ exclusions: [{ ruleId: 942100, path: '/anders' }] }, hits).findings).toHaveLength(1);
  });

  it('Blockieren: zählt nur tatsächlich Abgewiesenes seit dem Umstellen', () => {
    const s = { mode: 'blocking' as const, since: new Date(now - 2 * DAY) };
    expect(judge(s, [hit({ loggedIn: true })]).findings).toEqual([]);
    expect(judge(s, [hit({ loggedIn: true, blocked: true, at: new Date(now - 3 * DAY) })]).findings).toEqual([]);
    expect(judge(s, [hit({ loggedIn: true, blocked: true })]).findings).toHaveLength(1);
  });

  it('Automatisch: stufenweise schärfer, nie mit offenem Befund, bei abgewiesenen Besuchern sofort zurück', () => {
    const auto = (x: Partial<WafSite> = {}) => ({ policy: 'auto' as const, ...x });
    const on = (stage: number, days: number, x: Partial<WafSite> = {}) => auto({ stage, mode: 'blocking', stageAt: new Date(now - days * DAY), ...x });
    // Beobachten: nach 3 Tagen eindeutige Angriffe; schwache Einzelfälle halten diese Stufe nicht auf, starke schon
    expect(judge(auto({ since: new Date(now - 2 * DAY) }), []).stage).toBeNull();
    expect(judge(auto({ since: new Date(now - 4 * DAY) }), [hit(), hit({ client: 'y', score: 10 }), hit({ sameSite: false, score: 40 })]).stage).toBe(1);
    expect(judge(auto(), [hit({ score: 15 })]).stage).toBeNull();
    expect(judge(auto({ exclusions: [{ ruleId: 942100, path: '/kontakt' }] }), [hit({ score: 15 })]).stage).toBe(1);
    // danach je 14 Tage
    expect(judge(on(1, 13), []).stage).toBeNull();
    expect(judge(on(1, 15), [hit()]).stage).toBe(2);
    expect(judge(on(2, 15), [hit()]).stage).toBeNull();
    expect(judge(on(2, 15), []).stage).toBe(3);
    expect(judge(on(3, 90), []).stage).toBeNull();
    expect(judge(on(2, 90, { limit: 10 }), []).stage).toBeNull();
    // zurück: bis über den Wert der abgewiesenen Anfrage, ein Einzelfall reicht nicht, Altes zählt nicht
    const bad = (x: Partial<WafHitRow> = {}) => hit({ loggedIn: true, blocked: true, at: new Date(now - 3600_000), ...x });
    expect(judge(on(3, 1), [bad()]).stage).toBe(2);
    expect(judge(on(3, 1), [bad({ score: 10 })]).stage).toBe(1);
    expect(judge(on(3, 1), [bad({ score: 20 })]).stage).toBe(0);
    expect(judge(on(3, 1), [bad({ loggedIn: false })]).stage).toBeNull();
    expect(judge(on(2, 0), [bad()]).stage).toBeNull();
    // nicht angewendet, nicht lesbar, von Hand gewählt: nichts
    for (const x of <Partial<WafSite>[]>[{ unapplied: true }, { unreadSince: new Date() }, { mode: 'off' as const }, { policy: 'blocking' as const }]) expect(judge(auto(x), []).stage).toBeNull();
  });

  it('Regeln in einfachen Worten', () => {
    expect([913100, 920270, 930120, 931100, 932160, 933100, 934100, 941100, 942100, 911100].map(wafKind)).toEqual(['Suchprogramm von Angreifern', 'ungewöhnliche Anfrage', 'Zugriff auf Dateien des Servers', 'Zugriff auf Dateien des Servers', 'Systembefehl', 'PHP-Code', 'Programmcode', 'Skript-Code', 'Datenbankbefehl', 'ungewöhnliche Anfrage']);
  });
});
