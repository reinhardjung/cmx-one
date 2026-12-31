/**
 * Web-Firewall auswerten (31.12.2026, Reiny, Regel 179, Alarmregeln S5/S6): CMX One liest mit dem stündlichen
 * Sicherheitsstatus die Treffer der Web-Firewall jeder Website, trennt Angriffe von Fehlalarmen bei echten Besuchern
 * und führt daraus ein Ticket je Server. Im Modus „Automatisch“ (Regel 184) stellt es die Web-Firewall in drei Stufen schärfer
 * und sofort wieder zurück, wenn wahrscheinlich echte Besucher abgewiesen werden. Ausnahmen trägt es nie selbst ein.
 */
import { EXACT_PATH_RE, regionNumber, WAF_STAGE_LIMITS, WAF_STAGE_TEXT, wafEffective, type WafMode } from '@cmx/contracts';
import { createHmac } from 'node:crypto';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import type { WafRead } from './parse';
import { addServerNote } from './actions';
import { enqueueServerJob } from './jobs';
import { reportState } from './state-ticket';

/** so lange läuft die Erkennung ohne Fehlalarm, bevor CMX One das Blockieren vorschlägt */
export const WAF_QUIET_DAYS = 14;
/** „Automatisch“: so viele Tage je Stufe ohne Fehlalarm bis zur nächsten; eindeutige Angriffe früh */
export const WAF_STAGE_DAYS = [3, 14, 14] as const;
/** nach dem Anwenden neuer Ausnahmen noch so lange beobachten */
const WAF_SETTLE_DAYS = 3;
/** ein älterer Lesestand hätte Lücken: Beobachtung beginnt neu */
const MAX_GAP_DAYS = 6;
const UNREAD_DAYS = 3;
const KEEP_DAYS = 15;
/** so viele verschiedene beanstandete Pfade derselben Adresse sprechen für ein Suchprogramm von Angreifern */
const SCANNER_PATHS = 5;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ Lesestand */
/** ab hier lesen (Unixsekunden, Uhr des Servers); beim ersten Mal die letzten 7 Tage */
export async function wafSince(db: Db, serverId: string): Promise<number> {
  const at = (await db.query('SELECT waf_read_at FROM host_security WHERE server_id = $1', [serverId])).rows[0]?.waf_read_at as Date | null | undefined;
  return Math.floor(Math.max(at ? new Date(at).getTime() : 0, Date.now() - 7 * DAY) / 1000);
}

/** Treffer speichern (in der Transaktion des Sicherheitsstatus) */
export async function storeWaf(tx: Tx, config: Pick<ServerConfig, 'instanceKey'>, serverId: string, domains: { domain: string; wafMode: string; imported: boolean }[], read: WafRead): Promise<void> {
  const prev = (await tx.query('SELECT waf_read_at FROM host_security WHERE server_id = $1', [serverId])).rows[0]?.waf_read_at as Date | null;
  const gap = !!prev && read.now.getTime() - new Date(prev).getTime() > MAX_GAP_DAYS * DAY;
  const live = domains.filter((d) => d.imported && (d.wafMode === 'detection' || d.wafMode === 'blocking') && read.sites.has(d.domain));
  await tx.query('DELETE FROM waf_site WHERE server_id = $1 AND domain <> ALL($2)', [serverId, live.map((d) => d.domain)]);
  await tx.query('DELETE FROM waf_hit WHERE server_id = $1 AND (domain <> ALL($2) OR at < now() - make_interval(days => $3))', [serverId, live.map((d) => d.domain), KEEP_DAYS]);
  for (const d of live) {
    const s = read.sites.get(d.domain)!;
    // Moduswechsel, unlesbares Protokoll und Lücken beginnen die Beobachtung neu
    await tx.query(
      `INSERT INTO waf_site AS w (server_id, domain, mode, unread_since, hits) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END, $5)
       ON CONFLICT (server_id, domain) DO UPDATE SET mode = $3,
         since = CASE WHEN w.mode <> $3 OR $4 OR $6 THEN now() ELSE w.since END,
         hits = CASE WHEN w.mode <> $3 OR $4 OR $6 THEN $5 ELSE w.hits + $5 END,
         unread_since = CASE WHEN $4 THEN coalesce(w.unread_since, now()) END`,
      [serverId, d.domain, d.wafMode, s.count === null, s.count ?? 0, gap],
    );
    for (const h of s.hits)
      await tx.query('INSERT INTO waf_hit (server_id, domain, tx, at, client, path, rules, logged_in, same_site, blocked, paths, score) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING', [
        serverId,
        d.domain,
        h.tx,
        h.at,
        // Besucher nur als Prüfwert: Es zählt, ob es verschiedene sind, nicht wer
        createHmac('sha256', config.instanceKey ?? 'cmx-dev').update(`waf-client:${h.client}`).digest().subarray(0, 16),
        h.path,
        h.rules,
        h.loggedIn,
        h.sameSite,
        h.blocked,
        h.paths,
        h.score,
      ]);
  }
  await tx.query('UPDATE host_security SET waf_read_at = $2 WHERE server_id = $1', [serverId, read.now]);
}

