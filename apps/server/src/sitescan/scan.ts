/**
 * SiteScan (28.12.2026, Reiny, Regel 160). Der Datensatz (Kontakt, Adresse, Artikel, Notizen) läuft über die gemeinsame
 * Schnittstelle (`sitescans` in entities.ts); hier steht alles, was CMX One selbst macht: messen lassen, Punkte vorschlagen,
 * Bestätigung annehmen, Bericht drucken.
 *
 * Die fremde Website öffnet nur der abgeschottete Dienst (worker.ts). Was von dort kommt, gilt als fremd und wird geprüft.
 */
import {
  ApiError, employeeLevel, regionTimeZone, sitescanImprovements, sitescanKnown, sitescanMessages, sitescanScore, sitescanSuggestion, SITESCAN_AI_SCHEMA, SITESCAN_AI_TOKENS, SITESCAN_IMPROVEMENT_MAX, SITESCAN_DEVICES, SITESCAN_IMPROVEMENTS, SITESCAN_POINTS, sitescanNoMeasure,
  type SitescanAnswers, type SitescanConfirm, type SitescanDevice, type SitescanFinding, type SitescanMeasure, type SitescanPoint, type SitescanPrevious, type SitescanReading, type SitescanResult, type SitescanState, type SitescanStatus,
} from '@cmx/contracts';
import { ollamaCheck, ollamaForm } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import { audit } from '../audit';
import type { AiServerConfig, ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { contactNameSql } from '../entities';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { druckePdf, legeAb } from '../netscan/create';
import { ownCompany } from '../scan-consent';
import { sitescanLog } from './customer';
import { SITESCAN_CLS_MAX, SITESCAN_MS_MAX } from './detect';
import type { Measured } from './measure';
import { sitescanReportHtml } from './report';

type Config = Pick<ServerConfig, 'storageDir' | 'ai' | 'sitescanUrl'>;
export const SITESCAN_FOLDER = 'Website-Checks';
const SCAN_MS = 7 * 60_000;
/** für alle Fragen zusammen; danach bleibt der Rest offen */
const AI_MS = 10 * 60_000;
const ANSWER_MAX = 2 * 1024 * 1024;

/** Testersatz für den Dienst; `done` wartet im Test auf das Ende des Hintergrundlaufs */
export const sitescanHooks: { measure?: (address: string, onStep: (s: string) => void) => Promise<unknown>; done?: Promise<void> } = {};

/* ------------------------------------------------------------------------------- Dienst */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, (c) => (c.includes('\n') ? '\n' : ' ')).slice(0, max) : '');
const line = (v: unknown, max: number) => str(v, max).replace(/\s+/g, ' ').trim();
const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const arr = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, max).filter(isRecord) : []);

