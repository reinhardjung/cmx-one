/**
 * WordPress-Wartung im Instanz-Editor (Reiny 20.12.2026, Ersatz für WP Remote): Karte „WordPress“ (Version, Plugins,
 * Themes, Sicherheitslücken, Aufträge mit Schritten und Zurückspielen) und Karte „Prüfungen“ (Malware-Prüfung,
 * PHP-Fehler, Domain-Ablauf, Bildvergleich, Sicherungen, Monatsbericht). Aktionen in der Aktionsleiste des Editors:
 * Im WordPress anmelden, Sichere Updates …, Bericht als PDF.
 */
import { WP_RUN_STATE_TEXT, WP_SEVERITY_TEXT, wpScanFindings, wpUpdateCount, type WpRun, type WpSeverity, type WpSite, type WpUpdateInput } from '@cmx/contracts';
import { AlertTriangle, Button, Checkbox, DateField, Dialog, FormGrid, Globe, IconButton, notify, RefreshCw, RotateCcw, Search, SectionCard, StatusChip, TextField, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { saveBlob } from '../files/FileContent';

const RUN_TONE: Record<WpRun['state'], Tone> = { running: 'accent', ok: 'success', fail: 'danger', rolled_back: 'warning' };
const SEV_TONE: Record<WpSeverity, Tone> = { critical: 'danger', high: 'danger', medium: 'warning', low: 'neutral', unknown: 'neutral' };
const STEP_TONE: Record<string, Tone> = { running: 'accent', ok: 'success', fail: 'danger', warn: 'warning' };
const SOURCE_TEXT: Record<string, string> = { rdap: 'RDAP', infomaniak: 'Infomaniak', hosttech: 'Hosttech', manual: 'von Hand' };

function useWpAdmin() {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can('instances.write');
}

/** Im WordPress-Admin anmelden: Fenster sofort öffnen (Popup-Sperre), Adresse nach der Antwort setzen */
export async function openWordPressLogin(api: ReturnType<typeof useApp>['api'], instanceId: string) {
  const w = window.open('about:blank', '_blank');
  try {
    const r = await api.wordpress.login(instanceId);
    if (r.setup) notify.success('Anmeldung eingerichtet', 'WordPress meldet dich ab jetzt über Pocket ID an.');
    if (w) {
      w.opener = null;
      w.location.href = r.url;
    } else window.open(r.url, '_blank', 'noopener,noreferrer');
  } catch (e) {
    w?.close();
    notify.error('Anmeldung nicht möglich', errorMessage(e));
  }
}

/** Bericht als PDF (laufender Monat) erzeugen, in Dateien ablegen und herunterladen */
export async function downloadWordPressReport(api: ReturnType<typeof useApp>['api'], instanceId: string, domain: string) {
  try {
    const { fileId } = await api.wordpress.report(instanceId);
    const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }).slice(0, 7);
    saveBlob(await api.files.content(fileId), `Website-Bericht ${domain} ${month}.pdf`);
    notify.success('Bericht erstellt', 'Er liegt auch in Dateien → Website-Berichte.');
  } catch (e) {
    notify.error('Bericht nicht erstellt', errorMessage(e));
  }
}

