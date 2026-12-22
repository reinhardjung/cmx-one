/**
 * Meeting-Transkript (Reiny 19.12.2026): MiroTalk nimmt auf Knopfdruck („Aufnahme“ in der Besprechung, nur
 * Gastgeber) auf dem eigenen Server je Person eine Tonspur auf (Ordner ServerRec_<raum>_… mit manifest.json). CMX
 * ordnet die Aufnahme über den Raum dem Meeting zu, lässt jede Spur (ohne die Stille, speech.ts) vom lokalen Whisper abschreiben (nichts verlässt
 * den Server), setzt das Transkript mit Namen und Zeitmarken zusammen und hängt es an die Notiz des Meetings an –
 * mit lokaler KI (Ollama) oben eine kurze Zusammenfassung (Beschlüsse, Aufgaben). Danach werden die Tonspuren gelöscht.
 * Aufnahmen ohne passendes Meeting (Raum nicht aus CMX) werden ohne Abschrift gelöscht.
 */
import { clipLight, lightFromPlain, MEETING_NOTE_MAX } from '@cmx/contracts';
import { lstat, readdir, readFile, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { AiError, ollamaCheck, ollamaMeetingSummary, SUMMARY_INPUT_MAX } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { addSystemNote } from '../engine/repo';
import { chunkWav, levels, openWav, pack, regions, toRecording, type ChunkSegment } from './speech';

const FOLDER_RE = /^ServerRec_[A-Za-z0-9_.-]{1,200}$/;
const FILE_RE = /^[A-Za-z0-9_.-]{1,120}\.(ogg|mp3|m4a|wav)$/;
const TZ = process.env.CMX_TIMEZONE || 'Europe/Zurich';
const MAX_ATTEMPTS = 3;
/** Whisper auf CPU: eine Stunde Ton kann lange dauern */
const WHISPER_TIMEOUT_MS = 6 * 3600_000;
const MAX_AUDIO_BYTES = 1024 * 1024 * 1024;
/** WAV-Spuren werden stückweise gelesen (rund 350 MB je Stunde) */
const MAX_WAV_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_RESPONSE = 8 * 1024 * 1024;

type Cfg = Pick<ServerConfig, 'meetRecDir' | 'whisperUrl' | 'ai'>;
interface Manifest {
  room_id?: unknown;
  started_at?: unknown;
  status?: unknown;
  participants?: { peer_name?: unknown; file?: unknown }[];
}
export interface Segment {
  start: number;
  end: number;
  text: string;
}

const exists = async (p: string) => {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
};

/** Neue, fertig geschriebene Aufnahmen (manifest.json vorhanden) erfassen und dem Meeting zuordnen */
export async function scanRecordings(db: Db, cfg: Cfg): Promise<number> {
  if (!cfg.meetRecDir) return 0;
  let names: string[];
  try {
    names = await readdir(cfg.meetRecDir);
  } catch {
    return 0;
  }
  let n = 0;
  for (const folder of names.filter((x) => FOLDER_RE.test(x))) {
    const known = (await db.query('SELECT 1 FROM meeting_recording WHERE folder = $1', [folder])).rows[0];
    if (known) continue;
    const dir = join(cfg.meetRecDir, folder);
    const text = await readFile(join(dir, 'manifest.json'), 'utf8').catch(() => null);
    if (text === null) continue; // Aufnahme läuft noch
    let m: Manifest = {};
    try {
      m = JSON.parse(text) as Manifest;
    } catch {
      m = {};
    }
    const room = typeof m.room_id === 'string' ? m.room_id.slice(0, 100) : '';
    const started = typeof m.started_at === 'string' && !Number.isNaN(Date.parse(m.started_at)) ? new Date(m.started_at) : null;
    // jüngstes Meeting mit diesem Raum, das vor der Aufnahme begonnen hat (Räume werden bei „Neu starten“ übernommen)
    const meeting = room
      ? ((
          await db.query(
            `SELECT id FROM video_meeting WHERE room = $1 AND deleted_at IS NULL AND coalesce(started_at, created_at) <= coalesce($2::timestamptz, now()) + interval '15 minutes'
             ORDER BY coalesce(started_at, created_at) DESC LIMIT 1`,
            [room, started],
          )
        ).rows[0]?.id as string | undefined)
      : undefined;
    const ins = await db.query(
      `INSERT INTO meeting_recording (folder, meeting_id, room, started_at, state, finished_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'unassigned' THEN now() END) ON CONFLICT DO NOTHING`,
      [folder, meeting ?? null, room, started, meeting ? 'queued' : 'unassigned'],
    );
    if (!ins.rowCount) continue;
    n++;
    // fremde Aufnahme (Raum nicht aus CMX): nicht abschreiben, Ton sofort löschen
    if (!meeting) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return n;
}

/**
 * POST ohne das feste Zeitlimit von fetch: Node bricht dort nach 5 Minuten ohne Antwort ab. Whisper antwortet aber erst,
 * wenn die ganze Spur abgeschrieben ist (blumio 22.12.2026: 98 s für 36 s Ton). Es gilt nur WHISPER_TIMEOUT_MS.
 */
async function postForm(url: string, form: FormData): Promise<{ status: number; body: string }> {
  const enc = new Response(form);
  const data = Buffer.from(await enc.arrayBuffer());
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? httpsRequest : httpRequest)(
      url,
      { method: 'POST', headers: { 'content-type': enc.headers.get('content-type')!, 'content-length': data.length }, signal: AbortSignal.timeout(WHISPER_TIMEOUT_MS), agent: false },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_RESPONSE) res.destroy(new Error('Antwort von Whisper zu gross.'));
          else parts.push(c);
        });
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') }));
      },
    );
    // Verbindung während der stundenlangen Abschrift offen halten (Docker/Firewall)
    req.on('socket', (s) => s.setKeepAlive(true, 60_000));
    req.on('error', reject);
    req.end(data);
  });
}

