/**
 * 7.2 Plattformdienste wie Altversion (CMX Server → Sicherheit → Verbundene Dienste): bestätigte Zustände,
 * lesende Prüfaufträge mit Vorschau, Prüfabläufe, begrenzter Supportzugang und Plattformnachweise.
 */
import {
  regionNumber,
  PLATFORM_RESULT_TEXT,
  PLATFORM_STATE_TEXT,
  SUPPORT_GRANT_MINUTES,
  type PlatformAction,
  type PlatformActionState,
  type PlatformIntent,
  type PlatformOverview,
  type PlatformRun,
  type PlatformRunPreview,
  type PlatformService,
  type PlatformServiceState,
  type SupportGrant,
  type SupportGrantCreated,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Activity, Button, Dialog, Download, History, notify, FormGrid, IconButton, KeyRound, ListChecks, RefreshCw, SectionCard, SelectField, SimulatedBadge, StatusChip, TextField, useFormat, X, type Tone } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { downloadText, errorMessage, useLoad } from '../../app/hooks';


const TONE: Record<PlatformServiceState | PlatformActionState, Tone> = {
  not_configured: 'neutral',
  reachable: 'success',
  authorized: 'success',
  incompatible: 'warning',
  degraded: 'danger',
  denied: 'danger',
  unknown: 'warning',
  stale: 'warning',
  disabled: 'neutral',
  queued: 'neutral',
  running: 'accent',
  succeeded: 'success',
  failed: 'danger',
  unknown_result: 'warning',
  cancelled: 'neutral',
};
const result = (code: string) => (code ? (PLATFORM_RESULT_TEXT[code] ?? code) : '');
const key = () => crypto.randomUUID();

