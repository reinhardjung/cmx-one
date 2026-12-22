import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeTranscript, scanRecordings, transcriptTick } from '../../apps/server/src/meetings/transcript';
import { startFakeOllama, type FakeOllama } from './fake-ollama';
import { Client, startServer } from './helpers';

/** Meeting-Transkript (Reiny 19.12.2026): Aufnahme je Person → lokaler Whisper → Notiz des Meetings, Ton gelöscht */
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function fakeWhisper(answers: Record<string, unknown>, status = 200) {
  const seen: string[] = [];
  const read = (req: IncomingMessage) => new Promise<string>((r) => { const c: Buffer[] = []; req.on('data', (x) => c.push(x)); req.on('end', () => r(Buffer.concat(c).toString('latin1'))); });
  const s = createServer(async (req, res) => {
    const body = await read(req);
    const name = /filename="([^"]+)"/.exec(body)?.[1] ?? '';
    seen.push(`${req.url} ${name} ${/name="response_format"\r\n\r\n(\w+)/.exec(body)?.[1]}`);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answers[name] ?? { text: '' }));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  cleanup.push(() => new Promise<void>((r) => s.close(() => r())));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, seen };
}

async function recording(dir: string, folder: string, room: string, participants: { peer_name: string; file: string }[]) {
  await mkdir(join(dir, folder));
  for (const p of participants) await writeFile(join(dir, folder, p.file), 'OggS-Ton');
  await writeFile(join(dir, folder, 'manifest.json'), JSON.stringify({ version: 1, status: 'completed', room_id: room, started_at: new Date().toISOString(), participants, mixed: null }));
}