/** Eine Tonspur mit dem lokalen Whisper abschreiben: WAV ohne die stillen Stellen, andere Formate als Ganzes */
export async function whisperTranscribe(url: string, file: string): Promise<Segment[]> {
  const st = await lstat(file);
  const wav = st.isFile() && st.size <= MAX_WAV_BYTES ? await openWav(file) : null;
  const name = file.split('/').pop()!;
  if (!wav) {
    if (!st.isFile() || st.size > MAX_AUDIO_BYTES) throw new Error('Tonspur fehlt oder ist zu gross.');
    return clean(await whisperRequest(url, await readFile(file), name));
  }
  try {
    const out: ChunkSegment[] = [];
    for (const parts of pack(regions(await levels(wav)))) out.push(...toRecording(await whisperRequest(url, await chunkWav(wav, parts), name), parts));
    return clean(out);
  } finally {
    await wav.file.close();
  }
}

const cleanText = (t: string) => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (segs: ChunkSegment[]): Segment[] =>
  segs
    .map((s) => ({ start: s.start, end: s.end, text: cleanText(s.text) }))
    // Whisper erfindet bei Stille gern Füllsätze in eckigen Klammern ([Musik], [BLANK_AUDIO])
    .filter((s) => s.text && !/^[[(].*[\])]$/.test(s.text));