/* ------------------------------------------------------------------ Auswertung */
export interface WafSite {
  domain: string;
  mode: 'detection' | 'blocking';
  since: Date;
  unreadSince: Date | null;
  hits: number;
  instanceId: string;
  /** in CMX One gespeicherte, aber noch nicht angewendete Richtlinie */
  unapplied: boolean;
  /** … und zwar seit mehr als einem Tag */
  overdue: boolean;
  appliedAt: Date | null;
  exclusions: { ruleId: number; path: string }[];
  /** eingestellter Modus; auto = CMX One stellt selbst schärfer */
  policy: WafMode;
  stage: number;
  stageAt: Date;
  /** eingestelltes Limit (Vorgabe 5) */
  limit: number;
  version: number;
  /** von CMX One selbst gestellt, auf dem Server aber noch nicht angewendet */
  retry: boolean;
}
export interface WafHitRow {
  domain: string;
  at: Date;
  client: string;
  path: string;
  rules: number[];
  loggedIn: boolean;
  sameSite: boolean;
  blocked: boolean;
  paths: number;
  score: number;
}
export interface WafFinding {
  domain: string;
  path: string;
  rules: number[];
  visitors: number;
  loggedIn: boolean;
  /** false = nur ein einzelner, nicht angemeldeter Besucher */
  sure: boolean;
  score: number;
  /** tatsächlich abgewiesen (seit wann die Stufe gilt: `recent`) */
  blocked: boolean;
  recent: boolean;
}
export interface WafVerdict {
  site: WafSite;
  ready: boolean;
  findings: WafFinding[];
  /** neue Stufe im Modus „Automatisch“, null = bleibt */
  stage: number | null;
}

/** sieht nach einem echten Besucher aus: kam von einer Seite der Website selbst und klopft nicht viele Adressen ab */
const visitor = (h: WafHitRow) => h.sameSite && !h.rules.some((r) => r >= 913_000 && r < 914_000) && (h.loggedIn || h.paths < SCANNER_PATHS);

