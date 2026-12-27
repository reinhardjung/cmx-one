/**
 * Einstellungen „Claude für Websites“ (Reiny 23.12.2026), nur Administration. Schlüssel wie bei SMSly: verschlüsselt
 * gespeichert, nie ausgeliefert, nicht protokolliert, über MCP und KI-Assistent nicht erreichbar.
 */
import { regionTimeZone, ApiError, CLAUDE_MODELS, CLAUDE_TERMS, claudeModelLabel, claudeSettingsIssues, type ClaudeSettings } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import type { Router } from '../http/http';
import { claudeClient, claudeErrorText } from '../websites/claude-client';

const KEY_AAD = ['claude_settings', 'api_key', '1'] as const;
interface Row {
  enabled: boolean;
  api_key: Buffer | null;
  model: string;
  run_limit_micro: number;
  month_limit_micro: number;
  version: number;
  terms_at: string | null;
  terms_by: string | null;
}
export async function claudeSettingsRow(q: Queryable, lock = false): Promise<Row> {
  const r = (await q.query(`SELECT s.*, t.accepted_at AS terms_at, t.user_name AS terms_by FROM claude_settings s LEFT JOIN claude_terms_acceptance t ON t.version = $1 WHERE s.id = 1${lock ? ' FOR UPDATE OF s' : ''}`, [CLAUDE_TERMS.version])).rows[0];
  return { ...r, run_limit_micro: Number(r.run_limit_micro), month_limit_micro: Number(r.month_limit_micro) };
}
/** eingeschaltet, Schlüssel hinterlegt und der aktuellen Fassung der AGB zugestimmt */
export const claudeReady = (r: Row) => r.enabled && !!r.api_key && !!r.terms_at;
export const claudeKey = (keys: KeyRing, r: Row) => decField(keys.sharedKey(), ...KEY_AAD, r.api_key);

/** Verbrauch des laufenden Monats (Schweizer Zeit) in Millionstel USD, samt Reservierungen laufender Aufrufe */
export async function claudeMonthMicro(q: Queryable): Promise<number> {
  return Number(
    (await q.query(`SELECT coalesce(sum(cost_micro + reserved_micro), 0) AS n FROM site_generation WHERE started_at >= date_trunc('month', now() AT TIME ZONE '${regionTimeZone()}') AT TIME ZONE '${regionTimeZone()}'`)).rows[0].n,
  );
}

const usd = (micro: number) => Math.round(micro / 10_000) / 100;
async function toDto(q: Queryable, r: Row): Promise<ClaudeSettings> {
  return {
    enabled: r.enabled && !!r.terms_at, apiKeyConfigured: !!r.api_key, model: r.model, runLimitUsd: usd(r.run_limit_micro), monthLimitUsd: usd(r.month_limit_micro), monthUsedUsd: usd(await claudeMonthMicro(q)), termsAccepted: r.terms_at ? { at: r.terms_at, by: r.terms_by ?? '' } : null, version: r.version };
}

export function registerClaudeRoutes(r: Router, { db }: AppDeps): void {
  const admin = (actor: Actor) => {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };

  r.get('/api/v1/claude/settings', async (req) => {
    admin(actorOf(req));
    return toDto(db, await claudeSettingsRow(db));
  });

  r.put('/api/v1/claude/settings', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Bitte Eingaben prüfen.');
    const input = {
      enabled: b.enabled === true,
      apiKey: typeof b.apiKey === 'string' && b.apiKey.trim() ? b.apiKey.trim() : undefined,
      clearApiKey: b.clearApiKey === true,
      acceptTerms: b.acceptTerms === undefined ? undefined : String(b.acceptTerms),
      model: String(b.model ?? ''),
      runLimitUsd: b.runLimitUsd as number,
      monthLimitUsd: b.monthLimitUsd as number,
    };
    return withTx(db, async (tx) => {
      const cur = await claudeSettingsRow(tx, true);
      if (cur.version !== b.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      const errs = claudeSettingsIssues(input, !!cur.api_key, !!cur.terms_at);
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      const key = input.apiKey ? encField(req.keys.sharedKey(), ...KEY_AAD, input.apiKey) : input.clearApiKey ? null : cur.api_key;
      await tx.query('UPDATE claude_settings SET enabled = $1, api_key = $2, model = $3, run_limit_micro = $4, month_limit_micro = $5, version = version + 1, updated_at = now() WHERE id = 1', [
        input.enabled,
        key,
        input.model,
        Math.round(input.runLimitUsd * 1e6),
        Math.round(input.monthLimitUsd * 1e6),
      ]);
      if (input.acceptTerms && !cur.terms_at) {
        const by = String((await tx.query('SELECT display_name FROM app_user WHERE id = $1', [actor.user.id])).rows[0]?.display_name ?? '');
        await tx.query('INSERT INTO claude_terms_acceptance (version, user_id, user_name) VALUES ($1, $2, $3)', [input.acceptTerms, actor.user.id, by]);
        await audit(tx, actor, 'settings', '00000000-0000-0000-0000-000000000004', 'update', `AGB „${CLAUDE_TERMS.title}“ (${CLAUDE_TERMS.label}) zugestimmt`);
      }
      const keyNote = input.apiKey ? ', API-Schlüssel ersetzt' : input.clearApiKey && cur.api_key ? ', API-Schlüssel gelöscht' : '';
      await audit(tx, actor, 'settings', '00000000-0000-0000-0000-000000000004', 'update', `Claude für Websites ${input.enabled ? 'ein' : 'aus'}, ${claudeModelLabel(input.model)}, höchstens ${input.runLimitUsd} USD je Lauf und ${input.monthLimitUsd} USD je Monat${keyNote}`);
      return toDto(tx, await claudeSettingsRow(tx));
    });
  });

  /** Zugang prüfen: nur die Modell-Liste, es wird kein Text generiert */
  r.post('/api/v1/claude/check', async (req) => {
    admin(actorOf(req));
    const s = await claudeSettingsRow(db);
    if (!s.api_key) throw new ApiError('validation', 'Zuerst einen API-Schlüssel speichern.');
    const model = CLAUDE_MODELS.find((m) => m.id === s.model)!;
    let ids: string[];
    try {
      ids = await claudeClient(claudeKey(req.keys, s)).models();
    } catch (e) {
      throw new ApiError('unavailable', claudeErrorText(e) ?? 'Der Zugang zu Claude liess sich nicht prüfen.');
    }
    if (!ids.includes(model.id)) throw new ApiError('unavailable', `${claudeModelLabel(model.id)} steht diesem Schlüssel nicht zur Verfügung.`);
    return { model: model.id };
  });
}
