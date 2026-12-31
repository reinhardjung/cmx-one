import type { Webscan, WebscanConsent, WebscanInput, WebscanStatus } from '@cmx/contracts';
import { Button, Copy, EditorHeader, ErrorState, Folder, ForbiddenState, IconButton, LoadingState, notify, Radar, Receipt as ReceiptIcon, RefreshCw, SectionCard, StatusChip, TextField, Users } from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { pageInstalled } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { AsideCard, EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { ScanArticle, ScanFiles, ScanLog } from './scan-ui';
import { ConsentLine, SendIcons, useScanTargets } from './ScanConsent';
import { WebscanStateChip } from './Webscan';
import { ScannerLine } from './WebscanScanner';

const back = () => navigate(href('webscan', 'system'));
const DOMAIN = /^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}$/u;

/**
 * WebScan (Reiny 24.12.2026; seit 29.12.2026 gleich aufgebaut wie der Netzscan, Regeln 123, 150 und 169): Kontakt, öffentliche IP
 * seines Routers und Domain, beim nächsten Mal ausgefüllt. Nach der Prüfung der Adressen entsteht der Link für die Unterschrift,
 * erst danach startet der Scan. Der laufende Stand kommt getrennt vom Datensatz, damit das Nachladen nie eine Eingabe überschreibt.
 */