describe('Meeting-Transkript', () => {
  it('Spuren nach Zeit zusammengeführt, gleiche Person ein Absatz', () => {
    expect(
      mergeTranscript([
        { name: 'Reiny', segments: [{ start: 1, end: 3, text: 'Guten Tag.' }, { start: 4, end: 6, text: 'Wir beginnen.' }, { start: 70, end: 72, text: 'Gut, so machen wir es.' }] },
        { name: 'Ricco', segments: [{ start: 10, end: 20, text: 'Ich übernehme das Angebot bis Freitag.' }] },
      ]),
    ).toBe('[00:00:01] Reiny: Guten Tag. Wir beginnen.\n[00:00:10] Ricco: Ich übernehme das Angebot bis Freitag.\n[00:01:10] Reiny: Gut, so machen wir es.');
  });

  it('Aufnahme → Transkript und Zusammenfassung in der Notiz, Ton gelöscht; fremde Räume ohne Abschrift gelöscht', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cmx-meet-rec-'));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const whisper = await fakeWhisper({
      'Reiny.ogg': { text: 'x', segments: [{ start: 0.5, end: 2, text: ' Grüezi mitenand.' }, { start: 3, end: 4, text: '[BLANK_AUDIO]' }, { start: 30, end: 33, text: ' Beschlossen: wir nehmen Variante B.' }] },
      'Ricco.ogg': { text: 'x', segments: [{ start: 12, end: 14, text: ' Ich schicke die Off' }, { start: 14, end: 15, text: 'erte bis Freitag' }, { start: 15, end: 15, text: '.' }] },
    });
    const ollama: FakeOllama = await startFakeOllama();
    cleanup.push(() => ollama.close());
    ollama.answer = () => JSON.stringify({ decisions: ['Variante B'], tasks: ['Ricco: Offerte bis Freitag'] });
    const srv = await startServer({ meetRecDir: dir, whisperUrl: whisper.url, ai: { url: ollama.url, model: ollama.model, digest: ollama.digest, token: '' } });
    const c = new Client(srv.url);
    await c.login();
    const api = c.api();
    const m = await api.meetings.save(null, { title: 'Projektstart', plannedAt: null, contactIds: [], notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-03', time: '', text: 'Agenda: Varianten' }] });
    await api.meetings.start(m.id);
    await recording(dir, `ServerRec_${m.room}_2026-12-19_1`, m.room, [
      { peer_name: 'Reiny', file: 'Reiny.ogg' },
      { peer_name: 'Ricco', file: 'Ricco.ogg' },
    ]);
    await recording(dir, 'ServerRec_fremd_2026-12-19_1', 'fremder-raum', [{ peer_name: 'Gast', file: 'Gast.ogg' }]);
    // Aufnahme läuft noch (kein manifest.json): wird nicht angefasst
    await mkdir(join(dir, 'ServerRec_laeuft_1'));

    expect(await scanRecordings(srv.db, srv.config)).toBe(2);
    expect(await scanRecordings(srv.db, srv.config)).toBe(0);
    expect((await readdir(dir)).sort()).toEqual([`ServerRec_${m.room}_2026-12-19_1`, 'ServerRec_laeuft_1']);
    // Whisper nie über fetch: Node bricht dort nach 5 Minuten ohne Antwort ab, lange Aufnahmen brauchen länger
    const viaFetch = vi.spyOn(globalThis, 'fetch');
    expect(await transcriptTick(srv.db, srv.config)).toBe(true);
    expect(viaFetch.mock.calls.filter(([u]) => String(u).startsWith(whisper.url))).toEqual([]);
    viaFetch.mockRestore();
    expect(await transcriptTick(srv.db, srv.config)).toBe(false);

    expect(whisper.seen.sort()).toEqual(['/v1/audio/transcriptions Reiny.ogg verbose_json', '/v1/audio/transcriptions Ricco.ogg verbose_json']);
    const after = await api.meetings.get(m.id);
    expect(after.version).toBeGreaterThan(m.version);
    expect(after.notes.map((n) => [n.text === 'Agenda: Varianten', !!n.authorUserId])).toEqual([[false, false], [true, true]]);
    expect(after.notes[0]!.text).toMatch(
      /^Zusammenfassung \(lokale KI\)\nBeschlüsse:\n- Variante B\nAufgaben:\n- Ricco: Offerte bis Freitag\n\nTranskript der Aufnahme vom \d\d\.\d\d\.\d{4}, \d\d:\d\d \(Whisper, lokal\)\n\[00:00:00\] Reiny: Grüezi mitenand\.\n\[00:00:12\] Ricco: Ich schicke die Offerte bis Freitag\.\n\[00:00:30\] Reiny: Beschlossen: wir nehmen Variante B\.$/,
    );
    expect(JSON.stringify(ollama.requests[0])).toContain('Ich schicke die Offerte');
    expect(await readdir(dir)).toEqual(['ServerRec_laeuft_1']);
    const rows = (await srv.db.query('SELECT folder, state FROM meeting_recording ORDER BY folder')).rows;
    expect(rows).toEqual([
      { folder: `ServerRec_${m.room}_2026-12-19_1`, state: 'done' },
      { folder: 'ServerRec_fremd_2026-12-19_1', state: 'unassigned' },
    ]);
  });

  it('Whisper nicht erreichbar: drei Versuche, Ton bleibt; ohne KI nur Transkript', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cmx-meet-rec-'));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const broken = await fakeWhisper({}, 500);
    const srv = await startServer({ meetRecDir: dir, whisperUrl: broken.url, ai: null });
    const c = new Client(srv.url);
    await c.login();
    const m = await c.api().meetings.save(null, { title: 'Kurz', plannedAt: null, contactIds: [], notes: [] });
    await recording(dir, `ServerRec_${m.room}_x`, m.room, [{ peer_name: 'Reiny', file: 'Reiny.ogg' }]);
    await scanRecordings(srv.db, srv.config);
    for (let i = 0; i < 3; i++) expect(await transcriptTick(srv.db, srv.config)).toBe(true);
    expect(await transcriptTick(srv.db, srv.config)).toBe(false);
    expect((await srv.db.query('SELECT state, attempts, error FROM meeting_recording')).rows[0]).toEqual({ state: 'failed', attempts: 3, error: 'Whisper antwortet mit Status 500.' });
    expect(await readdir(dir)).toEqual([`ServerRec_${m.room}_x`]);

    const ok = await fakeWhisper({ 'Reiny.ogg': { text: 'Kurze Notiz.' } });
    srv.config.whisperUrl = ok.url;
    await srv.db.query("UPDATE meeting_recording SET state = 'queued', attempts = 0");
    expect(await transcriptTick(srv.db, srv.config)).toBe(true);
    expect((await c.api().meetings.get(m.id)).notes[0]!.text).toMatch(/^Transkript der Aufnahme vom .+\(Whisper, lokal\)\n\[00:00:00\] Reiny: Kurze Notiz\.$/);
  });
});