export function PlatformSection() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);
  const overview = useLoad(() => api.platform.overview(), [api, tick]);
  const actions = useLoad(() => api.platform.actions(), [api, tick]);
  const runs = useLoad(() => api.platform.runs(), [api, tick]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ service: PlatformService; intent: PlatformIntent; key: string } | null>(null);
  const [runPreview, setRunPreview] = useState<(PlatformRunPreview & { key: string }) | null>(null);
  const ov: PlatformOverview | null = overview.value;

  // laufende Aufträge nachladen, bis der Worker sie bestätigt hat
  const open = (actions.value ?? []).some((a) => a.state === 'queued' || a.state === 'running');
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(reload, 2000);
    return () => clearTimeout(t);
  }, [open, tick]);

  if (!can('servers.read')) return null;
  const perform = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      reload();
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const workerOld = ov && (!ov.workerSeenAt || Date.now() - Date.parse(ov.workerSeenAt) > 5 * 60_000);

  return (
    <section aria-label="Verbundene Dienste" className="mt-6 space-y-4" data-testid="platform">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-xl font-semibold">Verbundene Dienste</h2>
          <p className="text-sm text-[var(--muted)]">Bestätigte Zustände, aktuelle Daten und nachvollziehbare Aufträge.</p>
        </div>
        {ov?.simulated ? <SimulatedBadge /> : null}
        <IconButton icon={RefreshCw} label="Dienststatus neu laden" onPress={reload} isDisabled={busy} />
        {ov?.canManage ? (
          <Button onPress={() => void perform(async () => void (await api.platform.sync()))} isDisabled={busy} data-testid="platform-sync">
            Dienste aus der Installation übernehmen
          </Button>
        ) : null}
        <Button icon={ListChecks} onPress={() => void perform(async () => setRunPreview({ ...(await api.platform.previewRun()), key: key() }))} isDisabled={busy || !ov?.services.some((s) => s.state !== 'disabled')} data-testid="platform-run-prepare">
          Alle Dienste prüfen
        </Button>
      </div>
      {overview.status === 'error' ? <p className="text-sm text-[var(--danger)]">{overview.error}</p> : null}
      {workerOld && ov?.services.length ? (
        <p className="rounded-lg border border-[var(--warning)] p-3 text-sm" data-testid="platform-worker-hint">
          Der Plattform-Worker hat noch keine aktuelle Rückmeldung. Eingeplante Prüfungen sind noch nicht bestätigt.
        </p>
      ) : null}

      <div className="cmx-card cmx-table-scroll">
        <table className="cmx-table" aria-label="Verbundene Dienste">
          <thead>
            <tr>
              <th>Dienst</th>
              <th>Zustand</th>
              <th>Bestätigte Version</th>
              <th>Letzte Prüfung</th>
              <th>Ziel</th>
              <th aria-label="Aktionen" />
            </tr>
          </thead>
          <tbody>
            {(ov?.services ?? []).map((s) => (
              <tr key={s.id} data-testid="platform-service">
                <td className="cmx-primary-cell">{s.name}</td>
                <td>
                  <StatusChip tone={TONE[s.state]}>{PLATFORM_STATE_TEXT[s.state]}</StatusChip>
                  {s.resultCode ? <div className="text-xs text-[var(--muted)]">{result(s.resultCode)}</div> : null}
                </td>
                <td>{s.observedVersion ?? 'Unbekannt'}</td>
                <td>{s.checkedAt ? fmt.dateTime(s.checkedAt) : 'Noch nie'}</td>
                <td className="break-all">{s.endpoint}</td>
                <td>
                  <IconButton
                    icon={Activity}
                    label={`${s.name} prüfen`}
                    isDisabled={busy || s.state === 'disabled'}
                    onPress={() => void perform(async () => setPreview({ service: s, intent: await api.platform.preview(s.id), key: key() }))}
                  />
                </td>
              </tr>
            ))}
            {ov && !ov.services.length ? (
              <tr>
                <td colSpan={6} className="text-[var(--muted)]">
                  Noch keine Dienste aus der Installationskonfiguration übernommen.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <SectionCard title="Deine Aufträge" icon={Activity}>
        <ActionsList rows={actions.value ?? []} onCancel={(a) => void perform(async () => void (await api.platform.cancel(a.id)))} busy={busy} />
      </SectionCard>

      <SectionCard title="Prüfabläufe" icon={ListChecks}>
        <p className="mb-2 text-sm text-[var(--muted)]">Vorhandene Dienste gemeinsam prüfen. Vorschau und Ausführung verwenden dieselben aktuellen Berechtigungen wie einzelne Prüfungen.</p>
        <RunsList rows={runs.value ?? []} busy={busy} onResume={(r) => void perform(async () => void (await api.platform.resumeRun(r.id)))} />
      </SectionCard>

      {ov?.canManage ? <SupportAccess services={ov.services} onChange={reload} /> : null}
      {ov?.canManage ? <Evidence tick={tick} /> : null}

      <Dialog
        open={!!preview}
        onClose={() => setPreview(null)}
        title={`${preview?.service.name ?? ''} prüfen`}
        testId="platform-check-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setPreview(null)}>
              Abbrechen
            </Button>
            <Button
              variant="primary"
              isPending={busy}
              data-testid="platform-check-run"
              onPress={() =>
                void perform(async () => {
                  const p = preview!;
                  await api.platform.check(p.service.id, p.intent.intentHash, p.key);
                  setPreview(null);
                  notify.success('Prüfung eingeplant');
                })
              }
            >
              Prüfung einplanen
            </Button>
          </>
        }
      >
        <p className="text-sm">{preview?.intent.effects}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">Das Ergebnis wird nach der tatsächlichen Ausführung durch den Worker angezeigt.</p>
      </Dialog>
      <Dialog
        open={!!runPreview}
        onClose={() => setRunPreview(null)}
        title="Prüfablauf bestätigen"
        testId="platform-run-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setRunPreview(null)}>
              Abbrechen
            </Button>
            <Button
              variant="primary"
              isPending={busy}
              data-testid="platform-run-start"
              onPress={() =>
                void perform(async () => {
                  const r = runPreview!;
                  await api.platform.startRun(r.previewHash, r.serviceIds, r.key);
                  setRunPreview(null);
                  notify.success('Prüfablauf eingeplant');
                })
              }
            >
              Prüfablauf einplanen
            </Button>
          </>
        }
      >
        <p className="text-sm">{runPreview?.effects}</p>
      </Dialog>
    </section>
  );
}

function ActionsList({ rows, onCancel, busy }: { rows: PlatformAction[]; onCancel: (a: PlatformAction) => void; busy: boolean }) {
  const fmt = useFormat();
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">Noch keine Aufträge.</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="platform-actions">
      {rows.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="platform-action">
          <span className="font-medium">{a.serviceName}</span>
          <StatusChip tone={TONE[a.state]}>{PLATFORM_STATE_TEXT[a.state]}</StatusChip>
          {a.resultCode ? <span className="text-[var(--muted)]">{result(a.resultCode)}</span> : null}
          <span className="text-xs text-[var(--muted)]">
            {fmt.dateTime(a.createdAt)} · {a.origin}
          </span>
          {a.state === 'queued' ? <IconButton icon={X} size="sm" label={`Auftrag ${a.serviceName} abbrechen`} isDisabled={busy} onPress={() => onCancel(a)} /> : null}
        </li>
      ))}
    </ul>
  );
}