/** Ton an Whisper schicken (OpenAI-kompatibel, verbose_json mit Zeitmarken) */
async function whisperRequest(url: string, audio: Buffer, name: string): Promise<ChunkSegment[]> {
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(audio)]), name);
  form.set('response_format', 'verbose_json');
  form.set('temperature', '0');
  let res: { status: number; body: string };
  try {
    res = await postForm(`${url}/v1/audio/transcriptions`, form);
  } catch (e) {
    const err = e as Error & { cause?: Error };
    if (err.message === 'Antwort von Whisper zu gross.') throw err;
    throw new Error(err.name === 'TimeoutError' || err.cause?.name === 'TimeoutError' ? 'Whisper hat nicht rechtzeitig geantwortet.' : 'Der Whisper-Dienst ist nicht erreichbar.');
  }
  if (res.status !== 200) throw new Error(`Whisper antwortet mit Status ${res.status}.`);
  let j: { text?: unknown; segments?: { start?: unknown; end?: unknown; text?: unknown; words?: { word?: unknown; start?: unknown }[] }[] };
  try {
    j = JSON.parse(res.body) as typeof j;
  } catch {
    throw new Error('Whisper lieferte keine gültige Antwort.');
  }
  const str = (t: unknown) => (typeof t === 'string' ? t : '');
  const segs = (Array.isArray(j.segments) ? j.segments : []).map((s) => {
    const start = Number(s.start) || 0;
    const words = Array.isArray(s.words) ? s.words.map((w) => ({ start: Number(w.start), text: str(w.word) })) : [];
    // ohne brauchbare Wortzeiten bleibt der Satz ganz
    return { start, end: Number(s.end) || start, text: str(s.text), words: words.every((w) => Number.isFinite(w.start) && w.start >= 0) ? words : [] };
  });
  if (!segs.some((s) => cleanText(s.text)) && cleanText(str(j.text))) return [{ start: 0, end: 0, text: str(j.text) }];
  // Whisper trennt lange Sätze auch mitten im Wort („gest|ern“): Ohne Leerzeichen am Anfang gehört es zum vorherigen
  const out: typeof segs = [];
  for (const s of segs) {
    const last = out.at(-1);
    if (last && /^[^\s[(]/.test(s.text)) out[out.length - 1] = { start: last.start, end: s.end, text: last.text + s.text, words: last.words.length && s.words.length ? [...last.words, ...s.words] : [] };
    else out.push(s);
  }
  return out;
}

const stamp = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, '0')).join(':');
};

/** Spuren aller Personen nach Zeit zusammenführen; aufeinanderfolgende Sätze derselben Person zu einem Absatz */
export function mergeTranscript(tracks: { name: string; segments: Segment[] }[]): string {
  const all = tracks.flatMap((t) => t.segments.map((s) => ({ ...s, name: t.name }))).sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
  const lines: string[] = [];
  let cur: { name: string; start: number; text: string[] } | null = null;
  for (const s of all) {
    if (cur && cur.name === s.name) cur.text.push(s.text);
    else {
      if (cur) lines.push(`[${stamp(cur.start)}] ${cur.name}: ${cur.text.join(' ')}`);
      cur = { name: s.name, start: s.start, text: [s.text] };
    }
  }
  if (cur) lines.push(`[${stamp(cur.start)}] ${cur.name}: ${cur.text.join(' ')}`);
  return lines.join('\n');
}