export function judgeWaf(sites: WafSite[], hits: WafHitRow[], now = Date.now()): WafVerdict[] {
  return sites.map((site) => {
    // Gespeicherte Ausnahmen zählen erst, wenn sie angewendet sind; bis dahin gilt, was seit dem letzten Anwenden kam
    const auto = site.policy === 'auto';
    const from = Math.max(now - WAF_QUIET_DAYS * DAY, site.mode === 'blocking' && !auto ? site.since.getTime() : 0, site.unapplied ? (site.appliedAt?.getTime() ?? 0) : 0);
    const exclusions = site.unapplied ? [] : site.exclusions;
    const groups = new Map<string, { rules: Set<number>; clients: Set<string>; loggedIn: boolean; score: number; blocked: boolean; recent: boolean }>();
    for (const h of hits) {
      if (h.domain !== site.domain || h.at.getTime() < from || !visitor(h) || (site.mode === 'blocking' && !auto && !h.blocked)) continue;
      const rules = h.rules.filter((r) => !exclusions.some((x) => x.ruleId === r && x.path === h.path));
      if (!rules.length) continue;
      const g = groups.get(h.path) ?? { rules: new Set(), clients: new Set(), loggedIn: false, score: 0, blocked: false, recent: false };
      rules.forEach((r) => g.rules.add(r));
      g.clients.add(h.client);
      g.loggedIn ||= h.loggedIn;
      g.score = Math.max(g.score, h.score);
      g.blocked ||= h.blocked;
      g.recent ||= h.blocked && h.at.getTime() > site.stageAt.getTime();
      groups.set(h.path, g);
    }
    const findings = [...groups].map(([path, g]) => ({ domain: site.domain, path, rules: [...g.rules].sort((a, b) => a - b), visitors: g.clients.size, loggedIn: g.loggedIn, sure: g.loggedIn || g.clients.size > 1, score: g.score, blocked: g.blocked, recent: g.recent }));
    findings.sort((a, b) => Number(b.sure) - Number(a.sure) || b.visitors - a.visitors || a.path.localeCompare(b.path));
    const ready =
      site.mode === 'detection' &&
      !auto &&
      !site.unreadSince &&
      !site.unapplied &&
      now - site.since.getTime() >= WAF_QUIET_DAYS * DAY &&
      (!site.appliedAt || now - site.appliedAt.getTime() >= WAF_SETTLE_DAYS * DAY) &&
      !findings.some((f) => f.sure);
    return { site, ready, findings, stage: auto ? nextStage(site, findings, now) : null };
  });
}

/** „Automatisch“: nächste Stufe, zurück bei abgewiesenen echten Besuchern, sonst null */
function nextStage(site: WafSite, findings: WafFinding[], now: number): number | null {
  // Gespeichertes, das noch niemand freigegeben hat, wendet CMX One nicht nebenbei mit an
  if (site.unapplied) return null;
  const at = (stage: number) => wafEffective({ wafMode: 'auto', anomalyThreshold: site.limit }, stage).threshold;
  const hurt = findings.filter((f) => f.sure && f.recent);
  if (site.stage > 0 && hurt.length) {
    const score = Math.max(...hurt.map((f) => f.score));
    for (let s = site.stage - 1; s > 0; s--) if (at(s) > score) return s;
    return 0;
  }
  const next = site.stage + 1;
  if (next >= WAF_STAGE_LIMITS.length || (site.stage > 0 && at(next) === at(site.stage))) return null;
  // erst, wenn die jetzige Stufe auf dem Server wirklich gilt und lückenlos beobachtet ist
  if (site.unreadSince || site.mode !== (site.stage ? 'blocking' : 'detection')) return null;
  if (now - Math.max(site.since.getTime(), site.stage ? site.stageAt.getTime() : 0, site.appliedAt?.getTime() ?? 0) < WAF_STAGE_DAYS[site.stage]! * DAY) return null;
  // auch ein Einzelfall hält auf: Lieber später blockieren als einen Besucher abweisen
  return findings.some((f) => f.score >= at(next)) ? null : next;
}

