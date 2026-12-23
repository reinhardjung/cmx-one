import { CLAUDE_MODELS, claudeModelLabel, isApiError, type ClaudeSettings } from '@cmx/contracts';
import { Button, Checkbox, formatMoney, FormGrid, notify, NumberField, SelectField, Sparkles, TextField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';

const LINK = 'text-[var(--accent)] hover:underline';
type Draft = Pick<ClaudeSettings, 'enabled' | 'model'> & { runLimitUsd: number | null; monthLimitUsd: number | null; apiKey: string; clearApiKey: boolean };
const draftOf = (s: ClaudeSettings): Draft => ({ enabled: s.enabled, model: s.model, runLimitUsd: s.runLimitUsd, monthLimitUsd: s.monthLimitUsd, apiKey: '', clearApiKey: false });

/**
 * Claude für Websites (Reiny 23.12.2026, nur Administration): eigener API-Schlüssel der Installation, Modell und
 * Kostengrenzen. Einzige Ausnahme von „keine externen KI-Dienste“; ohne Schlüssel ist die Funktion aus.
 */
export function ClaudeSettingsPanel() {
  const { api } = useApp();
  const [saved, setSaved] = useState<ClaudeSettings | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  useEffect(() => {
    let alive = true;
    api.claude.settings().then(
      (s) => alive && (setSaved(s), setD(draftOf(s))),
      (e) => alive && notify.error('Einstellungen für Claude nicht geladen', errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api]);
  if (!saved || !d) return null;
  const set = (p: Partial<Draft>) => (setD({ ...d, ...p }), setErrors({}));
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(saved));
  const save = async () => {
    setBusy('save');
    try {
      const s = await api.claude.saveSettings({
        enabled: d.enabled,
        model: d.model,
        runLimitUsd: d.runLimitUsd ?? 0,
        monthLimitUsd: d.monthLimitUsd ?? 0,
        apiKey: d.apiKey.trim() || undefined,
        clearApiKey: d.clearApiKey || undefined,
        expectedVersion: saved.version,
      });
      setSaved(s);
      setD(draftOf(s));
      notify.success('Einstellungen für Claude gespeichert');
    } catch (e) {
      setErrors(isApiError(e) ? Object.fromEntries(e.fieldErrors.map((f) => [f.field, f.message])) : {});
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const check = async () => {
    setBusy('check');
    try {
      const r = await api.claude.check();
      notify.success('Zugang zu Claude geprüft', `${claudeModelLabel(r.model)} ist verfügbar. Es wurde kein Text generiert.`);
    } catch (e) {
      notify.error('Zugang zu Claude nicht bestätigt', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="claude-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <Sparkles size={18} className="text-[var(--accent)]" aria-hidden /> Claude für Websites
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Claude erstellt Websites aus einer Beschreibung in der Instanz. Abgerechnet wird über das eigene Konto in der{' '}
        <a className={LINK} href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">
          Claude Console
        </a>
        , getrennt von einem Claude-Abo. Empfohlen ist dort ein eigener Workspace mit eigenem Schlüssel und Ausgabenlimit; die Grenzen hier sind die zweite Sicherung.
      </p>
      <p className="text-sm text-[var(--muted)]">
        Beschreibung, ausgewählte Bilder, die Dateien der Website und Fehlermeldungen beim Bauen gehen an Anthropic, sonst nichts aus CMX One. Keine vertraulichen Kundendaten eintragen. Claude Opus 5.6 setzt voraus, dass Anthropic die Daten 30 Tage aufbewahrt.
      </p>
      <Checkbox label="Websites mit Claude generieren" checked={d.enabled} onChange={(enabled) => set({ enabled })} data-testid="claude-enabled" />
      {errors.enabled ? (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {errors.enabled}
        </p>
      ) : null}
      <FormGrid cols={2}>
        <TextField
          label="API-Schlüssel"
          type="password"
          autoComplete="new-password"
          value={d.apiKey}
          onChange={(apiKey) => set({ apiKey })}
          disabled={d.clearApiKey}
          error={errors.apiKey}
          placeholder={saved.apiKeyConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : 'sk-ant-…'}
          data-testid="claude-api-key"
        />
        <SelectField label="Modell" required value={d.model} onChange={(v) => v && set({ model: v })} options={CLAUDE_MODELS.map((m) => ({ value: m.id, label: m.label }))} error={errors.model} data-testid="claude-model" />
        <NumberField label="Höchstkosten pro Lauf (USD)" value={d.runLimitUsd} onChange={(runLimitUsd) => set({ runLimitUsd })} error={errors.runLimitUsd} data-testid="claude-run-limit" />
        <NumberField label="Höchstkosten pro Monat (USD)" value={d.monthLimitUsd} onChange={(monthLimitUsd) => set({ monthLimitUsd })} error={errors.monthLimitUsd} data-testid="claude-month-limit" />
        {saved.apiKeyConfigured ? <Checkbox label="Gespeicherten API-Schlüssel löschen" checked={d.clearApiKey} onChange={(clearApiKey) => set({ clearApiKey, apiKey: '' })} /> : null}
      </FormGrid>
      <p className="text-sm" data-testid="claude-month-used">
        Verbrauch in diesem Monat: {formatMoney(saved.monthUsedUsd, 'USD')} von {formatMoney(saved.monthLimitUsd, 'USD')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" isPending={busy === 'save'} isDisabled={!dirty} onPress={() => void save()} data-testid="claude-save">
          Speichern
        </Button>
        <Button isPending={busy === 'check'} isDisabled={!saved.apiKeyConfigured || dirty} onPress={() => void check()} data-testid="claude-check">
          Zugang prüfen
        </Button>
      </div>
    </section>
  );
}