export function WebscanEditor({ id }: { id: string }) {
  const { api, session, settings } = useApp();
  const can = useCan();
  const ed = useEditor<Webscan, WebscanInput>(api.webscans, id, () => ({ contactId: null, targetServerId: null, targets: '', domains: '', articleId: null, variantId: null, responsibleUserId: session.user.id, notes: [] }));
  const [now, setNow] = useState<WebscanStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const setup = useLoad(() => api.webscans.setup(), [api]);
  const recordId = ed.record?.id;
  const targets = useScanTargets(ed.draft.contactId);

  const refresh = useCallback(() => {
    if (recordId) api.webscans.status(recordId).then(setNow, () => undefined);
  }, [api, recordId]);
  useEffect(refresh, [refresh]);
  const active = now?.state === 'running' || now?.state === 'waiting';
  // offener Link: nachsehen, ob der Kunde inzwischen geöffnet oder unterschrieben hat
  const every = active ? 3000 : now?.consent?.url || (now?.state === 'done' && now.report) ? 10_000 : 0;
  useEffect(() => {
    if (!every) return;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), every);
    return () => clearInterval(t);
  }, [every, refresh]);

  /** von Hand eingetragen: Dann füllt die Wahl des Kontakts nichts mehr aus */
  const own = useRef(false);
  const chosen = useRef<string | null>(null);
  // „Jetzt scannen“ an der Seite eines externen Servers
  const preset = useRoute().params.get('server');
  const { isNew, update } = ed;
  useEffect(() => {
    if (!isNew || !preset) return;
    api.servers.get(preset).then(
      (s) => {
        own.current = true;
        update({ contactId: s.contactId, targetServerId: s.id, targets: s.ipAddress, domains: DOMAIN.test(s.hostname) ? s.hostname : '' });
      },
      (e) => notify.error('Server nicht geladen', errorMessage(e)),
    );
  }, [api, isNew, preset, update]);

  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen WebScan" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const ro = !can('files.write');
  const state = now?.state ?? ed.record?.state ?? 'new';
  const open = state === 'new' || state === 'failed';
  const locked = ro || !open || busy;
  // Artikel und Belege gehören zum Paket Business (Regel 136)
  const billing = can('receipts.write') && pageInstalled('receipts', settings.packages);
  const changed = ed.isNew || (['contactId', 'targets', 'domains'] as const).some((k) => d[k] !== ed.record?.[k]);
  const checked = open && !changed ? (now?.checked ?? null) : null;
  const consent = !changed ? (now?.consent ?? null) : null;
  const scanner = setup.value?.scanner?.ready ? setup.value.scanner : null;

  const typed = (patch: Partial<WebscanInput>) => {
    const next = { ...d, ...patch };
    own.current = !!(next.targets.trim() || next.domains.trim());
    ed.update(patch);
  };
  const chooseContact = (contactId: string | null) => {
    ed.update({ contactId });
    if (!ed.isNew || own.current) return;
    ed.update({ targets: '', domains: '' });
    chosen.current = contactId;
    if (!contactId) return;
    // Angaben vom letzten Mal desselben Kunden; was von Hand eingetragen ist, bleibt
    api.webscans.list({ page: 1, pageSize: 1, filters: { contactId }, sort: { field: 'createdAt', direction: 'desc' }, includeArchived: true }).then(
      ({ items: [last] }) => last && chosen.current === contactId && !own.current && ed.update({ targets: last.targets, domains: last.domains }),
      () => undefined,
    );
  };
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify.error(what, errorMessage(e));
      refresh();
    } finally {
      setBusy(false);
    }
  };
  /** Geprüft und gescannt wird immer der gespeicherte Stand */
  const act = async (what: string, fn: (id: string) => Promise<WebscanStatus>) => {
    const rec = ed.isNew || ed.dirty ? await ed.save() : ed.record;
    if (!rec) return;
    await run(what, async () => setNow(await fn(rec.id)));
    if (ed.isNew) navigate(href(`webscan/${rec.id}`, 'system'), { replace: true });
  };
  const check = () => act('Adressen nicht geprüft', (x) => api.webscans.check(x));
  const start = () => act('Scan nicht gestartet', (x) => api.webscans.start(x));
  const sendWith = (fn: CallSend) => (via: 'email' | 'sms', to: string) =>
    void run('Nicht verschickt', async () => {
      setNow(await fn(recordId!, via, to));
      notify.success(via === 'email' ? 'E-Mail verschickt' : 'SMS verschickt');
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(consent!.url!);
      notify.success('Link kopiert');
    } catch {
      notify.error('Nicht kopiert', 'Der Browser erlaubt das Kopieren nicht.');
    }
  };
  const createReceipt = () =>
    run('Rechnung nicht erstellt', async () => {
      const r = await api.webscans.createReceipt(recordId!);
      notify.success(`Rechnung ${r.number} erstellt`);
      navigate(href(`receipts/${r.id}`, 'business'));
    });
  const ready = !!checked && (!now?.consentNeeded || !!consent?.signedAt);

  return (
    <div className="pb-6" data-testid="webscan-editor">
      <EditorHeader
        title={ed.record ? `WebScan ${ed.record.customer}`.trim() : 'Neuer WebScan'}
        subtitle="WebScan"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('webscan/new', 'system'), { force: true })}
        addLabel="WebScan: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="WebScan"
            readOnly={ro}
            canDelete={can('files.delete')}
            dirty={ed.dirty}
            actions={
              <>
                <SendIcons what="Bericht" targets={targets} hasContact={!!d.contactId} disabled={ro || busy || !now?.report || ed.dirty} onSend={sendWith(api.webscans.send)} testId="webscan-send" />
                {billing ? <IconButton icon={ReceiptIcon} label="Rechnung erstellen" isDisabled={!now?.report || !!now.receipt || !ed.record?.contactId || !ed.record.articleId || ed.dirty || busy} onPress={() => void createReceipt()} data-testid="webscan-receipt" /> : null}
              </>
            }
            onDuplicate={(x) => api.webscans.duplicate(x)}
            onArchive={(x, a) => api.webscans.setArchived(x, a)}
            onRemove={(x, v) => api.webscans.remove(x, v)}
            onDuplicated={(x) => navigate(href(`webscan/${x}`, 'system'))}
            onDone={back}
            testIdPrefix="webscan"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`webscan/${s.id}`, 'system'), { replace: true });
                else if (s) refresh();
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="WebScan" icon={Radar} actions={<span data-testid="webscan-state"><WebscanStateChip state={state} /></span>}>
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <TextField label="Öffentliche IP des Routers" value={d.targets} onChange={(v) => typed({ targets: v })} disabled={locked} placeholder="203.0.113.10" error={ed.fieldErrors.targets} data-testid="webscan-targets" />
                <TextField label="Domain" value={d.domains} onChange={(v) => typed({ domains: v })} disabled={locked} placeholder="muster.ch" error={ed.fieldErrors.domains} data-testid="webscan-domains" />
              </div>
              {open ? (
                <p className="text-xs text-[var(--muted)]">
                  Die IP wird auf offene Ports geprüft, die Domain auf Webseite, Zertifikat, DNS, Mail-Schutz und Unteradressen, beide auf bekannte Lücken. Mehrere mit Komma trennen. IP nicht bekannt? Trag nur die Domain ein: Öffnet der Kunde den Link für die Unterschrift, schlägt CMX One seine IP vor.
                </p>
              ) : null}
              {checked ? (
                <div className="space-y-1 text-sm" data-testid="webscan-checked">
                  {checked.length ? (
                    <>
                      <div className="font-medium">Gehört diese Adresse zum Kunden?</div>
                      <ul>
                        {checked.map((t) => (
                          <li key={t.ip}>
                            {t.ip} <span className="text-[var(--muted)]">{[t.hostname, t.owner, t.country].filter(Boolean).join(' · ') || 'keine Angaben im Register'}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="text-[var(--muted)]">
                        In der Firewall {scanner?.ipAddress ? <strong>{scanner.ipAddress}</strong> : 'die Adresse des Scanners'} für die Dauer des Scans von der automatischen Sperre ausnehmen, aber keine Ports öffnen.
                      </p>
                    </>
                  ) : (
                    <p className="text-[var(--muted)]">Geprüft wird nur die Domain.</p>
                  )}
                </div>
              ) : null}
              {open && (ed.isNew || now?.consentNeeded) && !consent?.signedAt ? (
                <div>
                  <div className="flex items-end gap-1">
                    <div className="group min-w-0 flex-1">
                      <TextField
                        label="Link für den Kunden"
                        value={consent?.url ?? ''}
                        onChange={() => undefined}
                        readOnly
                        placeholder="Entsteht beim Prüfen der Adressen"
                        data-testid="webscan-link"
                        endContent={
                          consent?.url ? (
                            <span className="transition-opacity [@media(hover:hover)]:[.group:not(:hover)_&:not(:has(:focus-visible))]:opacity-0">
                              <IconButton icon={Copy} label="Link kopieren" size="sm" onPress={() => void copy()} tooltip={false} data-testid="webscan-copy" />
                            </span>
                          ) : undefined
                        }
                      />
                    </div>
                    <SendIcons what="Link" targets={targets} hasContact={!!d.contactId} disabled={ro || busy || !consent?.url || ed.dirty} onSend={sendWith(api.webscans.sendConsent)} testId="webscan-consent" />
                  </div>
                  <p className="mt-1 text-sm text-[var(--muted)]">Der Kunde unterschreibt auf der Seite des Links. Erst danach lässt sich der Scan starten. Die eigene Firma braucht keine Unterschrift.</p>
                </div>
              ) : null}
              {consent?.signedAt ? (
                <div>
                  <ConsentLine consent={consent} onRevoked={open ? refresh : undefined} readOnly={ro} />
                  {open && consent.notify ? <p className="text-sm text-[var(--muted)]">Beim Start geht eine kurze Info an {consent.notify}.</p> : open && consent.notify === '' ? <p className="text-sm text-[var(--muted)]">Beim Kontakt steht keine E-Mail-Adresse. Bitte informiere den Kunden selbst.</p> : null}
                </div>
              ) : null}
              {open && consent ? <SeenIp consent={consent} disabled={locked} onUse={(ip) => typed({ targets: [d.targets.trim(), ip].filter(Boolean).join(', ') })} /> : null}
              <Progress now={now} />
              {open && setup.value ? <ScannerLine setup={setup.value} onChanged={setup.reload} /> : null}
              {open ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {checked ? <IconButton icon={RefreshCw} label="Adressen erneut prüfen" isDisabled={ro || busy || !scanner} onPress={() => void check()} data-testid="webscan-recheck" /> : null}
                  {checked ? (
                    <Button variant="primary" icon={Radar} isPending={busy} isDisabled={ro || !scanner || !ready} onPress={() => void start()} data-testid="webscan-start">
                      Scan starten
                    </Button>
                  ) : (
                    <Button variant="primary" isPending={busy || ed.saving} isDisabled={ro || !scanner || !d.contactId || !(d.targets.trim() || d.domains.trim())} onPress={() => void check()} data-testid="webscan-check">
                      Adressen prüfen
                    </Button>
                  )}
                </div>
              ) : null}
            </div>
          </SectionCard>
          {!ed.isNew ? <ScanLog log={now?.log} empty="Noch nichts passiert." testId="webscan-log" /> : null}
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={ed.record ? `WebScan ${ed.record.customer}` : 'WebScan'} contactId={d.contactId} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          {/* ein früherer Scan ohne Kunde lässt sich nachträglich zuordnen */}
          <ContactCard value={d.contactId} onChange={chooseContact} disabled={ro || busy || (!open && !!ed.record?.contactId)}>
            {ed.fieldErrors.contactId ? <p className="mt-1 text-sm text-[var(--danger)]">{ed.fieldErrors.contactId}</p> : null}
          </ContactCard>
          {billing ? (
            <AsideCard slot="contact">
              <SectionCard title="Verrechnung" icon={ReceiptIcon}>
                <div data-testid="webscan-billing">
                  <ScanArticle articleId={d.articleId} variantId={d.variantId} onChange={(articleId, variantId) => ed.update({ articleId, variantId })} error={ed.fieldErrors.articleId} disabled={ro} testId="webscan-article" />
                </div>
              </SectionCard>
            </AsideCard>
          ) : null}
          <SectionCard title="Dateien" icon={Folder}>
            <ScanFiles files={[now?.report, now?.data]} receipt={now?.receipt} empty="Bericht, Rohdaten und Rechnung erscheinen hier, sobald es sie gibt." testId="webscan-files" />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
type CallSend = (id: string, via: 'email' | 'sms', to: string) => Promise<WebscanStatus>;

/** Was gerade läuft, woran es lag oder was herauskam */
function Progress({ now }: { now: WebscanStatus | null }) {
  if (!now) return null;
  if (now.state === 'waiting') return <p className="text-sm" role="status" data-testid="webscan-waiting">Startet von selbst, sobald ein anderer Scan fertig ist. <span className="text-[var(--muted)]">Höchstens drei laufen gleichzeitig, dieselbe Adresse nie doppelt.</span></p>;
  if (now.state === 'running')
    return (
      <div className="text-sm" role="status" data-testid="webscan-running">
        <div>{now.step}</div>
        <div className="text-[var(--muted)]">Du kannst die Seite verlassen, der Scan läuft weiter.</div>
      </div>
    );
  if (now.state === 'failed')
    return (
      <p role="alert" className="text-sm text-[var(--danger)]" data-testid="webscan-error">
        {now.error || 'Der Scan ist fehlgeschlagen.'}
      </p>
    );
  if (now.state !== 'done') return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="webscan-result">
      <span>
        {now.ports === 1 ? '1 offener Port' : `${now.ports} offene Ports`}, {now.findings === 1 ? '1 Hinweis' : `${now.findings} Hinweise`}
      </span>
      {now.urgent ? <StatusChip tone="danger">{now.urgent} dringend</StatusChip> : null}
      {now.blocked ? <StatusChip tone="warning">Unvollständig, vermutlich gesperrt</StatusChip> : null}
    </div>
  );
}

/** Vorschlag (Regel 169): Der Kunde hat den Link von dieser Adresse aus geöffnet. Nie automatisch, und zustimmen muss er auch ihr. */
function SeenIp({ consent: c, disabled, onUse }: { consent: WebscanConsent; disabled: boolean; onUse: (ip: string) => void }) {
  if (!c.seenIp) return null;
  return (
    <div className="rounded-lg bg-[var(--default)] px-3 py-2 space-y-2 text-sm" data-testid="webscan-seen-ip">
      <p>
        Der Kunde hat den Link von <strong>{c.seenIp}</strong> aus geöffnet. <span className="text-[var(--muted)]">Das ist sein Anschluss, wenn er dabei im Büro war, nicht am Handy oder zu Hause. Er muss auch dieser Adresse zustimmen.</span>
      </p>
      <Button size="sm" isDisabled={disabled} onPress={() => onUse(c.seenIp!)} data-testid="webscan-seen-ip-use">
        Als öffentliche IP übernehmen
      </Button>
    </div>
  );
}