/** eine Website je Durchgang umstellen (danach wird der Server gleich neu gelesen); zurückstellen geht vor */
async function applyStage(db: Db, serverId: string, all: WafVerdict[]): Promise<void> {
  // eigene Umstellung kam nicht durch (Server besetzt oder kurz weg): nochmals anwenden, nie Gespeichertes von Personen
  const open = all.find((x) => x.site.retry);
  if (open) {
    await enqueueServerJob(db, serverId, 'waf_apply', { instanceId: open.site.instanceId, policyVersion: open.site.version }).catch(busy);
    return;
  }
  const back = all.find((x) => x.stage !== null && x.stage < x.site.stage);
  const v = back ?? all.find((x) => x.stage !== null);
  if (!v) return;
  await withTx(db, async (tx) => {
    const p = (
      await tx.query(
        `INSERT INTO instance_security_policy (instance_id, version, waf_stage, self_set) VALUES ($1, 1, $2, true)
         ON CONFLICT (instance_id) DO UPDATE SET waf_stage = $2, waf_stage_at = now(), version = instance_security_policy.version + 1, updated_at = now(), updated_by = NULL, self_set = true
           WHERE instance_security_policy.waf_mode = 'auto' AND instance_security_policy.version = instance_security_policy.applied_version
         RETURNING version`,
        [v.site.instanceId, v.stage],
      )
    ).rows[0];
    if (p) await enqueueServerJob(tx, serverId, 'waf_apply', { instanceId: v.site.instanceId, policyVersion: p.version });
  }).catch(busy);
}

/** auf dem Server läuft gerade ein anderer ändernder Auftrag: beim nächsten Lesen */
function busy(e: unknown): void {
  if ((e as { code?: string }).code !== '23505') throw e;
}

/** Notiz am Server, nachdem die neue Stufe auf dem Server gilt */
export async function wafStageNote(q: Queryable, serverId: string, instanceId: string): Promise<void> {
  const r = (await q.query('SELECT i.domain, p.waf_stage FROM instance i JOIN instance_security_policy p ON p.instance_id = i.id WHERE i.id = $1', [instanceId])).rows[0];
  if (r) await addServerNote(q, serverId, `Web-Firewall von ${r.domain}: ${WAF_STAGE_TEXT[r.waf_stage as 0]} (Stufe ${r.waf_stage} von 3, von CMX One selbst eingestellt).`);
}

/* ------------------------------------------------------------------ Texte */
const KINDS: [number, string][] = [
  [913_000, 'Suchprogramm von Angreifern'],
  [920_000, 'ungewöhnliche Anfrage'],
  [930_000, 'Zugriff auf Dateien des Servers'],
  [932_000, 'Systembefehl'],
  [933_000, 'PHP-Code'],
  [934_000, 'Programmcode'],
  [941_000, 'Skript-Code'],
  [942_000, 'Datenbankbefehl'],
  [943_000, 'fremde Anmeldung'],
  [944_000, 'Java-Code'],
];
/** wofür die Web-Firewall die Eingabe gehalten hat, in einfachen Worten */
export const wafKind = (rule: number): string => KINDS.filter(([from]) => rule >= from).at(-1)?.[1] ?? 'ungewöhnliche Anfrage';
const kinds = (rules: number[]) => [...new Set(rules.map(wafKind))].join(', ');
const list = (x: string[]) => (x.length > 5 ? `${x.slice(0, 5).join(', ')} und ${x.length - 5} weitere` : x.length > 1 ? `${x.slice(0, -1).join(', ')} und ${x.at(-1)}` : (x[0] ?? ''));
const who = (f: WafFinding) => (f.loggedIn ? (f.visitors > 1 ? `${f.visitors} Besucher, davon mindestens einer angemeldet` : 'ein angemeldeter Benutzer') : f.visitors > 1 ? `${f.visitors} verschiedene Besucher` : 'ein einzelner Besucher');
const CARD = 'Öffne unten die Website, dann in der Karte «WAF und GeoBlocking» den Punkt «Erweitert»';
const APPLY = 'klicke auf «Richtlinie speichern», dann auf «Auf Server anwenden» und auf «Freigeben und ausführen»';
const findingLine = (f: WafFinding, verb: string) =>
  `${f.domain}${f.path}: ${who(f)} ${f.loggedIn || f.visitors < 2 ? 'wurde' : 'wurden'} ${verb} (gehalten für: ${kinds(f.rules)}). ${EXACT_PATH_RE.test(f.path) ? `Ausnahme: Genauer Pfad ${f.path}, CRS-Regel ${f.rules.slice(0, 12).join(' / ')}${f.rules.length > 12 ? ' und weitere' : ''}` : 'Für diese Adresse ist keine Ausnahme möglich, sie enthält Sonderzeichen.'}`;