/** Antwort des Dienstes auf das Erwartete beschränken */
export function parseMeasured(v: unknown): Measured {
  const r = isRecord(v) ? v : {};
  const reading = isRecord(r.reading) ? r.reading : {};
  const pages = arr(reading.pages, 6).map((p) => ({ path: line(p.path, 200), title: line(p.title, 300), text: str(p.text, 20_000) }));
  const url = line(r.url, 500);
  if (!/^https?:\/\//.test(url) || !pages.length) throw new ApiError('unavailable', 'Der Dienst für SiteScan lieferte keine gültige Antwort.');
  const score = (x: unknown) => {
    const n = num(x, 100);
    return n === null ? null : Math.round(n);
  };
  const ms = (x: unknown) => {
    const n = num(x, SITESCAN_MS_MAX);
    return n === null ? null : Math.round(n);
  };
  const measure = (device: SitescanDevice): SitescanMeasure => {
    const d = isRecord(r.measures) && isRecord(r.measures[device]) ? r.measures[device] : {};
    const s = isRecord(d.scores) ? d.scores : {};
    const m = isRecord(d.metrics) ? d.metrics : {};
    return {
      scores: { performance: score(s.performance), accessibility: score(s.accessibility), bestPractices: score(s.bestPractices), seo: score(s.seo) },
      metrics: { fcp: ms(m.fcp), lcp: ms(m.lcp), tbt: ms(m.tbt), cls: num(m.cls, SITESCAN_CLS_MAX), si: ms(m.si) },
    };
  };
  return {
    url,
    measures: { phone: measure('phone'), desktop: measure('desktop') },
    trackers: (Array.isArray(r.trackers) ? r.trackers : []).slice(0, 20).map((t) => line(t, 60)).filter(Boolean),
    findings: arr(r.findings, 40).map((f): SitescanFinding => ({ area: f.area === 'seo' ? 'seo' : 'hint', ok: typeof f.ok === 'boolean' ? f.ok : null, title: line(f.title, 200), detail: line(f.detail, 300) })).filter((f) => f.title),
    reading: { firstScreen: str(reading.firstScreen, 5000), pages, order: line(reading.order, 300) },
  };
}

async function measure(config: Config, address: string, onStep: (s: string) => void): Promise<Measured> {
  if (sitescanHooks.measure) return parseMeasured(await sitescanHooks.measure(address, onStep));
  const down = () => new ApiError('unavailable', 'Der Dienst für SiteScan antwortet nicht. Bitte später nochmals versuchen.');
  let rest = '';
  let size = 0;
  let result: unknown;
  try {
    const res = await fetch(`${config.sitescanUrl}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }), redirect: 'error', signal: AbortSignal.timeout(SCAN_MS) });
    if (res.status !== 200 || !res.body) throw down();
    const text = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += chunk.length) > ANSWER_MAX) throw down();
      const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop()!;
      for (const l of lines.filter(Boolean)) {
        const x = JSON.parse(l) as unknown;
        if (!isRecord(x)) continue;
        if (typeof x.step === 'string') onStep(line(x.step, 200));
        if (typeof x.error === 'string') throw new ApiError('validation', line(x.error, 300));
        if (x.result) result = x.result;
      }
    }
  } catch (e) {
    throw e instanceof ApiError ? e : down();
  }
  if (!result) throw down();
  return parseMeasured(result);
}

/* ------------------------------------------------------------------------------- Stand */

interface Row {
  id: string;
  contact_id: string | null;
  address: string;
  state: SitescanState;
  scanned_at: string | null;
  [k: string]: unknown;
}
const HOST = (c: string) => `regexp_replace(split_part(${c}, '/', 1), '^www\\.', '') || regexp_replace(${c}, '^[^/]*', '')`;

export async function sitescanPrevious(q: Queryable, id: string): Promise<SitescanPrevious | null> {
  const r = (
    await q.query(
      `SELECT w.scanned_at, w.score, m.performance, m.seo FROM site_scan w JOIN site_scan me ON me.id = $1 LEFT JOIN site_scan_measure m ON m.scan_id = w.id AND m.device = 'phone'
        WHERE w.id <> me.id AND w.contact_id = me.contact_id AND ${HOST('w.address')} = ${HOST('me.address')} AND w.state = 'done' AND w.deleted_at IS NULL AND w.scanned_at < coalesce(me.scanned_at, now())
        ORDER BY w.scanned_at DESC LIMIT 1`,
      [id],
    )
  ).rows[0];
  return r ? { scannedAt: new Date(r.scanned_at).toISOString(), score: r.score, performance: r.performance, seo: r.seo } : null;
}

async function resultOf(q: Queryable, r: Row): Promise<SitescanResult | null> {
  if (!r.scanned_at || (r.state !== 'review' && r.state !== 'done')) return null;
  const measures = { phone: sitescanNoMeasure(), desktop: sitescanNoMeasure() };
  for (const m of (await q.query('SELECT device, performance, accessibility, best_practices, seo, fcp, lcp, tbt, cls, si FROM site_scan_measure WHERE scan_id = $1', [r.id])).rows) {
    measures[m.device as SitescanDevice] = {
      scores: { performance: m.performance, accessibility: m.accessibility, bestPractices: m.best_practices, seo: m.seo },
      metrics: { fcp: m.fcp, lcp: m.lcp, tbt: m.tbt, cls: m.cls === null ? null : Number(m.cls), si: m.si },
    };
  }
  const [points, findings, improvements] = [
    (await q.query('SELECT key, suggested, quote, answer FROM site_scan_point WHERE scan_id = $1', [r.id])).rows as SitescanPoint[],
    (await q.query('SELECT area, ok, title, detail FROM site_scan_finding WHERE scan_id = $1 ORDER BY position', [r.id])).rows as SitescanFinding[],
    (await q.query('SELECT text FROM site_scan_improvement WHERE scan_id = $1 ORDER BY position', [r.id])).rows.map((x) => x.text as string),
  ];
  const x: SitescanResult = {
    url: r.url as string,
    measures,
    trackers: r.trackers as string[],
    findings,
    points: SITESCAN_POINTS.map((p) => points.find((y) => y.key === p.key) ?? { key: p.key, suggested: null, quote: '', answer: null }),
    improvements,
    ai: r.ai as boolean,
  };
  if (r.state === 'review') x.improvements = sitescanImprovements(x, Object.fromEntries(x.points.map((p) => [p.key, p.suggested])));
  return x;
}

export async function sitescanStatus(q: Queryable, id: string): Promise<SitescanStatus> {
  const r = UUID_RE.test(id)
    ? ((
        await q.query(
          `SELECT w.*, w.id::text, f.id::text AS f_id, f.name AS f_name, b.id::text AS b_id, b.number AS b_number FROM site_scan w
             LEFT JOIN file f ON f.id = w.report_file_id AND f.deleted_at IS NULL LEFT JOIN receipt b ON b.id = w.receipt_id AND b.deleted_at IS NULL WHERE w.id = $1`,
          [id],
        )
      ).rows[0] as Row | undefined)
    : undefined;
  if (!r) throw new ApiError('not_found', 'SiteScan nicht gefunden.');
  return {
    state: r.state,
    step: r.step as string,
    error: r.error as string,
    result: await resultOf(q, r),
    previous: await sitescanPrevious(q, id),
    log: (await q.query('SELECT id::text, at, text FROM site_scan_event WHERE scan_id = $1 ORDER BY at DESC LIMIT 500', [id])).rows.map((e) => ({ id: e.id, at: new Date(e.at).toISOString(), text: e.text })),
    report: r.f_id ? { id: r.f_id as string, name: r.f_name as string } : null,
    receipt: r.b_id ? { id: r.b_id as string, number: r.b_number as string } : null,
  };
}

/* ------------------------------------------------------------------------------- Scan */

/** Scans des vorigen Prozesses laufen nicht weiter */
export async function closeSitescansAtStart(db: Db): Promise<void> {
  await db.query("UPDATE site_scan SET state = 'failed', step = '', error = 'Durch einen Neustart von CMX One unterbrochen. Bitte erneut starten.', finished_at = now() WHERE state = 'running'");
}

export async function startSitescan(db: Db, config: Config, actor: Actor, id: string): Promise<SitescanStatus> {
  if (!config.sitescanUrl && !sitescanHooks.measure) throw new ApiError('unavailable', 'SiteScan ist auf diesem Server noch nicht eingerichtet.');
  let address = '';
  try {
    address = await withTx(db, async (tx) => {
      const r = UUID_RE.test(id) ? (await tx.query('SELECT address, state FROM site_scan WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0] : null;
      if (!r) throw new ApiError('not_found', 'SiteScan nicht gefunden.');
      if (r.state === 'done') throw new ApiError('conflict', 'Dieser SiteScan ist abgeschlossen. Für einen weiteren Scan bitte duplizieren.');
      if (r.state === 'running') throw new ApiError('conflict', 'Dieser Scan läuft schon.');
      await tx.query("UPDATE site_scan SET state = 'running', step = 'Scan startet …', error = '', started_at = now(), scanned_at = NULL, finished_at = NULL WHERE id = $1", [id]);
      await sitescanLog(tx, id, 'Scan gestartet');
      await audit(tx, actor, 'sitescan', id, 'update', `Scan von ${r.address} gestartet`);
      return r.address as string;
    });
  } catch (e) {
    if ((e as { constraint?: string }).constraint === 'site_scan_running_idx') throw new ApiError('conflict', 'Es läuft bereits ein SiteScan. Bitte warten, bis er fertig ist.');
    throw e;
  }
  sitescanHooks.done = scan(db, config, id, address).catch(async (e: unknown) => {
    if (!(e instanceof ApiError)) console.error(`[sitescan] ${(e as Error).message}`);
    const message = e instanceof ApiError ? e.message : 'Der Scan ist fehlgeschlagen.';
    await withTx(db, async (tx) => {
      if ((await tx.query("UPDATE site_scan SET state = 'failed', step = '', error = $2, finished_at = now() WHERE id = $1 AND state = 'running'", [id, message])).rowCount) await sitescanLog(tx, id, message);
    }).catch((err) => console.error(`[sitescan] ${(err as Error).message}`));
  });
  return sitescanStatus(db, id);
}

async function scan(db: Db, config: Config, id: string, address: string): Promise<void> {
  const step = (s: string) => void db.query("UPDATE site_scan SET step = $2 WHERE id = $1 AND state = 'running'", [id, s.slice(0, 200)]).catch(() => undefined);
  const m = await measure(config, address, step);
  step('Punkte werden vorgeschlagen …');
  const { points, ai } = await suggest(config.ai, m.reading);
  await withTx(db, async (tx) => {
    const r = await tx.query(
      `UPDATE site_scan SET state = 'review', step = '', scanned_at = now(), finished_at = now(), url = $2, trackers = $3, ai = $4, score = NULL WHERE id = $1 AND state = 'running'`,
      [id, m.url, m.trackers, ai],
    );
    if (!r.rowCount) return;
    for (const t of ['measure', 'point', 'finding', 'improvement']) await tx.query(`DELETE FROM site_scan_${t} WHERE scan_id = $1`, [id]);
    for (const { key } of SITESCAN_DEVICES) {
      const { scores: s, metrics: v } = m.measures[key];
      await tx.query('INSERT INTO site_scan_measure (scan_id, device, performance, accessibility, best_practices, seo, fcp, lcp, tbt, cls, si) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)', [id, key, s.performance, s.accessibility, s.bestPractices, s.seo, v.fcp, v.lcp, v.tbt, v.cls, v.si]);
    }
    for (const p of points) await tx.query('INSERT INTO site_scan_point (scan_id, key, suggested, quote) VALUES ($1, $2, $3, $4)', [id, p.key, p.suggested, p.quote]);
    for (const [i, f] of m.findings.entries()) await tx.query('INSERT INTO site_scan_finding (scan_id, position, area, ok, title, detail) VALUES ($1, $2, $3, $4, $5, $6)', [id, i, f.area, f.ok, f.title, f.detail]);
    await sitescanLog(tx, id, 'Website gemessen, Punkte bereit zum Bestätigen');
  });
}

/** Zuerst, was sich sicher erkennen lässt, dann die lokale KI. Was sie nicht belegt, bleibt offen. */
async function suggest(cfg: AiServerConfig | null, reading: SitescanReading): Promise<{ points: Omit<SitescanPoint, 'answer'>[]; ai: boolean }> {
  const able = !!cfg && employeeLevel(cfg.model) === 'full';
  const deadline = Date.now() + AI_MS;
  let ai = able;
  const points: Omit<SitescanPoint, 'answer'>[] = [];
  for (const { key } of SITESCAN_POINTS) {
    let p = sitescanKnown(reading, key);
    if (!p && ai) {
      // je Frage ein eigener Auftrag, damit andere dazwischen auch drankommen
      p = await new Promise((resolve) => {
        aiQueue.add(
          async () => {
            await ollamaCheck(cfg!, deadline);
            resolve(sitescanSuggestion(reading, key, await ollamaForm(cfg!, sitescanMessages(reading, key), SITESCAN_AI_SCHEMA as unknown as Record<string, unknown>, SITESCAN_AI_TOKENS, deadline)));
          },
          () => {
            ai = false;
            resolve(null);
          },
        );
      });
    }
    points.push({ key, ...(p ?? { suggested: null, quote: '' }) });
  }
  return { points, ai };
}

/* ------------------------------------------------------------------------------- Bestätigen */

export function parseConfirm(b: unknown): SitescanConfirm {
  const a = isRecord(b) && isRecord(b.answers) ? b.answers : {};
  if (SITESCAN_POINTS.some((p) => typeof a[p.key] !== 'boolean')) throw new ApiError('validation', 'Bitte alle acht Punkte mit Ja oder Nein beantworten.');
  const list = isRecord(b) && Array.isArray(b.improvements) ? b.improvements : [];
  const improvements = list.map((x) => (typeof x === 'string' ? x.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '')).filter(Boolean);
  if (improvements.length > SITESCAN_IMPROVEMENTS || improvements.some((x) => x.length > SITESCAN_IMPROVEMENT_MAX)) throw new ApiError('validation', `Höchstens ${SITESCAN_IMPROVEMENTS} Verbesserungen mit je ${SITESCAN_IMPROVEMENT_MAX} Zeichen.`);
  return { answers: Object.fromEntries(SITESCAN_POINTS.map((p) => [p.key, a[p.key]])) as SitescanAnswers, improvements };
}

export async function confirmSitescan(db: Db, config: Config, actor: Actor, id: string, x: SitescanConfirm): Promise<SitescanStatus> {
  const r = UUID_RE.test(id) ? ((await db.query(`SELECT w.*, w.id::text, w.contact_id::text, coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = w.contact_id), '') AS customer FROM site_scan w WHERE w.id = $1 AND w.deleted_at IS NULL`, [id])).rows[0] as Row | undefined) : undefined;
  if (!r) throw new ApiError('not_found', 'SiteScan nicht gefunden.');
  const result = await resultOf(db, r);
  if (!result) throw new ApiError('conflict', 'Bitte zuerst die Website scannen.');
  if (!r.contact_id) throw new ApiError('validation', 'Dieser SiteScan gehört zu keinem Kunden.');
  const score = sitescanScore(x.answers);
  const scannedAt = new Date(r.scanned_at!);
  const day = scannedAt.toLocaleDateString('sv-SE', { timeZone: regionTimeZone() });
  const html = sitescanReportHtml({
    company: await ownCompany(db), customer: r.customer as string, address: r.address, scannedAt, previous: await sitescanPrevious(db, id),
    result: { ...result, improvements: x.improvements, points: result.points.map((p) => ({ ...p, answer: x.answers[p.key] })) },
  });
  const name = `Website-Check ${r.address.replace(/[^\p{L}\p{N}.-]+/gu, '-').slice(0, 100)} ${day}.pdf`;
  // Scheitert der Druck, bleibt alles, wie es war
  const content = await druckePdf(html);
  const file = await legeAb(db, config, actor, r.contact_id, { folder: SITESCAN_FOLDER, area: 'business', tag: 'SiteScan', name, mime: 'application/pdf', content, summary: `${name} erstellt (${score} von ${SITESCAN_POINTS.length} Punkten)` });
  await withTx(db, async (tx) => {
    const now = (await tx.query('SELECT state, report_file_id::text AS file, scanned_at FROM site_scan WHERE id = $1 FOR UPDATE', [id])).rows[0];
    // inzwischen neu gescannt: Dieser Bericht passt nicht mehr
    if (!['review', 'done'].includes(now?.state) || now.scanned_at !== r.scanned_at) {
      await tx.query('UPDATE file SET deleted_at = now() WHERE id = $1', [file]);
      return;
    }
    if (now.file) await tx.query('UPDATE file SET deleted_at = now(), updated_by = $2 WHERE id = $1 AND deleted_at IS NULL', [now.file, actor.user.id]);
    for (const p of SITESCAN_POINTS) await tx.query('UPDATE site_scan_point SET answer = $3 WHERE scan_id = $1 AND key = $2', [id, p.key, x.answers[p.key]]);
    await tx.query('DELETE FROM site_scan_improvement WHERE scan_id = $1', [id]);
    for (const [i, t] of x.improvements.entries()) await tx.query('INSERT INTO site_scan_improvement (scan_id, position, text) VALUES ($1, $2, $3)', [id, i, t]);
    await tx.query("UPDATE site_scan SET state = 'done', score = $2, report_file_id = $3, finished_at = now() WHERE id = $1", [id, score, file]);
    const what = `${now.file ? 'Bericht neu erstellt' : 'Punkte bestätigt, Bericht erstellt'}: ${score} von ${SITESCAN_POINTS.length} Punkten`;
    await sitescanLog(tx, id, what);
    await audit(tx, actor, 'sitescan', id, 'update', what);
  });
  return sitescanStatus(db, id);
}
