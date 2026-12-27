/**
 * Aktuelle Warnungen des BACS (24.12.2026, Regel 126) für die Startseite und den Kundenbericht. Das BACS bietet weder RSS
 * noch API; CMX liest deshalb einmal am Tag die beiden Übersichtsseiten und merkt sich nur Titel, Datum und Link.
 * Es wird nichts über die Installation oder ihre Kunden übertragen. Ist die Seite nicht erreichbar oder umgebaut, bleiben
 * die bisherigen Meldungen bis zu ihrem Ablauf stehen; danach verschwinden Kachel und Abschnitt von selbst.
 */
import { regionTimeZone, SECURITY_NOTICE_PAGES, type SecurityNotice, type SecurityNoticeKind, type SecurityNotices } from '@cmx/contracts';
import { withTx, type Db, type Queryable } from '../db/pool';
import { fetchPublic, type FetchPublic } from '../site-logo/fetch';
import { parseNotices } from './parse';

const KEEP_DAYS = 90;
const TILE_ITEMS = 6;
const MAX_PAGE = 3 * 1024 * 1024;
const HOUR = 60 * 60_000;

const ymd = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: regionTimeZone() });

/** Eine Liste abrufen und speichern; gibt die Zahl der Meldungen der letzten 90 Tage zurück */
export async function refreshNotices(db: Db, kind: SecurityNoticeKind, get: FetchPublic = fetchPublic, now = new Date()): Promise<number> {
  // Versuch zuerst vermerken: auch bei Fehlern nicht öfter als einmal am Tag abrufen
  await db.query('INSERT INTO security_notice_check (kind, checked_at) VALUES ($1, $2) ON CONFLICT (kind) DO UPDATE SET checked_at = $2', [kind, now]);
  const oldest = ymd(new Date(now.getTime() - KEEP_DAYS * 24 * HOUR));
  await db.query('DELETE FROM security_notice WHERE published_on < $1', [oldest]);
  const page = await get(SECURITY_NOTICE_PAGES[kind], MAX_PAGE);
  if (page.status !== 200) throw new Error(`Antwort ${page.status}`);
  const all = parseNotices(page.body.toString('utf8'), SECURITY_NOTICE_PAGES[kind]);
  if (!all.length) throw new Error('keine Meldungen gefunden, Seite vermutlich umgebaut');
  const items = all.filter((x) => x.publishedOn >= oldest && x.publishedOn <= ymd(now));
  await withTx(db, async (tx) => {
    // vom BACS entfernte Meldungen verschwinden auch hier
    await tx.query('DELETE FROM security_notice WHERE kind = $1 AND NOT (url = ANY($2))', [kind, items.map((x) => x.url)]);
    for (const x of items)
      await tx.query('INSERT INTO security_notice (url, kind, title, published_on) VALUES ($1, $2, $3, $4) ON CONFLICT (url) DO UPDATE SET title = $3, published_on = $4', [x.url, kind, x.title, x.publishedOn]);
    await tx.query('UPDATE security_notice_check SET ok_at = $2 WHERE kind = $1', [kind, now]);
  });
  return items.length;
}

const COLUMNS = `url, kind, title, to_char(published_on, 'YYYY-MM-DD') AS "publishedOn"`;

export async function currentNotices(db: Queryable): Promise<SecurityNotices> {
  const items = (await db.query(`SELECT ${COLUMNS} FROM security_notice ORDER BY published_on DESC, url LIMIT $1`, [TILE_ITEMS])).rows as SecurityNotice[];
  const ok = (await db.query('SELECT min(ok_at) AS at FROM security_notice_check WHERE ok_at IS NOT NULL')).rows[0].at as Date | null;
  return { items, updatedAt: ok ? new Date(ok).toISOString() : null };
}

/** Meldungen im Zeitraum [start, end), Warnungen zuerst, dann neueste zuerst */
export async function noticesBetween(db: Queryable, start: string, end: string, limit = 10): Promise<SecurityNotice[]> {
  return (await db.query(`SELECT ${COLUMNS} FROM security_notice WHERE published_on >= $1 AND published_on < $2 ORDER BY kind = 'warning' DESC, published_on DESC, url LIMIT $3`, [start, end, limit])).rows as SecurityNotice[];
}

/** Fällige Listen abrufen: höchstens einmal in 24 Stunden je Liste, auch über Neustarts hinweg */
export async function noticeTick(db: Db, log: (m: string) => void, get: FetchPublic = fetchPublic, now = new Date()): Promise<void> {
  for (const kind of Object.keys(SECURITY_NOTICE_PAGES) as SecurityNoticeKind[]) {
    const last = (await db.query('SELECT checked_at FROM security_notice_check WHERE kind = $1', [kind])).rows[0]?.checked_at as Date | undefined;
    if (last && now.getTime() - new Date(last).getTime() < 24 * HOUR) continue;
    await refreshNotices(db, kind, get, now).catch((e) => log(`[bacs] ${SECURITY_NOTICE_PAGES[kind]}: ${(e as Error).message}`));
  }
}

export function startNoticeWorker(db: Db, log: (m: string) => void): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    await noticeTick(db, log).catch((e) => log(`[bacs] ${(e as Error).message}`));
    running = false;
  };
  const first = setTimeout(() => void tick(), 60_000);
  const t = setInterval(() => void tick(), HOUR);
  first.unref();
  t.unref();
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}