/* ------------------------------------------------------------------ Tickets */
export async function evaluateWaf(db: Db, config: ServerConfig, serverId: string): Promise<void> {
  const server = (await db.query('SELECT name FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0] as { name: string } | undefined;
  if (!server) return;
  // nur Websites, die in CMX One als Instanz stehen: Nur dort lässt sich etwas einstellen
  const rows = (
    await db.query(
      `SELECT DISTINCT ON (w.domain) w.domain, w.mode, w.since, w.unread_since, w.hits, i.id AS instance_id, p.applied_at, coalesce(p.waf_mode, 'auto') AS policy, coalesce(p.waf_stage, 0) AS stage, coalesce(p.waf_stage_at, w.since) AS stage_at, coalesce(p.anomaly_threshold, 5) AS threshold, coalesce(p.version, 0) AS version, coalesce(p.version > coalesce(p.applied_version, 0), false) AS unapplied, coalesce(p.self_set, false) AS self_set, coalesce(p.updated_at < now() - interval '1 day', false) AS stale,
              coalesce((SELECT json_agg(json_build_object('ruleId', x.rule_id, 'path', x.exact_path)) FROM instance_waf_exclusion x WHERE x.instance_id = i.id), '[]') AS exclusions
         FROM waf_site w JOIN instance i ON i.server_id = w.server_id AND i.deleted_at IS NULL
              AND regexp_replace(regexp_replace(lower(btrim(i.domain)), '^https?://', ''), '/.*$', '') = w.domain
         LEFT JOIN instance_security_policy p ON p.instance_id = i.id
        WHERE w.server_id = $1 ORDER BY w.domain, i.created_at`,
      [serverId],
    )
  ).rows;
  const sites: WafSite[] = rows.map((r) => ({ domain: r.domain, mode: r.mode, since: new Date(r.since), unreadSince: r.unread_since ? new Date(r.unread_since) : null, hits: Number(r.hits), instanceId: r.instance_id, unapplied: r.unapplied, overdue: r.unapplied && r.stale, appliedAt: r.applied_at ? new Date(r.applied_at) : null, exclusions: r.exclusions, policy: r.policy, stage: r.stage, stageAt: new Date(r.stage_at), limit: r.threshold, version: r.version, retry: r.unapplied && r.self_set }));
  const hits: WafHitRow[] = (await db.query("SELECT domain, at, encode(client, 'hex') AS client, path, rules, logged_in, same_site, blocked, paths, score FROM waf_hit WHERE server_id = $1 AND same_site", [serverId])).rows.map((r) => ({ domain: r.domain, at: new Date(r.at), client: r.client, path: r.path, rules: r.rules, loggedIn: r.logged_in, sameSite: r.same_site, blocked: r.blocked, paths: r.paths, score: r.score }));
  const v = judgeWaf(sites, hits);
  await wafTicket(db, config, serverId, server.name, v);
  await blockTicket(db, config, serverId, server.name, v);
  await applyStage(db, serverId, v);
}

/** S5: bereit zum Blockieren, mögliche Fehlalarme, nicht angewendete Richtlinie, Protokoll nicht lesbar */
async function wafTicket(db: Db, config: ServerConfig, serverId: string, name: string, all: WafVerdict[]) {
  const detection = all.filter((x) => x.site.mode === 'detection' || x.site.policy === 'auto');
  const ready = detection.filter((x) => x.ready);
  const wrong = detection.flatMap((x) => x.findings.filter((f) => f.sure && !(x.site.policy === 'auto' && f.blocked)));
  const unapplied = all.filter((x) => x.site.overdue);
  const unread = all.filter((x) => x.site.unreadSince && Date.now() - x.site.unreadSince.getTime() > UNREAD_DAYS * DAY);
  const names = (x: WafVerdict[]) => list(x.map((s) => s.site.domain));
  const involved = all.filter((x) => ready.includes(x) || unapplied.includes(x) || unread.includes(x) || wrong.some((f) => f.domain === x.site.domain));
  const what = [
    ready.length ? `Bereit: Die Web-Firewall hat auf ${names(ready)} ${WAF_QUIET_DAYS} Tage lang nur beobachtet und dabei keinen Fehlalarm bei echten Besuchern gefunden. Sie kann dort jetzt Angriffe abweisen, statt sie nur aufzuschreiben.` : '',
    wrong.length ? `Wahrscheinlich Fehlalarm: Auf ${list([...new Set(wrong.map((f) => f.domain))])} hätte die Web-Firewall echte Besucher abgewiesen. Im Moment schreibt sie das nur auf, es wurde niemand gestört. Strenger wird sie dort erst, wenn das geklärt ist.` : '',
    unapplied.length ? `Noch nicht aktiv: Für ${names(unapplied)} ist in CMX One eine Einstellung der Web-Firewall gespeichert, die auf dem Server noch nicht angewendet ist.` : '',
    unread.length ? `Nicht lesbar: CMX One kann das Protokoll der Web-Firewall von ${names(unread)} seit einigen Tagen nicht lesen und bemerkt dort keine Fehlalarme.` : '',
  ];
  const todo = [
    ready.length ? `Einschalten: ${CARD}. Wähle bei «WAF-Modus» den Wert «Automatisch (empfohlen)», ${APPLY}. CMX One weist dann zuerst nur eindeutige Angriffe ab und wird stufenweise strenger.` : '',
    wrong.length ? `Fehlalarm: Kennst du die Seite und war das normale Arbeit auf der Website, dann trage die Ausnahme ein, die unten steht: ${CARD}. Klicke auf «Ausnahme hinzufügen», trage je CRS-Regel den genauen Pfad und eine Begründung ein, ${APPLY}. Kommt dir die Seite fremd vor, trage nichts ein. Ohne neue Fälle verschwindet der Punkt nach ${WAF_QUIET_DAYS} Tagen von selbst.` : '',
    unapplied.length ? `Anwenden: ${CARD}. Klicke auf «Auf Server anwenden» und auf «Freigeben und ausführen».` : '',
    unread.length ? 'Protokoll: Öffne den Server und klicke in der Karte «Hosting» auf «Erneut vorbereiten».' : '',
    'Das Ticket schliesst sich von selbst, sobald alles erledigt ist.',
  ];
  const unsure = ready.flatMap((x) => x.findings.filter((f) => !f.sure));
  await reportState(db, config, {
    key: `waf:${serverId}`,
    resource: name,
    serverId,
    instanceIds: involved.map((x) => x.site.instanceId),
    items: [
      ...ready.map((x) => ({ key: `ready|${x.site.domain}`, news: `${x.site.domain} ist bereit zum Blockieren.` })),
      ...wrong.map((f) => ({ key: `wrong|${f.domain}|${f.path}|${f.rules.join(',')}`, news: `Wahrscheinlich ein Fehlalarm auf ${f.domain}${f.path}.` })),
      ...unapplied.map((x) => ({ key: `unapplied|${x.site.domain}`, news: `Die Einstellung für ${x.site.domain} ist noch nicht angewendet.` })),
      ...unread.map((x) => ({ key: `unread|${x.site.domain}`, news: `Das Protokoll von ${x.site.domain} ist nicht lesbar.` })),
    ],
    summary: ready.length ? `Web-Firewall kann jetzt blockieren (${name})` : wrong.length ? `Web-Firewall: Fehlalarm prüfen (${name})` : unapplied.length ? `Web-Firewall: Einstellung noch nicht angewendet (${name})` : `Web-Firewall: Protokoll nicht lesbar (${name})`,
    what: what.filter(Boolean).join('\n'),
    todo: todo.filter(Boolean).join('\n'),
    details: [
      ...ready.map((x) => `${x.site.domain}: ${x.site.hits ? `${regionNumber(x.site.hits)} verdächtige Anfragen in der Beobachtungszeit, keine davon sieht nach echten Besuchern aus` : 'in der Beobachtungszeit keine verdächtige Anfrage'}`),
      ...unsure.slice(0, 5).map((f) => `Unklar, ein Einzelfall: ${findingLine(f, 'beanstandet')}`),
      ...wrong.slice(0, 15).map((f) => findingLine(f, 'beanstandet')),
      ...(wrong.length > 15 ? [`und ${wrong.length - 15} weitere Seiten`] : []),
    ],
    severity: 'info',
    priority: 'normal',
    closed: { summary: `Web-Firewall: alles erledigt (${name})`, message: `Bei der Web-Firewall auf «${name}» ist nichts mehr zu tun.` },
  });
}

/** S6: „Blockieren“ ist eingeschaltet und weist wahrscheinlich echte Besucher ab */
async function blockTicket(db: Db, config: ServerConfig, serverId: string, name: string, all: WafVerdict[]) {
  const wrong = all.filter((x) => x.site.mode === 'blocking' || x.site.policy === 'auto').flatMap((x) => x.findings.filter((f) => f.sure && f.blocked));
  const auto = [...new Set(wrong.map((f) => f.domain))].filter((d) => all.some((x) => x.site.domain === d && x.site.policy === 'auto'));
  const byHand = wrong.some((f) => !auto.includes(f.domain));
  const domains = [...new Set(wrong.map((f) => f.domain))];
  await reportState(db, config, {
    key: `wafblock:${serverId}`,
    resource: name,
    serverId,
    instanceIds: all.filter((x) => domains.includes(x.site.domain)).map((x) => x.site.instanceId),
    items: wrong.map((f) => ({ key: `${f.domain}|${f.path}|${f.rules.join(',')}`, news: `Auch auf ${f.domain}${f.path} wurden wahrscheinlich echte Besucher abgewiesen.` })),
    summary: `Web-Firewall weist wahrscheinlich echte Besucher ab (${name})`,
    what: [`Die Web-Firewall hat auf ${list(domains)} wahrscheinlich echte Besucher abgewiesen. Sie haben eine Fehlermeldung statt der Seite gesehen.`, auto.length ? `CMX One stellt sie auf ${list(auto)} von selbst zurück, danach kommen diese Besucher wieder durch.` : ''].filter(Boolean).join('\n'),
    todo: [
      byHand ? `Schnellste Hilfe: ${CARD}. Wähle bei «WAF-Modus» den Wert «Automatisch (empfohlen)», ${APPLY}. Danach kommt wieder jeder durch, und CMX One wird erst später wieder strenger.` : '',
      `Dauerhaft: Kennst du die Seite und war das normale Arbeit auf der Website: ${CARD}. Klicke auf «Ausnahme hinzufügen», trage je CRS-Regel den genauen Pfad und eine Begründung ein, ${APPLY}.`,
      `Das Ticket schliesst sich von selbst, sobald eine Ausnahme gilt oder ${WAF_QUIET_DAYS} Tage lang nichts mehr vorkam.`,
    ].filter(Boolean).join('\n'),
    details: [...wrong.slice(0, 15).map((f) => findingLine(f, 'abgewiesen')), ...(wrong.length > 15 ? [`und ${wrong.length - 15} weitere Seiten`] : [])],
    severity: 'warning',
    priority: 'high',
    closed: { summary: `Web-Firewall weist keine echten Besucher mehr ab (${name})`, message: `Auf «${name}» werden keine echten Besucher mehr abgewiesen.` },
  });
}