/** beide Karten; lädt den Zustand und fragt nach, solange ein Auftrag läuft */
export function WordPressCards({ instanceId, dirty, updateOpen, onUpdateClose }: { instanceId: string; dirty: boolean; updateOpen: boolean; onUpdateClose: () => void }) {
  const { api } = useApp();
  const [tick, setTick] = useState(0);
  const data = useLoad(() => api.wordpress.site(instanceId), [api, instanceId, tick]);
  const running = !!data.value?.runs.some((r) => r.state === 'running');
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setTick((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [running, data.value]);
  const reload = () => setTick((n) => n + 1);
  const s = data.value;
  if (!s)
    return (
      <SectionCard title="WordPress" icon={Globe}>
        <p className="text-sm text-[var(--muted)]">{data.status === 'error' ? data.error : 'Wird geladen …'}</p>
      </SectionCard>
    );
  return (
    <>
      <WordPressCard site={s} dirty={dirty} reload={reload} onSite={data.setValue} />
      <WordPressChecksCard site={s} reload={reload} onSite={data.setValue} />
      <WpUpdateDialog site={s} open={updateOpen} onClose={onUpdateClose} onStarted={reload} />
    </>
  );
}

function WordPressCard({ site: s, dirty, reload, onSite }: { site: WpSite; dirty: boolean; reload: () => void; onSite: (s: WpSite) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useWpAdmin();
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<WpRun | null>(null);
  const running = s.runs.some((r) => r.state === 'running');
  const refresh = async () => {
    setBusy(true);
    try {
      onSite(await api.wordpress.refresh(s.instanceId));
    } catch (e) {
      notify.error('Zustand nicht gelesen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const updates = wpUpdateCount(s);
  const comps = [...s.plugins, ...s.themes];
  return (
    <SectionCard title="WordPress" icon={Globe} actions={admin ? <IconButton icon={RefreshCw} label="Zustand jetzt lesen" isDisabled={busy || running} onPress={() => void refresh()} data-testid="wp-refresh" /> : undefined}>
      <div className="space-y-4 text-sm" data-testid="wp-card">
        <p className="text-xs text-[var(--muted)]">
          {s.checkedAt ? `Geprüft ${fmt.dateTime(s.checkedAt)}` : 'Noch nicht geprüft'}
          {s.core ? ` · WordPress ${s.core}${s.coreUpdate ? ` (neu: ${s.coreUpdate})` : ''} · PHP ${s.php} · ${s.admins} Administratoren` : ''}
          {s.oidc ? ' · Anmeldung über Pocket ID' : ''}
        </p>
        {s.error ? <p className="text-[var(--danger)]">{s.error}</p> : null}
        {s.debugDisplay ? <p className="text-[var(--warning)]">PHP-Fehler werden Besuchern angezeigt (WP_DEBUG_DISPLAY).</p> : null}
        {s.vulnerabilities.length ? (
          <div data-testid="wp-vulns">
            <p className="mb-1 flex items-center gap-1.5 font-medium text-[var(--danger)]">
              <AlertTriangle size={15} aria-hidden /> {s.vulnerabilities.length === 1 ? 'Bekannte Sicherheitslücke' : `${s.vulnerabilities.length} bekannte Sicherheitslücken`}
            </p>
            <ul className="divide-y divide-[var(--separator)]">
              {s.vulnerabilities.map((v) => (
                <li key={`${v.kind}:${v.slug}:${v.title}`} className="py-1.5" data-testid="wp-vuln">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone={SEV_TONE[v.severity]}>{WP_SEVERITY_TEXT[v.severity]}</StatusChip>
                    <span className="font-medium">{v.kind === 'core' ? `WordPress ${v.version}` : `${comps.find((c) => c.slug === v.slug)?.name ?? v.slug} ${v.version}`}</span>
                    <span className="text-xs text-[var(--muted)]">{v.fixedIn ? `behoben ab ${v.fixedIn}` : 'noch keine Korrektur – deaktivieren erwägen'}</span>
                  </div>
                  <div className="text-xs">
                    {v.link ? (
                      <a href={v.link} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {v.title}
                      </a>
                    ) : (
                      v.title
                    )}
                    {v.cve ? ` · ${v.cve}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : s.checkedAt ? (
          <p className="text-[var(--success)]">Keine bekannten Sicherheitslücken (WPVulnerability).</p>
        ) : null}
        {comps.length ? (
          <details open={updates > 0}>
            <summary className="cursor-pointer">
              {s.plugins.length} {s.plugins.length === 1 ? 'Plugin' : 'Plugins'}, {s.themes.length} {s.themes.length === 1 ? 'Theme' : 'Themes'}{updates ? ` · ${updates} ${updates === 1 ? 'Update' : 'Updates'} offen` : ''}
            </summary>
            <ul className="mt-1 divide-y divide-[var(--separator)]" data-testid="wp-components">
              {comps.map((c) => (
                <li key={`${c.kind}:${c.slug}`} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                  <span className="text-xs text-[var(--muted)]">
                    {c.kind === 'theme' ? 'Theme' : 'Plugin'}
                    {c.active ? '' : ', inaktiv'} · {c.version}
                  </span>
                  {c.update ? <StatusChip tone="warning">{c.update}</StatusChip> : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {s.runs.length ? (
          <div>
            <p className="mb-1 font-medium">Aufträge</p>
            <ul className="divide-y divide-[var(--separator)]" data-testid="wp-runs">
              {s.runs.map((r) => (
                <li key={r.id} className="py-1.5" data-testid="wp-run">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.summary}</span>
                    <StatusChip tone={RUN_TONE[r.state]}>{WP_RUN_STATE_TEXT[r.state]}</StatusChip>
                    <span className="text-xs text-[var(--muted)]">{fmt.dateTime(r.startedAt)}</span>
                    {admin && r.kind === 'update' && r.snapshot && r.state !== 'running' ? <IconButton icon={RotateCcw} size="sm" label="Auf den Stand vor diesem Update zurückspielen" isDisabled={running || dirty} onPress={() => setRestore(r)} data-testid="wp-restore" /> : null}
                  </div>
                  {r.error ? <div className="text-xs text-[var(--danger)]">{r.error}</div> : null}
                  {r.steps.length ? (
                    <details open={r.state === 'running'}>
                      <summary className="cursor-pointer text-xs text-[var(--muted)]">Schritte</summary>
                      <ul className="mt-1 space-y-0.5 text-xs">
                        {r.steps.map((x) => (
                          <li key={x.step} className="flex items-start gap-2">
                            <StatusChip tone={STEP_TONE[x.state] ?? 'neutral'}>{x.state === 'ok' ? 'ok' : x.state === 'warn' ? 'Hinweis' : x.state === 'fail' ? 'Fehler' : 'läuft'}</StatusChip>
                            <span className="break-all">{x.msg}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <Dialog
        open={!!restore}
        onClose={() => setRestore(null)}
        title="Stand vor dem Update zurückspielen?"
        testId="wp-restore-confirm"
        footer={
          <>
            <Button variant="ghost" onPress={() => setRestore(null)}>
              Abbrechen
            </Button>
            <Button
              variant="primary"
              isPending={busy}
              onPress={() => {
                setBusy(true);
                void api.wordpress
                  .restore(s.instanceId, restore!.snapshot!)
                  .then(
                    () => (setRestore(null), notify.success('Zurückspielen gestartet'), reload()),
                    (e) => notify.error('Nicht gestartet', errorMessage(e)),
                  )
                  .finally(() => setBusy(false));
              }}
              data-testid="wp-restore-run"
            >
              Zurückspielen
            </Button>
          </>
        }
      >
        <p className="text-sm">Programm und Datenbank kommen auf den Stand vor „{restore?.summary}“ ({restore ? fmt.dateTime(restore.startedAt) : ''}). Hochgeladene Medien bleiben. Inhalte, die seither in WordPress geändert wurden (Beiträge, Kommentare, Bestellungen), gehen verloren.</p>
      </Dialog>
    </SectionCard>
  );
}

function WordPressChecksCard({ site: s, reload, onSite }: { site: WpSite; reload: () => void; onSite: (s: WpSite) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useWpAdmin();
  const [email, setEmail] = useState(s.reportEmail);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState(s.domainExpiry?.source === 'manual' ? (s.domainExpiry.expiresAt ?? '') : '');
  const [busy, setBusy] = useState('');
  useEffect(() => setEmail(s.reportEmail), [s.reportEmail]);
  const running = s.runs.some((r) => r.state === 'running');
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) notify.success(ok);
      reload();
    } catch (e) {
      notify.error('Nicht möglich', errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  const scanN = s.scan ? wpScanFindings(s.scan) : 0;
  const e = s.domainExpiry;
  const days = e?.expiresAt ? Math.floor((Date.parse(e.expiresAt) - Date.now()) / 86_400_000) : null;
  const maxDiff = s.visual.length ? Math.max(...s.visual.map((v) => v.diff ?? 0)) : null;
  const row = 'flex flex-wrap items-center gap-2 py-2';
  return (
    <SectionCard title="Prüfungen" icon={Search}>
      <div className="divide-y divide-[var(--separator)] text-sm" data-testid="wp-checks">
        <div className={row} data-testid="wp-scan">
          <span className="w-40 font-medium">Malware-Prüfung</span>
          {s.scan ? <StatusChip tone={scanN ? 'danger' : 'success'}>{scanN ? `${scanN} Funde` : 'ohne Funde'}</StatusChip> : <StatusChip>noch nicht geprüft</StatusChip>}
          <span className="flex-1 text-xs text-[var(--muted)]">{s.scan ? `${fmt.dateTime(s.scan.checkedAt)} · täglich automatisch${s.scan.clamav === null ? ' · ClamAV nicht installiert' : ''}` : 'täglich automatisch'}</span>
          {admin ? (
            <Button size="sm" variant="ghost" isPending={busy === 'scan'} isDisabled={running} onPress={() => void act('scan', () => api.wordpress.scan(s.instanceId), 'Prüfung gestartet')} data-testid="wp-scan-run">
              Jetzt prüfen
            </Button>
          ) : null}
          {scanN && s.scan ? (
            <details className="w-full">
              <summary className="cursor-pointer text-xs text-[var(--muted)]">Funde</summary>
              <ul className="mt-1 space-y-0.5 font-mono text-xs break-all">
                {[...s.scan.coreModified.map((f) => `WordPress: ${f}`), ...s.scan.pluginModified.map((p) => `${p.plugin}: ${p.file}`), ...s.scan.uploadsPhp.map((f) => `PHP im Upload: ${f}`), ...s.scan.patterns.map((f) => `Muster: ${f}`), ...(s.scan.clamav ?? []).map((f) => `ClamAV: ${f}`)].slice(0, 50).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        <div className={row} data-testid="wp-php">
          <span className="w-40 font-medium">PHP-Fehler (24 h)</span>
          <StatusChip tone={s.errors24h.fatal ? 'danger' : s.errors24h.total ? 'warning' : 'success'}>{s.errors24h.total ? `${s.errors24h.fatal} schwere, ${s.errors24h.total} gesamt` : 'keine'}</StatusChip>
          {s.errors24h.recent.length ? (
            <details className="w-full">
              <summary className="cursor-pointer text-xs text-[var(--muted)]">Letzte Meldungen</summary>
              <ul className="mt-1 space-y-0.5 font-mono text-xs break-all">
                {s.errors24h.recent.map((x, i) => (
                  <li key={i}>{x.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        <div className={row} data-testid="wp-domain">
          <span className="w-40 font-medium">Domain läuft ab</span>
          {e?.expiresAt ? <StatusChip tone={days !== null && days <= 7 ? 'danger' : days !== null && days <= 30 ? 'warning' : 'success'}>{fmt.date(e.expiresAt)}</StatusChip> : <StatusChip>unbekannt</StatusChip>}
          <span className="flex-1 text-xs text-[var(--muted)]">{e ? `${e.domain}${e.source ? ` · ${SOURCE_TEXT[e.source] ?? e.source}` : ''}${e.error ? ` · ${e.error}` : ''}` : 'täglich beim Registrar bzw. über RDAP'}</span>
          {admin ? <IconButton icon={RefreshCw} size="sm" label="Ablauf jetzt abfragen" isDisabled={!!busy} onPress={() => void act('exp', () => api.wordpress.refreshDomainExpiry(s.instanceId))} data-testid="wp-domain-refresh" /> : null}
          {admin ? (
            <div className="flex w-full items-end gap-2">
              <DateField label="Ablauf von Hand (falls keine Abfrage möglich)" value={expiry} onChange={setExpiry} className="max-w-64" data-testid="wp-domain-manual" />
              <Button size="sm" variant="ghost" isDisabled={!!busy || expiry === (e?.source === 'manual' ? (e.expiresAt ?? '') : '')} onPress={() => void act('man', () => api.wordpress.setDomainExpiry(s.instanceId, expiry || null), 'Ablaufdatum gespeichert')}>
                Übernehmen
              </Button>
            </div>
          ) : null}
        </div>
        <div className={row} data-testid="wp-visual">
          <span className="w-40 font-medium">Bildvergleich</span>
          {maxDiff === null ? <StatusChip>noch kein Update</StatusChip> : <StatusChip tone={maxDiff >= 2 ? 'warning' : 'success'}>{maxDiff >= 2 ? 'sichtbare Änderung' : 'unverändert'}</StatusChip>}
          <span className="flex-1 text-xs text-[var(--muted)]">{s.visual.length ? s.visual.map((v) => `${v.path} ${v.diff === null ? '–' : `${v.diff.toFixed(1)} %`}`).join(' · ') : 'Wichtigste Seiten vor und nach jedem Update'}</span>
        </div>
        <div className={row} data-testid="wp-backups">
          <span className="w-40 font-medium">Sicherungen</span>
          {s.backups ? <StatusChip tone={s.backups.count ? 'success' : 'warning'}>{s.backups.count} vorhanden</StatusChip> : <StatusChip>unbekannt</StatusChip>}
          <span className="flex-1 text-xs text-[var(--muted)]">{s.backups?.latest ? `letzte ${fmt.dateTime(s.backups.latest)} · täglich auf dem Server` : 'täglich auf dem Server'}</span>
        </div>
        <div className="py-2" data-testid="wp-report">
          <FormGrid cols={2}>
            <TextField
              label="Monatsbericht an (E-Mail)"
              type="email"
              value={email}
              onChange={(v) => (setEmail(v), setEmailError(null))}
              error={emailError}
              disabled={!admin}
              placeholder="leer = nur in Dateien"
              hint="Am 1. jedes Monats als PDF; liegt immer auch in Dateien → Website-Berichte."
              data-testid="wp-report-email"
            />
          </FormGrid>
          {admin && email.trim() !== s.reportEmail ? (
            <Button
              size="sm"
              className="mt-2"
              isPending={busy === 'mail'}
              onPress={() => {
                setBusy('mail');
                void api.wordpress
                  .setReportEmail(s.instanceId, email)
                  .then(
                    (x) => (onSite(x), notify.success('Gespeichert')),
                    (err) => {
                      const fe = (err as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
                      if (fe.length) setEmailError(fe[0]!.message);
                      else notify.error('Nicht gespeichert', errorMessage(err));
                    },
                  )
                  .finally(() => setBusy(''));
              }}
              data-testid="wp-report-email-save"
            >
              Adresse speichern
            </Button>
          ) : null}
          {s.reports.length ? (
            <ul className="mt-2 divide-y divide-[var(--separator)] text-xs" data-testid="wp-reports">
              {s.reports.slice(0, 6).map((r) => (
                <li key={r.month} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1 font-medium">{fmt.date(r.month).slice(3)}</span>
                  <span className="text-[var(--muted)]">{r.sentAt ? `gesendet an ${r.sentTo}` : r.error ? `nicht gesendet: ${r.error}` : 'nur in Dateien'}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </SectionCard>
  );
}

/** Auswahl für sichere Updates (Vorgabe: alles mit Update; Komponenten mit Sicherheitslücke zuerst) */
function WpUpdateDialog({ site: s, open, onClose, onStarted }: { site: WpSite; open: boolean; onClose: () => void; onStarted: () => void }) {
  const { api } = useApp();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const items = [
    ...(s.coreUpdate ? [{ key: 'core', label: `WordPress ${s.core} → ${s.coreUpdate}`, vuln: s.vulnerabilities.some((v) => v.kind === 'core') }] : []),
    ...[...s.plugins, ...s.themes].filter((c) => c.update).map((c) => ({ key: `${c.kind}:${c.slug}`, label: `${c.name} ${c.version} → ${c.update}`, vuln: s.vulnerabilities.some((v) => v.kind === c.kind && v.slug === c.slug) })),
  ].sort((a, b) => Number(b.vuln) - Number(a.vuln));
  useEffect(() => {
    if (open) setSel(new Set(items.map((i) => i.key)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const input = (): WpUpdateInput => ({
    core: sel.has('core'),
    plugins: [...sel].filter((k) => k.startsWith('plugin:')).map((k) => k.slice(7)),
    themes: [...sel].filter((k) => k.startsWith('theme:')).map((k) => k.slice(6)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Sichere Updates"
      testId="wp-update"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button
            variant="primary"
            isPending={busy}
            isDisabled={!sel.size || s.runs.some((r) => r.state === 'running')}
            onPress={() => {
              setBusy(true);
              void api.wordpress
                .update(s.instanceId, input())
                .then(
                  () => (onClose(), notify.success('Update gestartet', 'Fortschritt in der Karte „WordPress“.'), onStarted()),
                  (e) => notify.error('Nicht gestartet', errorMessage(e)),
                )
                .finally(() => setBusy(false));
            }}
            data-testid="wp-update-run"
          >
            Aktualisieren
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        {items.length ? (
          <ul className="divide-y divide-[var(--separator)]" data-testid="wp-update-items">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-2 py-1.5">
                <Checkbox label={i.label} checked={sel.has(i.key)} onChange={(v) => setSel((cur) => new Set(v ? [...cur, i.key] : [...cur].filter((k) => k !== i.key)))} />
                {i.vuln ? <StatusChip tone="danger">Sicherheitslücke</StatusChip> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[var(--muted)]">Alles ist aktuell.</p>
        )}
        <p className="text-xs text-[var(--muted)]">Ablauf: Website prüfen → Programm und Datenbank sichern → aktualisieren → Website und Anmeldung prüfen. Schlägt die Prüfung fehl, setzt CMX automatisch zurück. Danach vergleicht CMX die wichtigsten Seiten mit Bildern von vorher und meldet sichtbare Änderungen.</p>
      </div>
    </Dialog>
  );
}
