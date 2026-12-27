import { regionNumber, WP_LOCALES, WP_WEEKDAYS, type WpPluginHit, type WpTemplate, type WpTemplateSettings } from '@cmx/contracts';
import { Button, IconButton, notify, Plug, Plus, Search, SelectField, SlidersHorizontal, SwitchField, TextField, Trash2 } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

const num = (n: number) => regionNumber(n);

/**
 * Die eine WordPress-Vorlage (20.12.2026, Reiny): Plugins aus dem offiziellen Verzeichnis wordpress.org und
 * Grundeinstellungen. Beim Anlegen einer WordPress-Instanz wählt man beides getrennt; ohne Auswahl bleibt WordPress nackt.
 */
export function WpTemplatePanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const [saved, setSaved] = useState<WpTemplate | null>(null);
  const [draft, setDraft] = useState<WpTemplateSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<WpPluginHit[] | null>(null);

  useEffect(() => {
    api.wordpress.template().then(
      (t) => (setSaved(t), setDraft(t.settings)),
      (e) => notify.error('WordPress-Vorlage nicht geladen', errorMessage(e)),
    );
  }, [api]);

  // Suche im Verzeichnis wordpress.org (kurz verzögert)
  useEffect(() => {
    const q = search.trim();
    // alte Treffer nie stehen lassen (Enter würde sonst ein Plugin der vorherigen Suche übernehmen)
    setHits(null);
    if (q.length < 2) return;
    let gone = false;
    const t = setTimeout(
      () =>
        api.wordpress.searchPlugins(q).then(
          (h) => !gone && setHits(h),
          (e) => !gone && (setHits([]), notify.error('Suche fehlgeschlagen', errorMessage(e))),
        ),
      300,
    );
    return () => ((gone = true), clearTimeout(t));
  }, [api, search]);

  if (!saved || !draft) return null;
  const save = async (next: WpTemplate, ok: string) => {
    setBusy(true);
    try {
      const t = await api.wordpress.saveTemplate(next);
      setSaved(t);
      setDraft(t.settings);
      notify.success(ok);
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const add = (p: WpPluginHit) => {
    setSearch('');
    void save({ ...saved, plugins: [...saved.plugins, { slug: p.slug, name: p.name }] }, `${p.name} hinzugefügt`);
  };
  const open = (hits ?? []).filter((h) => !saved.plugins.some((p) => p.slug === h.slug));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.settings);
  const set = <K extends keyof WpTemplateSettings>(k: K, v: WpTemplateSettings[K]) => setDraft({ ...draft, [k]: v });

  return (
    <div className="space-y-5" data-testid="wp-template">
      <p className="text-sm text-[var(--muted)]">
        Beim Anlegen einer WordPress-Instanz wählst Du, ob die Plugins und die Grundeinstellungen dieser Vorlage angewendet werden. Ohne Auswahl bleibt WordPress nackt.
      </p>
      <section className="space-y-2" data-testid="wp-template-plugins">
        <h3 className="font-semibold flex items-center gap-2">
          <Plug size={18} className="text-[var(--accent)]" aria-hidden /> Plugins
        </h3>
        {manage ? (
          <div className="relative max-w-sm">
            <label className="h-9 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-secondary)] px-3.5 text-[var(--muted)] focus-within:border-[var(--accent)]">
              <Search size={15} aria-hidden />
              <input
                type="search"
                className="flex-1 bg-transparent outline-none text-[var(--foreground)] text-sm"
                placeholder="Plugin auf wordpress.org suchen …"
                aria-label="Plugin auf wordpress.org suchen"
                value={search}
                disabled={busy}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && open[0]) add(open[0]);
                  if (e.key === 'Escape' && search) {
                    e.stopPropagation();
                    setSearch('');
                  }
                }}
                data-testid="wp-plugin-search"
              />
            </label>
            {hits ? (
              <ul className="mt-1 rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)] overflow-hidden bg-[var(--surface)]" data-testid="wp-plugin-hits">
                {open.length ? (
                  open.map((h) => (
                    <li key={h.slug}>
                      <button type="button" className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-[var(--default)]" disabled={busy} onClick={() => add(h)}>
                        <Plus size={14} aria-hidden />
                        <span className="flex-1 min-w-0 truncate">{h.name}</span>
                        <span className="text-xs text-[var(--muted)] shrink-0">{h.activeInstalls ? `${num(h.activeInstalls)}+ aktiv` : h.slug}</span>
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="px-3 py-2 text-sm text-[var(--muted)]">Kein Plugin gefunden.</li>
                )}
              </ul>
            ) : null}
          </div>
        ) : null}
        {saved.plugins.length ? (
          <ul className="divide-y divide-[var(--separator)]" data-testid="wp-template-plugin-list">
            {saved.plugins.map((p) => (
              <li key={p.slug} className="flex items-center gap-2 py-1.5" data-testid="wp-template-plugin">
                <span className="min-w-0 flex-1 text-sm truncate">{p.name}</span>
                <span className="text-xs text-[var(--muted)]">{p.slug}</span>
                {manage ? (
                  <IconButton icon={Trash2} size="sm" variant="ghost" label={`${p.name} aus der Vorlage entfernen`} isDisabled={busy} onPress={() => void save({ ...saved, plugins: saved.plugins.filter((x) => x.slug !== p.slug) }, `${p.name} entfernt`)} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">Noch keine Plugins.</p>
        )}
      </section>
      <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="wp-template-settings">
        <h3 className="font-semibold flex items-center gap-2">
          <SlidersHorizontal size={18} className="text-[var(--accent)]" aria-hidden /> Grundeinstellungen
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Sprache" value={draft.locale} onChange={(v) => v && set('locale', v)} options={WP_LOCALES} required isDisabled={!manage} data-testid="wp-template-locale" />
          <TextField label="Zeitzone" value={draft.timezone} onChange={(v) => set('timezone', v.trim())} disabled={!manage} placeholder="Europe/Zurich" data-testid="wp-template-timezone" />
          <SelectField
            label="Woche beginnt am"
            value={String(draft.startOfWeek)}
            onChange={(v) => v && set('startOfWeek', Number(v))}
            options={WP_WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))}
            required
            isDisabled={!manage}
            data-testid="wp-template-week"
          />
          <div className="self-end pb-2">
            <SwitchField label="Uploads in Monatsordnern ablegen" checked={draft.uploadsByMonth} onChange={(v) => set('uploadsByMonth', v)} isDisabled={!manage} />
          </div>
          <TextField label="Datumsformat" value={draft.dateFormat} onChange={(v) => set('dateFormat', v)} disabled={!manage} placeholder="d.m.Y" data-testid="wp-template-date" />
          <TextField label="Zeitformat" value={draft.timeFormat} onChange={(v) => set('timeFormat', v)} disabled={!manage} placeholder="H:i" data-testid="wp-template-time" />
        </div>
        <p className="text-xs text-[var(--muted)]">Formate wie in WordPress: d.m.Y = 26.11.2026, H:i = 14:05 (24 Stunden).</p>
        {manage ? (
          <div className="flex justify-end">
            <Button size="sm" variant="primary" isPending={busy} isDisabled={!dirty} onPress={() => void save({ ...saved, settings: draft }, 'Grundeinstellungen gespeichert')} data-testid="wp-template-save">
              Speichern
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
