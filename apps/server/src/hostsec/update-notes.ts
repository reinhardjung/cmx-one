import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { parseState } from '../routes/system-updates';
import { addServerNote, ownServerId } from './actions';

/**
 * Server-Notizen bei Updates (Reiny 19.12.2026, Regel 74): jedes Update von CMX One und der Zusatzdienste wird als
 * Notiz am eigenen Server festgehalten – egal ob in CMX One (System → Updates) oder auf der Kommandozeile ausgelöst.
 *
 * - CMX One: läuft eine andere Version als zuletzt gesehen, entsteht „CMX One: von X auf Y aktualisiert“. Ein
 *   fehlgeschlagener Lauf des Update-Dienstes (update/state, target=cmx) wird einmal notiert.
 * - Zusatzdienste: abgeschlossene Einträge im Verlauf von services.json (ok, rolled_back, restored).
 * Beim ersten Lauf wird nur der Ist-Stand gemerkt (keine Notizflut für alte Updates).
 */
type Hist = { at?: unknown; from?: unknown; to?: unknown; state?: unknown };
type Svc = { key?: unknown; label?: unknown; history?: Hist[] };

const installed = () => (process.env.CMX_VERSION?.trim() || String(__CMX_VERSION__)).replace(/^v/, '');
const KEY_MAX = 200;

async function claim(q: Queryable, key: string): Promise<boolean> {
  return !!(await q.query('INSERT INTO update_note_seen (key) VALUES ($1) ON CONFLICT DO NOTHING', [key.slice(0, KEY_MAX)])).rowCount;
}

/** Wer hat das Update in CMX One ausgelöst? (Audit-Eintrag von System → Updates, letzte 6 Stunden) */
async function triggeredBy(q: Queryable, prefix: string, version: string): Promise<string | null> {
  const r = await q.query(
    `SELECT actor_name FROM audit_log WHERE entity = 'settings' AND entity_id = 'system' AND action = 'update'
       AND summary LIKE $1 AND summary LIKE $2 AND at > now() - interval '6 hours' ORDER BY at DESC LIMIT 1`,
    [`${prefix.replace(/[\\%_]/g, '\\$&')}%`, `%auf ${version.replace(/[\\%_]/g, '\\$&')}%`],
  );
  return (r.rows[0]?.actor_name as string | undefined) ?? null;
}

const SVC_TEXT: Record<string, (from: string, to: string) => string> = {
  ok: (from, to) => `von ${from || '–'} auf ${to} aktualisiert`,
  rolled_back: (from, to) => `Update auf ${to} nicht gesund – automatisch zurück auf ${from || 'die vorherige Version'} (Programm und Daten)`,
  restored: (from, to) => `von ${to} auf den Stand vor dem Update zurückgesetzt (${from || 'vorherige Version'}, Programm und Daten)`,
};

export async function updateNotesTick(db: Db, config: Pick<ServerConfig, 'updateDir'>): Promise<number> {
  const dir = config.updateDir;
  const version = installed();
  const state = dir ? parseState(await readFile(join(dir, 'state'), 'utf8').catch(() => ''), '') : null;
  let services: Svc[] = [];
  if (dir) {
    try {
      services = ((JSON.parse(await readFile(join(dir, 'services.json'), 'utf8')) as { services?: Svc[] }).services ?? []).filter((s) => s && typeof s.key === 'string');
    } catch {
      services = [];
    }
  }
  return withTx(db, async (tx) => {
    // erster Lauf: Ist-Stand merken, nichts notieren
    if (await claim(tx, 'init')) {
      await tx.query("INSERT INTO update_note_seen (key, value) VALUES ('cmx-version', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [version]);
      if (state?.target === 'cmx' && state.state === 'failed' && state.startedAt) await claim(tx, `cmxrun:${state.startedAt}`);
      for (const s of services) for (const h of s.history ?? []) await claim(tx, `svc:${String(s.key)}:${String(h.at)}:${String(h.state)}`);
      return 0;
    }
    const server = await ownServerId(tx);
    let n = 0;
    const note = async (text: string) => {
      n++;
      if (server) await addServerNote(tx, server, text);
    };
    const who = (name: string | null) => (name ? ` (ausgelöst von ${name})` : '');

    // CMX One: neue Version läuft
    const prev = (await tx.query("SELECT value FROM update_note_seen WHERE key = 'cmx-version' FOR UPDATE")).rows[0]?.value as string | undefined;
    if (prev !== version) {
      await tx.query("INSERT INTO update_note_seen (key, value) VALUES ('cmx-version', $1) ON CONFLICT (key) DO UPDATE SET value = $1, noted_at = now()", [version]);
      const viaService = state?.target === 'cmx' && state.version === version;
      const by = viaService ? await triggeredBy(tx, 'Update von CMX One ', version) : null;
      await note(`CMX One: ${prev ? `von ${prev} ` : ''}auf ${version} aktualisiert${viaService ? who(by) || ' (ausgelöst in CMX One)' : ' (Kommandozeile)'}`);
    }
    // CMX One: Lauf des Update-Dienstes fehlgeschlagen (die bisherige Version läuft weiter)
    if (state?.target === 'cmx' && state.state === 'failed' && state.startedAt && (await claim(tx, `cmxrun:${state.startedAt}`))) {
      const by = await triggeredBy(tx, 'Update von CMX One ', state.version);
      await note(`CMX One: Update auf ${state.version} fehlgeschlagen – ${state.from || 'die bisherige Version'} läuft weiter${who(by)}. Protokoll unter System → Updates.`);
    }
    // Zusatzdienste: abgeschlossene Updates aus dem Verlauf (älteste zuerst)
    for (const s of services) {
      const label = String(s.label ?? s.key);
      for (const h of [...(s.history ?? [])].reverse()) {
        const st = String(h.state ?? '');
        const text = SVC_TEXT[st];
        if (!text || !(await claim(tx, `svc:${String(s.key)}:${String(h.at)}:${st}`))) continue;
        const from = String(h.from ?? '');
        const to = String(h.to ?? '');
        const by = st === 'restored' ? null : await triggeredBy(tx, `Update von ${label} `, to);
        await note(`${label}: ${text(from, to)}${who(by)}`);
      }
    }
    return n;
  });
}