function RunsList({ rows, busy, onResume }: { rows: PlatformRun[]; busy: boolean; onResume: (r: PlatformRun) => void }) {
  const fmt = useFormat();
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">Noch keine Prüfabläufe.</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="platform-runs">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-3 text-sm" data-testid="platform-run">
          <span className="font-medium">{fmt.dateTime(r.createdAt)}</span>
          <span>Bestätigt {r.completed}</span>
          <span className={r.failed ? 'text-[var(--danger)]' : ''}>Fehlgeschlagen {r.failed}</span>
          <span className="text-[var(--muted)]">Ausstehend {r.pending}</span>
          {r.canResume ? (
            <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => onResume(r)}>
              Fehlgeschlagene Schritte erneut prüfen
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Begrenzter Supportzugang: eine Gegenstelle darf einen Dienst 30 Minuten lesend prüfen */
function SupportAccess({ services, onChange }: { services: PlatformService[]; onChange: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [tick, setTick] = useState(0);
  const grants = useLoad(() => api.platform.grants(), [api, tick]);
  const [form, setForm] = useState<{ managerId: string; managerOrigin: string; managerSubject: string; serviceId: string } | null>(null);
  const [saveErrors, setErrors] = useState<Record<string, string>>({});
  const errors = useLiveErrors(saveErrors, form);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<SupportGrantCreated | null>(null);
  const requestKey = useRef('');
  const usable = services.filter((s) => s.state !== 'disabled');
  const start = () => {
    requestKey.current = key();
    setErrors({});
    setForm({ managerId: '', managerOrigin: '', managerSubject: '', serviceId: usable[0]?.id ?? '' });
  };
  const submit = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const r = await api.platform.createGrant({ ...form, requestKey: requestKey.current });
      setForm(null);
      setReceipt(r);
      setTick((t) => t + 1);
      onChange();
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      if (!fe.length) notify.error('Supportzugang nicht erstellt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (g: SupportGrant) => {
    try {
      await api.platform.revokeGrant(g.id);
      setTick((t) => t + 1);
    } catch (e) {
      notify.error('Widerruf fehlgeschlagen', errorMessage(e));
    }
  };
  const rows = grants.value ?? [];
  return (
    <SectionCard
      title="Begrenzter Supportzugang"
      icon={KeyRound}
      actions={
        <Button size="sm" onPress={start} isDisabled={!usable.length} data-testid="support-prepare">
          Supportzugang vorbereiten
        </Button>
      }
    >
      <p className="mb-2 text-sm text-[var(--muted)]">
        Eine Gegenstelle darf den gewählten Dienst während {SUPPORT_GRANT_MINUTES} Minuten lesend prüfen. Der Zugangsschlüssel wird nur einmal angezeigt; die Freigabe lässt sich jederzeit widerrufen.
      </p>
      {rows.length ? (
        <ul className="flex flex-col gap-2" data-testid="support-grants">
          {rows.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="support-grant">
              <span className="font-medium">{g.managerId}</span>
              <span className="text-[var(--muted)]">{g.managerSubject}</span>
              <span>{g.serviceName}</span>
              <StatusChip tone={g.state === 'active' ? 'success' : 'neutral'}>{g.state === 'active' ? 'Aktiv' : g.state === 'expired' ? 'Abgelaufen' : 'Widerrufen'}</StatusChip>
              <span className="text-xs text-[var(--muted)]">bis {fmt.dateTime(g.expiresAt)}</span>
              {g.state === 'active' ? (
                <Button size="sm" variant="ghost" onPress={() => void revoke(g)} aria-label={`Freigabe ${g.managerId} widerrufen`}>
                  Widerrufen
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Keine Supportfreigaben.</p>
      )}
      <Dialog
        open={!!form}
        onClose={() => setForm(null)}
        title="Lesenden Supportzugang freigeben"
        testId="support-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setForm(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void submit()} data-testid="support-submit">
              {SUPPORT_GRANT_MINUTES} Minuten freigeben
            </Button>
          </>
        }
      >
        {form ? (
          <FormGrid cols={1}>
            <TextField label="Kennung der Gegenstelle" required value={form.managerId} onChange={(v) => setForm({ ...form, managerId: v })} error={errors.managerId} data-testid="support-manager" />
            <TextField label="HTTPS-Origin der Gegenstelle" required value={form.managerOrigin} onChange={(v) => setForm({ ...form, managerOrigin: v })} error={errors.managerOrigin} placeholder="https://support.example.ch" data-testid="support-origin" />
            <TextField label="Verantwortliche Identität der Gegenstelle" required value={form.managerSubject} onChange={(v) => setForm({ ...form, managerSubject: v })} error={errors.managerSubject} data-testid="support-subject" />
            <SelectField label="Dienst" required value={form.serviceId} onChange={(v) => v && setForm({ ...form, serviceId: v })} options={usable.map((s) => ({ value: s.id, label: s.name }))} />
          </FormGrid>
        ) : null}
      </Dialog>
      <Dialog
        open={!!receipt}
        onClose={() => setReceipt(null)}
        title={receipt?.token ? 'Supportzugang erstellt' : 'Supportfreigabe abgleichen'}
        testId="support-receipt"
        footer={
          <Button variant="ghost" onPress={() => setReceipt(null)}>
            Schliessen
          </Button>
        }
      >
        {receipt?.token ? (
          <div className="space-y-2 text-sm">
            <p>Der Schlüssel wird nur jetzt angezeigt. Übergib ihn geschützt an die freigegebene Gegenstelle.</p>
            <code className="block break-all rounded-lg bg-[var(--default)] p-3 text-xs" data-testid="support-token">
              {receipt.token}
            </code>
            <p className="text-xs text-[var(--muted)]">
              Umfang: lesende Prüfung von „{receipt.grant.serviceName}“ bis {fmt.dateTime(receipt.grant.expiresAt)}. Aufruf von Server zu Server mit <code>Authorization: Bearer …</code> an <code>/api/v1/platform/support/status</code> und <code>/api/v1/platform/support/checks</code>.
            </p>
          </div>
        ) : (
          <p className="text-sm">Der einmalige Schlüssel ist nicht mehr verfügbar. Widerrufe diese Freigabe, bevor Du einen neuen Zugang vorbereitest.</p>
        )}
      </Dialog>
    </SectionCard>
  );
}

/** Plattformnachweise der letzten 24 Stunden (nur gespeicherte Aufträge, keine SLA-Messung) */
function Evidence({ tick }: { tick: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const rep = useLoad(() => api.platform.report(), [api, tick]);
  const csv = async () => {
    try {
      const r = await api.platform.reportCsv();
      downloadText(r.filename, r.content);
    } catch (e) {
      notify.error('CSV nicht erstellt', errorMessage(e));
    }
  };
  const r = rep.value;
  return (
    <SectionCard
      title="Plattformnachweise der letzten 24 Stunden"
      icon={History}
      actions={
        <Button size="sm" icon={Download} onPress={() => void csv()} isDisabled={!r?.items.length} data-testid="platform-csv">
          CSV
        </Button>
      }
    >
      {r ? <p className="mb-2 text-xs text-[var(--muted)]">Stand {fmt.dateTime(r.to)} · {r.interpretation}</p> : null}
      <div className="overflow-x-auto">
        <table className="cmx-table" aria-label="Plattformnachweise">
          <thead>
            <tr>
              <th>Dienst</th>
              <th>Aufträge</th>
              <th>Bestätigt</th>
              <th>Fehlgeschlagen/unklar</th>
              <th>Über Supportzugang</th>
              <th>Bestätigungsdauer</th>
              <th>Zustand</th>
            </tr>
          </thead>
          <tbody>
            {(r?.items ?? []).map((i) => (
              <tr key={i.serviceId}>
                <td className="cmx-primary-cell">{i.serviceName}</td>
                <td>{i.actions}</td>
                <td>{i.succeeded}</td>
                <td>{i.failed}</td>
                <td>{i.supportChecks}</td>
                <td>{i.meanSeconds === null ? 'Nicht gemessen' : `${regionNumber(i.meanSeconds)} s`}</td>
                <td>{PLATFORM_STATE_TEXT[i.state]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
