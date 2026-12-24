/** WebScan auf einem anderen Server (Reiny 24.12.2026): geprüfte Werte, Lauf und Aufräumen des Termix-Plugins */
import { webscanEntries } from '@cmx/contracts';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scriptDir } from '../../apps/server/src/webscan/run';
// @ts-expect-error – Plugin-Modul ohne Typen
import { validateWebscan, validateWebscanRun, webscanScript, webscanStopScript } from '../../deploy/termix-plugin/backend.mjs';

const RUN = '11111111-2222-4333-8444-555555555555';
const base = { installation: 'x', host_id: 1, fingerprint: 'SHA256:' + 'a'.repeat(43), run: RUN };
const job = { ...base, name: "Müller & Söhne $(id) 'AG'", targets: ['203.0.113.10', '2001:db8::1'], domains: ['muster.ch'], script: '#!/usr/bin/env python3\n' };

describe('WebScan – Eingaben', () => {
  it('trennt Einträge und entfernt Doppelte', () => {
    expect(webscanEntries(' 203.0.113.10, 203.0.113.11\n203.0.113.10 ')).toEqual(['203.0.113.10', '203.0.113.11']);
    expect(webscanEntries('  ')).toEqual([]);
  });
  it('Plugin nimmt nur geprüfte Werte an', () => {
    expect(validateWebscan({ ...job })).toMatchObject({ run: RUN });
    for (const bad of [{ targets: ['--script=x'] }, { targets: ['203.0.113.0/8'] }, { targets: ['a.ch'] }, { targets: ['1;id'] }, { domains: ['-x.ch'] }, { domains: ['a b.ch'] }, { targets: [], domains: [] }, { name: 'a\nb' }, { name: '' }, { run: '../x' }, { script: 'id' }, { extra: 1 }])
      expect(() => validateWebscan({ ...job, ...bad }), JSON.stringify(bad)).toThrow();
    expect(() => validateWebscanRun({ ...base, offset: -1 }, ['offset'])).toThrow();
  });
});

describe('WebScan – Skripte finden', () => {
  it('im Abbild neben dist, auch wenn der Build den Code nach dist/assets legt', () => {
    const app = mkdtempSync(join(tmpdir(), 'webscan-app-'));
    mkdirSync(join(app, 'dist/assets'), { recursive: true });
    const at = (p: string) => pathToFileURL(join(app, p)).href;
    expect(() => scriptDir(at('dist/main.js'))).toThrow(/nicht installiert/);
    mkdirSync(join(app, 'webscan'));
    writeFileSync(join(app, 'webscan/cmx-webscan.py'), '');
    for (const p of ['dist/main.js', 'dist/assets/backup-x.js']) expect(scriptDir(at(p))).toBe(join(app, 'webscan') + sep);
    expect(existsSync(join(scriptDir(), 'cmx-webscan.py'))).toBe(true);
  });
});

describe('WebScan – Lauf auf dem Scanner', () => {
  it('startet losgelöst, liefert die ZIP im Protokoll und lässt nach dem Aufräumen nichts zurück', () => {
    const d = mkdtempSync(join(tmpdir(), 'webscan-'));
    const bin = join(d, 'bin');
    const jobs = join(d, 'jobs');
    mkdirSync(bin);
    // Ersatz für python3: schreibt die Argumente ins Protokoll und eine „ZIP“
    writeFileSync(join(bin, 'python3'), '#!/bin/bash\nshift 2\nprintf "ARG %s\\n" "$@"\nfor a in "$@"; do case "$a" in --ausgabe=*) printf PK > "${a#--ausgabe=}/a.zip";; esac; done\n', { mode: 0o755 });
    for (const t of ['nmap', 'dig', 'openssl']) writeFileSync(join(bin, t), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(bin, 'sudo'), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
    const sh = (s: string, input = '') => spawnSync('bash', ['-c', s.replaceAll('/var/lib/cmx-jobs', jobs).replaceAll('/var/tmp/', d + '/')], { input, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    mkdirSync(jobs);
    // Rest eines unterbrochenen Laufs verschwindet beim nächsten Start
    writeFileSync(join(jobs, 'webscan-alt.log'), 'Kundendaten');
    const r = sh(webscanScript(validateWebscan({ ...job })), job.script);
    expect(r.stdout).toContain('CMX_JOB_STARTED');
    const rc = join(jobs, `webscan-${RUN}.rc`);
    for (let i = 0; i < 100 && !(existsSync(rc) && readFileSync(rc, 'utf8')); i++) spawnSync('sleep', ['0.05']);
    expect(readFileSync(rc, 'utf8').trim()).toBe('0');
    const log = readFileSync(join(jobs, `webscan-${RUN}.log`), 'utf8');
    expect(log).toContain("ARG --name=Müller & Söhne $(id) 'AG'\nARG --ziel=203.0.113.10\nARG --ziel=2001:db8::1\nARG --domain=muster.ch\n");
    expect(log).toContain('CMX_WEBSCAN_ZIP:UEs=\n');
    expect(existsSync(join(jobs, 'webscan-alt.log'))).toBe(false);
    expect(sh(webscanStopScript({ ...base })).status).toBe(0);
    expect(readdirSync(jobs)).toEqual([]);
    expect(readdirSync(d).sort()).toEqual(['bin', 'jobs']);
  });
});