const fmtDate = (d: Date) => new Intl.DateTimeFormat('de-CH', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

/** Nächste wartende Aufnahme abschreiben; true = etwas getan */
export async function transcriptTick(db: Db, cfg: Cfg, log: (m: string) => void = () => undefined): Promise<boolean> {
  if (!cfg.meetRecDir || !cfg.whisperUrl) return false;
  // hängengebliebene Läufe (Neustart während der Abschrift) erneut einreihen
  await db.query("UPDATE meeting_recording SET state = 'queued' WHERE state = 'running' AND finished_at IS NULL AND created_at < now() - interval '12 hours'");
  const row = (
    await db.query(
      `UPDATE meeting_recording SET state = 'running', attempts = attempts + 1
       WHERE folder = (SELECT folder FROM meeting_recording WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING folder, meeting_id, started_at, attempts`,
    )
  ).rows[0] as { folder: string; meeting_id: string | null; started_at: Date | null; attempts: number } | undefined;
  if (!row) return false;
  const dir = join(cfg.meetRecDir, row.folder);
  const fail = async (error: string) => {
    const final = row.attempts >= MAX_ATTEMPTS;
    await db.query(`UPDATE meeting_recording SET state = $2, error = $3, finished_at = CASE WHEN $2 = 'failed' THEN now() END WHERE folder = $1`, [row.folder, final ? 'failed' : 'queued', error.slice(0, 1000)]);
    log(`[transkript] ${row.folder}: ${error}${final ? '' : ' (neuer Versuch)'}`);
    return true;
  };
  try {
    if (!row.meeting_id) throw new Error('Meeting nicht mehr vorhanden.');
    const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
    const tracks: { name: string; segments: Segment[] }[] = [];
    for (const p of m.participants ?? []) {
      const file = typeof p.file === 'string' ? p.file : '';
      if (!FILE_RE.test(file) || !(await exists(join(dir, file)))) continue;
      const name = (typeof p.peer_name === 'string' ? p.peer_name : '').replace(/[\u0000-\u001f\u007f:]+/g, ' ').trim().slice(0, 60) || 'Unbekannt';
      tracks.push({ name, segments: await whisperTranscribe(cfg.whisperUrl, join(dir, file)) });
    }
    const transcript = mergeTranscript(tracks) || '(Kein gesprochener Text erkannt.)';
    // Zusammenfassung nur mit eingerichteter lokaler KI; Fehler dort verhindern das Transkript nicht
    let summary = '';
    if (cfg.ai && tracks.some((t) => t.segments.length)) {
      const ai = cfg.ai;
      summary = await new Promise<string>((resolve) =>
        aiQueue.add(
          async () => {
            const deadline = Date.now() + 15 * 60_000;
            await ollamaCheck(ai, deadline);
            const s = await ollamaMeetingSummary(ai, transcript, deadline);
            const part = (title: string, xs: string[]) => `${title}:\n${xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- keine'}`;
            resolve(
              `Zusammenfassung (lokale KI${transcript.length > SUMMARY_INPUT_MAX ? ', nur erster Teil des Transkripts' : ''})\n${part('Beschlüsse', s.decisions)}\n${part('Aufgaben', s.tasks)}`,
            );
          },
          (e) => {
            log(`[transkript] Zusammenfassung: ${e instanceof AiError ? e.message : (e as Error).message}`);
            resolve('');
          },
        ),
      );
    }
    const when = row.started_at ? ` vom ${fmtDate(new Date(row.started_at))}` : '';
    const block = [summary, `Transkript der Aufnahme${when} (Whisper, lokal)\n${transcript}`].filter(Boolean).join('\n\n');
    await withTx(db, async (tx) => {
      const m = (await tx.query('SELECT 1 FROM video_meeting WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [row.meeting_id])).rows[0];
      if (!m) throw new Error('Meeting nicht mehr vorhanden.');
      // eigene Notiz zuoberst in der Kachel „Interne Notizen“ (Regel 106); ohne Verfasser = vom System
      await addSystemNote(tx, 'meeting', row.meeting_id as string, clipLight(lightFromPlain(block), MEETING_NOTE_MAX));
      await tx.query('UPDATE video_meeting SET version = version + 1, updated_at = now() WHERE id = $1', [row.meeting_id]);
    });
    await db.query("UPDATE meeting_recording SET state = 'done', error = NULL, finished_at = now() WHERE folder = $1", [row.folder]);
    // Ton nach der Abschrift löschen (das Transkript steht in der Notiz)
    await rm(dir, { recursive: true, force: true }).catch((e) => log(`[transkript] ${row.folder}: Ton nicht gelöscht (${(e as Error).message})`));
    log(`[transkript] ${row.folder}: ${tracks.length} Spur(en) abgeschrieben`);
    return true;
  } catch (e) {
    return fail((e as Error).message);
  }
}

export function startMeetingTranscriptWorker(db: Db, cfg: Cfg, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      await scanRecordings(db, cfg);
      while (!stopped && (await transcriptTick(db, cfg, log)));
    } catch (e) {
      log(`[transkript] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 60_000);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
