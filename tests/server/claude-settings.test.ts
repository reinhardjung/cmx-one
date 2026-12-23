import Anthropic from '@anthropic-ai/sdk';
import { CLAUDE_TERMS } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeErrorText, claudeHooks, type ClaudeClient } from '../../apps/server/src/websites/claude-client';
import { Client, startServer } from './helpers';

/** Claude für Websites: eigener Schlüssel je Installation, nur Administration, nie ausgeliefert, Prüfung ohne Textgenerierung. */
const KEY = 'sk-ant-test-nicht-echt-0123456789';
const base = { enabled: false, model: 'claude-opus-5-6', runLimitUsd: 5, monthLimitUsd: 50 };
const apiError = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: `geheim ${KEY}` } }, undefined, new Headers());
afterEach(() => {
  claudeHooks.client = undefined;
});

describe('Einstellungen „Claude für Websites“', () => {
  it('Vorgabe aus, Schlüssel verschlüsselt und nirgends sichtbar, Grenzen geprüft, Verbrauch des Monats', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    expect(await api.claude.settings()).toEqual({ ...base, apiKeyConfigured: false, monthUsedUsd: 0, termsAccepted: null, version: 0 });
    for (const [x, field] of [
      [{ enabled: true, acceptTerms: CLAUDE_TERMS.version }, 'enabled'],
      [{ enabled: true, apiKey: KEY }, 'acceptTerms'],
      [{ enabled: true, apiKey: KEY, acceptTerms: '2020-01-01' }, 'acceptTerms'],
      [{ apiKey: 'kein-schluessel' }, 'apiKey'],
      [{ model: 'gpt-5' }, 'model'],
      [{ runLimitUsd: 0 }, 'runLimitUsd'],
      [{ monthLimitUsd: 2 }, 'monthLimitUsd'],
    ] as const)
      await expect(api.claude.saveSettings({ ...base, ...x, expectedVersion: 0 })).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field }] });
    await expect(api.claude.check()).rejects.toMatchObject({ code: 'validation' });
    const saved = await api.claude.saveSettings({ ...base, enabled: true, apiKey: KEY, acceptTerms: CLAUDE_TERMS.version, expectedVersion: 0 });
    // Zustimmung zu den AGB: wer, wann, welche Fassung; einmal je Fassung
    const by = (await s.db.query('SELECT version, user_name FROM claude_terms_acceptance')).rows;
    expect(by).toEqual([{ version: CLAUDE_TERMS.version, user_name: expect.stringMatching(/\S/) }]);
    expect(saved).toEqual({ ...base, enabled: true, apiKeyConfigured: true, monthUsedUsd: 0, termsAccepted: { at: expect.any(String), by: by[0].user_name }, version: 1 });
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE summary LIKE 'AGB %zugestimmt'")).rows[0].n).toBe(1);
    await expect(api.claude.saveSettings({ ...base, expectedVersion: 0 })).rejects.toMatchObject({ code: 'conflict' });
    const raw = (await s.db.query('SELECT api_key FROM claude_settings')).rows[0].api_key as Buffer;
    expect(raw.toString('latin1')).not.toContain('sk-ant');
    expect(JSON.stringify((await s.db.query('SELECT * FROM audit_log')).rows)).not.toContain('sk-ant');
    // ohne neuen Schlüssel bleibt der alte
    expect(await api.claude.saveSettings({ ...base, enabled: true, model: 'claude-sonnet-5-6', expectedVersion: 1 })).toMatchObject({ apiKeyConfigured: true, model: 'claude-sonnet-5-6' });
    await s.db.query("INSERT INTO site_generation (id, model, run_limit_micro, state, cost_micro, started_at) VALUES (gen_random_uuid(), 'x', 1, 'succeeded', 1234567, now()), (gen_random_uuid(), 'x', 1, 'failed', 99000000, now() - interval '40 days')");
    expect((await api.claude.settings()).monthUsedUsd).toBe(1.23);
    // neue Fassung der AGB: aus, bis wieder zugestimmt wird
    await s.db.query("UPDATE claude_terms_acceptance SET version = 'alt'");
    expect(await api.claude.settings()).toMatchObject({ enabled: false, termsAccepted: null });
    await s.db.query('UPDATE claude_terms_acceptance SET version = $1', [CLAUDE_TERMS.version]);
    // Schlüssel löschen schaltet die Funktion nur zusammen mit „aus“ ab
    await expect(api.claude.saveSettings({ ...base, enabled: true, clearApiKey: true, expectedVersion: 2 })).rejects.toMatchObject({ code: 'validation' });
    expect(await api.claude.saveSettings({ ...base, clearApiKey: true, expectedVersion: 2 })).toMatchObject({ apiKeyConfigured: false });
  });

  it('nur Administration; Zugang prüfen nutzt die Modell-Liste und meldet Fehler ohne Schlüssel', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await api.claude.saveSettings({ ...base, apiKey: KEY, expectedVersion: 0 });
    let models: ClaudeClient['models'] = async () => ['claude-opus-5-6'];
    const used: string[] = [];
    claudeHooks.client = (key) => (used.push(key), { models: () => models(), message: () => Promise.reject(new Error('darf nicht generieren')) });
    expect(await api.claude.check()).toEqual({ model: 'claude-opus-5-6' });
    expect(used).toEqual([KEY]);
    models = async () => ['claude-haiku-5-5'];
    await expect(api.claude.check()).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Opus 5.6 steht diesem Schlüssel nicht') });
    models = () => Promise.reject(apiError(401, 'authentication_error'));
    const e = (await api.claude.check().catch((x) => x)) as Error;
    expect(e.message).toContain('ungültig oder widerrufen');
    expect(e.message).not.toContain('sk-ant');
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().claude.settings()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ro.api().claude.saveSettings({ ...base, expectedVersion: 0 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ro.api().claude.check()).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Fehler der Claude-API: eigene Meldung je Ursache, nie der Originaltext', () => {
    const text = (st: number, t: string) => claudeErrorText(apiError(st, t))!;
    expect(text(402, 'billing_error')).toContain('Guthaben');
    expect(text(429, 'rate_limit_error')).toContain('begrenzt');
    expect(text(529, 'overloaded_error')).toContain('überlastet');
    expect(text(500, 'api_error')).toContain('Störung');
    expect(text(400, 'invalid_request_error')).toBe('Claude hat die Anfrage nicht angenommen (Status 400).');
    expect(claudeErrorText(new Anthropic.APIConnectionError({ message: 'x' }))).toContain('nicht erreichbar');
    expect(claudeErrorText(new Error('x'))).toBeNull();
  });
});
