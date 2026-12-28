import { ApiError, isIpv4, webscanEntries, type WebscanCandidate, type WebscanCheck, type WebscanConsent, type WebscanOverview, type WebscanRun } from '@cmx/contracts';
import { Button, ChevronDown, Copy, cx, Dialog, Download, EmptyState, ErrorState, FileText, IconButton, LoadingState, notify, PageHeader, NotebookPen, Radar, Receipt as ReceiptIcon, RotateCcw, SectionCard, SelectField, StatusChip, TextField, useFormat } from '@cmx/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { pageInstalled } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { HostKeyCheck } from './CmxAccess';
import { saveBlob } from '../files/FileContent';
import { ArticleVariantSelect } from '../shared/ArticleVariantSelect';
import { CopyField } from '../shared/CopyField';
import { ContactField, useArticles } from '../shared/fields';
import { ConsentLine, SendIcons, useScanTargets } from './ScanConsent';

const HERE = 'cmx';
const FREE = 'free';
type PendingScanner = WebscanOverview['pending'][number];
const DOMAIN = /^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}$/u;
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/**
 * WebScan (Reiny 24.12.2026, Regel 123): eingetragenen Server wählen (IP und Domain sind dann ausgefüllt) oder einen Namen
 * eingeben, prüfen wem die Adresse gehört, scannen. Für einen Kunden (28.12.2026) startet der Scan erst, wenn er über seinen
 * Link unterschrieben hat. Der Bericht steht danach beim Kunden in der Liste. Der Scan läuft auf dem Server weiter, auch wenn die Seite verlassen wird.
 */
export function WebscanPage() {
  const { api } = useApp();
  const can = useCan();
  const [data, setData] = useState<WebscanOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const preset = useRoute().params.get('server');
  /** gewünschter Scanner; `from` unten weicht aus, wenn er selbst geprüft wird */
  const [scanner, setScanner] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [entering, setEntering] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [contactId, setContactId] = useState<string | null>(null);
  const [targets, setTargets] = useState('');
  const [domains, setDomains] = useState('');
  const [found, setFound] = useState<WebscanCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  /** Dialog „Neuer Scanner“; mit Eintrag für einen Server, dem nur der Zugang fehlt */
  const [adding, setAdding] = useState<Partial<PendingScanner> | null>(null);
  const wasRunning = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const allowed = can('servers.write') && can('files.write');
  const running = data?.runs.find((r) => r.state === 'running');

  const load = useCallback(async () => {
    const d = await api.webscan.overview();
    setData(d);
    setLoadError(null);
    // zuletzt benutzter Scanner, sonst der einzige vorhandene
    const last = d.runs[0] ? (d.runs[0].serverId ?? HERE) : d.servers.length === 1 ? d.servers[0]!.id : HERE;
    setScanner((s) => s ?? (last === HERE || d.servers.some((x) => x.id === last) ? last : HERE));
    const active = d.runs.some((r) => r.state === 'running');
    if (wasRunning.current && !active) {
      const r = d.runs[0];
      if (r?.state === 'succeeded') notify.success('WebScan fertig', `Der Bericht zu ${r.name} steht in der Liste.`);
      else notify.error('WebScan fehlgeschlagen', r?.error ?? undefined);
    }
    wasRunning.current = active;
  }, [api]);

  useEffect(() => {
    load().catch((e) => setLoadError(errorMessage(e)));
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load().catch(() => undefined), 3000);
    return () => clearInterval(t);
  }, [running, load]);

  // offener Link: nachsehen, ob der Kunde inzwischen unterschrieben hat
  const waiting = found?.consent && !found.consent.signedAt ? found.consent.id : null;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api.webscan.overview().then(
        (d) => {
          setData(d);
          const c = d.consents.find((x) => x.id === waiting);
          if (c?.signedAt) setFound((f) => (f?.consent?.id === waiting ? { ...f, consent: c } : f));
        },
        () => undefined,
      );
    }, 10_000);
    return () => clearInterval(t);
  }, [api, waiting]);

  const chosen = data?.candidates.find((c) => c.id === target);
  const all = [...(data?.servers ?? []).map((s) => ({ value: s.id, label: s.name })), { value: HERE, label: 'CMX One (dieser Server)' }];
  // nie von dem Server aus, der geprüft wird: Er sähe sich selbst nicht von aussen
  const others = all.filter((o) => !chosen || (o.value !== chosen.id && !(o.value === HERE && chosen.self)));
  const scannerOptions = others.length ? others : all;
  const from = scannerOptions.some((o) => o.value === scanner) ? scanner : scannerOptions[0]!.value;
  // eingetragen, aber ohne geprüften Zugang: steht mit in der Liste, die Wahl führt direkt zum Verbinden
  const pending = allowed ? (data?.pending ?? []).filter((s) => s.id !== chosen?.id) : [];
  const input = { name: name.trim(), contactId, targetServerId: chosen?.id ?? null, serverId: from === HERE ? null : from, targets: webscanEntries(targets), domains: webscanEntries(domains) };
  const reset = () => (setFound(null), setErr(null));
  const edit = (set: (v: string) => void) => (v: string) => (set(v), reset());
  const choose = (c: WebscanCandidate | null) => {
    setTarget(c?.id ?? null);
    setName(c?.name ?? '');
    setTargets(c?.target ?? '');
    setDomains(c?.domains.join(', ') ?? '');
    if (c?.contactId) setContactId(c.contactId);
    reset();
  };
  /** nicht eingetragen: Der Text ist der Name, eine Adresse steht gleich auch im passenden Feld */
  const typed = (text: string) => {
    if (target) (setTargets(''), setDomains(''));
    setTarget(null);
    setName(text);
    if (isIpv4(text)) setTargets(text);
    else if (DOMAIN.test(text)) setDomains(text);
    reset();
  };
  const applied = useRef(false);
  useEffect(() => {
    const c = data?.candidates.find((x) => x.id === preset);
    if (!c || applied.current) return;
    applied.current = true;
    choose(c);
  });
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e);
      setFound(null);
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    act(async () => {
      await api.webscan.start({ ...input, confirmed: found!.targets.map((t) => t.ip) });
      setFound(null);
      await load();
    });
  const askConsent = () => act(async () => setFound({ ...found!, consent: await api.webscan.createConsent({ ...input, confirmed: found!.targets.map((t) => t.ip) }) }));
  /** Formular aus einem früheren Scan oder einem Einverständnis ausfüllen */
  const refill = (r: Pick<WebscanRun, 'contactId' | 'targetServerId' | 'name' | 'targets' | 'domains'>) => {
    setTarget(data?.candidates.some((c) => c.id === r.targetServerId) ? r.targetServerId : null);
    setName(r.name);
    setTargets(r.targets.join(', '));
    setDomains(r.domains.join(', '));
    setContactId(r.contactId);
    reset();
    top.current?.scrollIntoView({ behavior: 'smooth' });
  };
  const again = (r: WebscanRun) => {
    refill(r);
    const id = r.serverId ?? HERE;
    if (id === HERE || data?.servers.some((s) => s.id === id)) setScanner(id);
  };
  const customers = new Map<string, WebscanRun[]>();
  for (const r of data?.runs ?? []) {
    if (r.state === 'running') continue;
    const key = r.contactId ?? `name:${r.name.toLowerCase()}`;
    customers.set(key, [...(customers.get(key) ?? []), r]);
  }
  const lastArticle = data?.runs.find((r) => r.variantId);
  return (
    <div ref={top} className="space-y-4" data-testid="page-webscan">
      <PageHeader title="WebScan" icon={Radar} subtitle="Internetanschluss und Domain eines Kunden von aussen prüfen. Das Ergebnis ist ein Bericht als PDF." />
      {!data ? (
        loadError ? <ErrorState message={loadError} onRetry={() => void load().catch((e) => setLoadError(errorMessage(e)))} /> : <LoadingState />
      ) : (
        <>
          <SectionCard title={running ? 'Scan läuft' : 'Neuer Scan'} icon={Radar}>
            {running ? (
              <div className="text-sm" role="status" data-testid="webscan-running">
                <div className="font-medium">
                  {running.name}: {[...running.targets, ...running.domains].join(', ')}
                </div>
                <div className="text-[var(--muted)]">{running.step}</div>
                <div className="text-[var(--muted)]">Von {running.scanner}. Du kannst die Seite verlassen, der Scan läuft weiter.</div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <ContactField label="Kunde" value={contactId} onChange={(v) => (setContactId(v), reset())} disabled={busy} error={fieldError(err, 'contactId')} testId="webscan-contact" />
                  <p className="mt-1 text-xs text-[var(--muted)]">Für eigene Anschlüsse und Domains leer lassen. Ein Kunde muss vor dem Scan zustimmen.</p>
                </div>
                <SelectField
                  label="Was soll geprüft werden?"
                  value={target ?? (name ? FREE : null)}
                  onChange={(v) => v !== FREE && choose(data.candidates.find((c) => c.id === v) ?? null)}
                  options={[
                    ...data.candidates.map((c) => ({ value: c.id, label: c.id === target ? name : c.name, description: [c.target, ...c.domains.filter((d) => d !== c.target).slice(0, 2)].filter(Boolean).join(' · '), group: c.external ? 'Externe Server' : 'Meine Server', badge: c.external ? 'Extern' : undefined })),
                    ...(!target && name ? [{ value: FREE, label: name, group: 'Nicht eingetragen' }] : []),
                  ]}
                  onFreeText={typed}
                  action={allowed ? { label: 'Externen Server hinzufügen', onAction: setEntering } : undefined}
                  placeholder="Server suchen oder Namen eingeben"
                  isDisabled={busy}
                  error={fieldError(err, 'name')}
                  data-testid="webscan-target"
                />
                <div className="grid gap-3 md:grid-cols-2">
                  <TextField label="Öffentliche IP oder Hostname" value={targets} onChange={edit(setTargets)} disabled={busy} placeholder="203.0.113.10" error={fieldError(err, 'targets')} data-testid="webscan-targets" />
                  <TextField label="Domain" value={domains} onChange={edit(setDomains)} disabled={busy} placeholder="muster.ch" error={fieldError(err, 'domains')} data-testid="webscan-domains" />
                </div>
                <p className="text-xs text-[var(--muted)]">
                  {chosen ? 'Aus dem Eintrag übernommen, für diesen Scan änderbar. ' : ''}Die IP wird auf offene Ports geprüft, die Domain auf Webseite, Zertifikat, DNS, Mail-Schutz und Unteradressen. Webseiten werden zusätzlich auf bekannte Lücken geprüft. Mehrere mit Komma trennen.
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <SelectField
                      label="Gescannt wird von"
                      value={from}
                      onChange={(v) => {
                        const p = pending.find((s) => s.id === v);
                        if (p) return setAdding(p);
                        setScanner(v ?? HERE);
                        reset();
                      }}
                      options={[...scannerOptions, ...pending.map((s) => ({ value: s.id, label: `${s.name} (noch nicht verbunden)` }))]}
                      allowEmpty={false}
                      isDisabled={busy}
                      error={fieldError(err, 'serverId')}
                      labelAction={
                        allowed ? (
                          <button type="button" className="text-xs text-[var(--accent)] hover:underline" onClick={() => setAdding({})} data-testid="webscan-add-scanner">
                            Neuer Scanner
                          </button>
                        ) : undefined
                      }
                      data-testid="webscan-scanner"
                    />
                    <p className="mt-1 text-xs text-[var(--muted)]">Der Server, der die Prüfung ausführt.</p>
                  </div>
                </div>
                {from === HERE ? (
                  <p className="text-xs text-[var(--muted)]" data-testid="webscan-own-hint">
                    Für Kunden besser einen eigenen Scanner-Server nehmen: Wird der Scanner irgendwo gesperrt, trifft es sonst CMX One.
                  </p>
                ) : null}
                {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
                  <p role="alert" className="text-sm text-[var(--danger)]" data-testid="webscan-error">
                    {errorMessage(err)}
                  </p>
                ) : null}
                {found ? (
                  <div className="text-sm rounded-lg border border-[var(--border)] px-3 py-2 space-y-1" data-testid="webscan-confirm">
                    {found.targets.length ? (
                      <>
                        <div className="font-medium">Gehört diese Adresse zu {input.name || 'deinem Kunden'}?</div>
                        <ul>
                          {found.targets.map((t) => (
                            <li key={t.ip}>
                              {t.ip} <span className="text-[var(--muted)]">{[t.hostname, t.owner, t.country].filter(Boolean).join(' · ') || 'keine Angaben im Register'}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="text-[var(--muted)]">
                          In der Firewall {found.scannerIp ? <strong>{found.scannerIp}</strong> : 'die Adresse des Scanners'} für die Dauer des Scans von der automatischen Sperre ausnehmen, aber keine Ports öffnen.
                        </p>
                      </>
                    ) : (
                      <div className="font-medium">Nur Domain-Prüfung: {input.domains.join(', ')}</div>
                    )}
                    <p className="text-[var(--muted)]">Der Scan stellt auch Testanfragen für bekannte Lücken. Sie verändern nichts. Für die Unteradressen wird der Domainname bei öffentlichen Verzeichnissen abgefragt.</p>
                    {!contactId ? <p className="text-[var(--muted)]">Ohne Kunde nur für eigene Anschlüsse und Domains.</p> : null}
                    {found.consentNeeded ? (
                      found.consent?.signedAt ? (
                        <>
                          <ConsentLine consent={found.consent} />
                          {found.consent.notify ? <p className="text-[var(--muted)]">Beim Start geht eine kurze Info an {found.consent.notify}.</p> : found.consent.notify === '' ? <p className="text-[var(--muted)]">Beim Kontakt steht keine E-Mail-Adresse. Bitte informiere den Kunden selbst.</p> : null}
                        </>
                      ) : found.consent ? (
                        <>
                          <p>Schick dem Kunden diesen Link. Sobald er unterschrieben hat, lässt sich der Scan starten.</p>
                          <ConsentLink consent={found.consent} />
                        </>
                      ) : (
                        <p>Der Kunde hat diesen Adressen und Domains noch nicht zugestimmt. Er unterschreibt über einen Link mit dem Finger.</p>
                      )
                    ) : null}
                  </div>
                ) : null}
                <div className="flex justify-end">
                  {found?.consentNeeded && !found.consent ? (
                    <Button variant="primary" icon={NotebookPen} isPending={busy} onPress={() => void askConsent()} data-testid="webscan-consent">
                      Link für die Unterschrift
                    </Button>
                  ) : found ? (
                    <Button variant="primary" icon={Radar} isPending={busy} isDisabled={found.consentNeeded && !found.consent?.signedAt} onPress={() => void start()} data-testid="webscan-start">
                      Scan starten
                    </Button>
                  ) : (
                    <Button variant="primary" isPending={busy} isDisabled={!allowed || (!input.targets.length && !input.domains.length)} onPress={() => void act(async () => setFound(await api.webscan.check(input)))} data-testid="webscan-check">
                      Weiter
                    </Button>
                  )}
                </div>
              </div>
            )}
          </SectionCard>
          {adding ? (
            <ScannerDialog
              server={adding}
              publicKey={data.publicKey}
              onClose={() => setAdding(null)}
              onReady={(id) => {
                setAdding(null);
                notify.success('Scanner eingebunden', 'Er ist unter „Gescannt wird von“ gewählt.');
                void load().then(() => (setScanner(id), reset()), (e) => notify.error('Nicht geladen', errorMessage(e)));
              }}
            />
          ) : null}
          {entering !== null ? (
            <ExternalServerDialog
              text={entering}
              candidates={data.candidates}
              onClose={() => setEntering(null)}
              onSaved={(id) => {
                setEntering(null);
                api.webscan.overview().then(
                  (d) => (setData(d), choose(d.candidates.find((c) => c.id === id) ?? null)),
                  (e) => notify.error('Nicht geladen', errorMessage(e)),
                );
              }}
            />
          ) : null}
          {data.consents.length ? (
            <SectionCard title="Einverständnisse" icon={NotebookPen}>
              <ul className="divide-y divide-[var(--separator)] text-sm">
                {data.consents.map((c) => (
                  <li key={c.id} className="py-2 space-y-1" data-testid="webscan-consent-row">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium break-words">{c.customer || c.name}</div>
                        <div className="text-xs text-[var(--muted)] break-words">{[...c.targets, ...c.domains].join(', ')}</div>
                      </div>
                      <StatusChip tone={c.signedAt ? 'success' : 'warning'}>{c.signedAt ? 'Unterschrieben' : 'Wartet auf Unterschrift'}</StatusChip>
                      <IconButton icon={RotateCcw} label="In das Formular übernehmen" size="sm" isDisabled={!!running || !allowed} onPress={() => refill(c)} data-testid="webscan-consent-use" />
                    </div>
                    {c.signedAt ? <ConsentLine consent={c} readOnly={!allowed} onRevoked={() => (reset(), void load().catch(() => undefined))} /> : <ConsentLink consent={c} />}
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}
          <SectionCard title="Berichte" icon={FileText}>
            {customers.size ? (
              <ul className="divide-y divide-[var(--separator)] text-sm">
                {[...customers].map(([key, runs]) => (
                  <CustomerRow
                    key={key}
                    runs={runs}
                    lastArticle={lastArticle}
                    allowed={allowed}
                    onChanged={() => void load().catch(() => undefined)}
                    again={(r) => <IconButton icon={RotateCcw} label="Erneut scannen" size="sm" isDisabled={!!running || !allowed} onPress={() => again(r)} data-testid="webscan-again" />}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState title="Noch keine Berichte" />
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}

/** Link für die Unterschrift: kopieren oder an eine Adresse des Kontakts schicken, wie beim Netzscan */
function ConsentLink({ consent: c }: { consent: WebscanConsent }) {
  const { api } = useApp();
  const targets = useScanTargets(c.contactId);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.url!);
      notify.success('Link kopiert');
    } catch {
      notify.error('Nicht kopiert', 'Der Browser erlaubt das Kopieren nicht.');
    }
  };
  const send = async (via: 'email' | 'sms', to: string) => {
    setBusy(true);
    try {
      await api.webscan.sendConsent(c.id, via, to);
      notify.success(via === 'email' ? 'E-Mail verschickt' : 'SMS verschickt');
    } catch (e) {
      notify.error('Nicht verschickt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-end gap-1">
      <div className="min-w-0 flex-1">
        <TextField label="Link für den Kunden" value={c.url ?? ''} onChange={() => undefined} readOnly data-testid="webscan-consent-link" endContent={<IconButton icon={Copy} label="Link kopieren" size="sm" onPress={() => void copy()} tooltip={false} data-testid="webscan-consent-copy" />} />
      </div>
      <SendIcons what="Link" targets={targets} hasContact={!!c.contactId} disabled={busy} onSend={(via, to) => void send(via, to)} testId="webscan-consent" />
    </div>
  );
}

/** Ein Kunde mit dem letzten Scan; Klick zeigt alle. Gleich aufgebaut wie „Netze“ bei NetScan. */
function CustomerRow({ runs, lastArticle, allowed, onChanged, again }: { runs: WebscanRun[]; lastArticle: WebscanRun | undefined; allowed: boolean; onChanged: () => void; again: (r: WebscanRun) => ReactNode }) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const last = runs[0]!;
  const targets = useScanTargets(open ? last.contactId : null);
  return (
    <li className="py-2" data-testid="webscan-customer">
      <button type="button" className="w-full flex items-center gap-2 text-left rounded-lg" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="webscan-customer-toggle">
        <span className="flex-1 min-w-0">
          <span className="block font-medium break-words">{last.customer || last.name}</span>
          <span className="block text-xs text-[var(--muted)]">
            zuletzt {fmt.dateTime(last.startedAt)} · {runs.length === 1 ? '1 Scan' : `${runs.length} Scans`}
          </span>
        </span>
        {last.urgent ? <StatusChip tone="danger">{last.urgent} dringend</StatusChip> : null}
        <ChevronDown size={16} className={cx('shrink-0 text-[var(--muted)]', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div className="mt-2 ps-3 border-s-2 border-[var(--separator)]">
          {last.contactId ? (
            <a className="text-xs text-[var(--accent)] hover:underline" href={href(`contacts/${last.contactId}`, 'start')}>
              Kontakt öffnen
            </a>
          ) : null}
          <ul className="divide-y divide-[var(--separator)]">
            {runs.map((r) => (
              <RunRow
                key={r.id}
                run={r}
                again={
                  <>
                    {r.contactId && r.reportFile ? <ReportActions run={r} targets={targets} lastArticle={lastArticle} allowed={allowed} onChanged={onChanged} /> : null}
                    {again(r)}
                  </>
                }
              />
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

/** Bericht als Link senden und verrechnen (28.12.2026, wie beim Netzscan) */
function ReportActions({ run: r, targets, lastArticle, allowed, onChanged }: { run: WebscanRun; targets: ReturnType<typeof useScanTargets>; lastArticle: WebscanRun | undefined; allowed: boolean; onChanged: () => void }) {
  const { api, settings } = useApp();
  const can = useCan();
  const [busy, setBusy] = useState(false);
  const [billing, setBilling] = useState(false);
  const send = async (via: 'email' | 'sms', to: string) => {
    setBusy(true);
    try {
      await api.webscan.send(r.id, via, to);
      notify.success(via === 'email' ? 'E-Mail verschickt' : 'SMS verschickt');
    } catch (e) {
      notify.error('Nicht verschickt', errorMessage(e));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <>
      <SendIcons what="Bericht" targets={targets} hasContact disabled={!allowed || busy} onSend={(via, to) => void send(via, to)} testId="webscan-send" />
      {can('receipts.write') && pageInstalled('receipts', settings.packages) ? (
        <IconButton icon={ReceiptIcon} label={r.receipt ? `Rechnung ${r.receipt.number} öffnen` : 'Rechnung erstellen'} size="sm" isDisabled={!allowed && !r.receipt} onPress={() => (r.receipt ? navigate(href(`receipts/${r.receipt.id}`, 'business')) : setBilling(true))} data-testid="webscan-receipt" />
      ) : null}
      {billing ? <ReceiptDialog run={r} preset={r.variantId ? r : lastArticle} onClose={() => setBilling(false)} /> : null}
    </>
  );
}

function ReceiptDialog({ run, preset, onClose }: { run: WebscanRun; preset: WebscanRun | undefined; onClose: () => void }) {
  const { api } = useApp();
  const articles = useArticles();
  const [pick, setPick] = useState({ articleId: preset?.articleId ?? null, variantId: preset?.variantId ?? null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const create = async () => {
    setBusy(true);
    try {
      const r = await api.webscan.createReceipt(run.id, { articleId: pick.articleId!, variantId: pick.variantId! });
      notify.success(`Rechnung ${r.number} erstellt`);
      navigate(href(`receipts/${r.id}`, 'business'));
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Rechnung erstellen"
      testId="webscan-receipt-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} isDisabled={!pick.articleId || !pick.variantId} onPress={() => void create()} data-testid="webscan-receipt-create">
            Rechnung erstellen
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ArticleVariantSelect label="Wird verrechnet mit" articles={articles.filter((a) => a.active || a.id === pick.articleId)} value={pick.variantId} onChange={(articleId, variantId) => (setPick({ articleId, variantId }), setErr(null))} error={err ? errorMessage(err) : undefined} hideDiscontinued testId="webscan-article" />
        <p className="text-sm text-[var(--muted)]">Die Rechnung entsteht als Entwurf und enthält den Link zum Bericht.</p>
      </div>
    </Dialog>
  );
}

function RunRow({ run: r, again }: { run: WebscanRun; again?: ReactNode }) {
  const { api } = useApp();
  const fmt = useFormat();
  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  return (
    <li className="py-2 flex flex-wrap items-center gap-2" data-testid="webscan-run">
      <div className="flex-1 min-w-[200px]">
        <div className="font-medium break-words">{r.name}</div>
        <div className="text-xs text-[var(--muted)] break-words">
          {fmt.dateTime(r.startedAt)} · {[...r.targets, ...r.domains].join(', ')} · {r.state === 'succeeded' ? `${r.ports} offene Ports, ${r.findings} Hinweise` : r.state === 'running' ? 'Scan läuft' : r.error}
        </div>
        {r.consent ? <ConsentLine consent={r.consent} /> : null}
        {r.log.length ? (
          <details className="text-xs text-[var(--muted)]" data-testid="webscan-log">
            <summary className="cursor-pointer">Verlauf</summary>
            <ul>
              {r.log.map((l) => (
                <li key={l.id}>
                  {fmt.dateTime(l.at)} · {l.text}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      {r.state === 'failed' ? <StatusChip tone="danger">Fehlgeschlagen</StatusChip> : null}
      {r.blocked ? <StatusChip tone="warning">Unvollständig, vermutlich gesperrt</StatusChip> : null}
      {r.urgent ? <StatusChip tone="danger">{r.urgent} dringend</StatusChip> : null}
      {r.reportFile ? <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => void download(r.reportFile!)} data-testid="webscan-pdf" /> : null}
      {r.dataFile ? <IconButton icon={Download} label="Rohdaten (JSON und CSV) herunterladen" size="sm" onPress={() => void download(r.dataFile!)} data-testid="webscan-zip" /> : null}
      {again}
    </li>
  );
}

/** Am externen Server: seine Berichte und „Jetzt scannen“ (Regel 123); nur Administration */
export function WebscanReportsCard({ serverId, dirty }: { serverId: string; dirty: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const { value, status, error, reload } = useLoad(() => api.webscan.overview(serverId), [api, serverId]);
  return (
    <SectionCard
      title="WebScan-Berichte"
      icon={Radar}
      actions={
        <Button variant="primary" size="sm" icon={Radar} isDisabled={dirty || !can('servers.write') || !can('files.write')} onPress={() => navigate(href('webscan', 'system', { server: serverId }))} data-testid="server-webscan">
          Jetzt scannen
        </Button>
      }
    >
      {status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !value ? (
        <LoadingState />
      ) : value.runs.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {value.runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </ul>
      ) : (
        <EmptyState title="Noch keine Berichte" />
      )}
    </SectionCard>
  );
}

/** Server eintragen, den CMX One nicht verwaltet: Name, IP und Domain genügen */
function ExternalServerDialog({ text, candidates, onClose, onSaved }: { text: string; candidates: WebscanCandidate[]; onClose: () => void; onSaved: (serverId: string) => void }) {
  const { api } = useApp();
  const isDomain = DOMAIN.test(text);
  const [form, setForm] = useState({ name: isIpv4(text) ? '' : text, ipAddress: isIpv4(text) ? text : '', domain: isDomain ? text : '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => (setForm((f) => ({ ...f, [k]: v })), setErr(null));
  const ip = form.ipAddress.trim();
  const same = ip ? candidates.find((c) => c.target === ip) : undefined;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const domain = form.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const s = await api.servers.save({
        data: { name: form.name.trim() || domain || ip, external: true, status: 'unknown', hostname: domain, ipAddress: ip, os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '' },
      });
      notify.success('Externer Server eingetragen');
      onSaved(s.id);
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Externen Server hinzufügen"
      testId="webscan-external-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} isDisabled={!!same || (!ip && !form.domain.trim())} onPress={() => void save()} data-testid="webscan-external-save">
            Hinzufügen
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--muted)]">Er steht danach mit der Marke „Extern“ in der Serverliste. CMX One bekommt keinen Zugang und überwacht ihn nicht.</p>
        <TextField label="Name" value={form.name} onChange={set('name')} placeholder="Muster AG, Firewall" error={fieldError(err, 'name')} data-testid="webscan-external-name" />
        <TextField label="Öffentliche IP" value={form.ipAddress} onChange={set('ipAddress')} placeholder="203.0.113.10" error={same ? `Diese IP ist schon als „${same.name}“ eingetragen.` : fieldError(err, 'ipAddress')} data-testid="webscan-external-ip" />
        <TextField label="Domain" value={form.domain} onChange={set('domain')} placeholder="muster.ch" error={fieldError(err, 'hostname')} data-testid="webscan-external-domain" />
        {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {errorMessage(err)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Server als Scanner einbinden: IP und einmalige Anmeldung, auf dem Server selbst ist nichts zu tun */
function ScannerDialog({ server, publicKey, onClose, onReady }: { server: Partial<PendingScanner>; publicKey: string; onClose: () => void; onReady: (serverId: string) => void }) {
  const { api } = useApp();
  const [form, setForm] = useState({ name: server.name ?? 'Scanner', ipAddress: server.ipAddress ?? '', username: 'root', password: '' });
  const [login, setLogin] = useState<'password' | 'key'>('password');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => (setForm((f) => ({ ...f, [k]: v })), setErr(null));
  const run = async (fingerprint?: string) => {
    if (login === 'password' && !form.password) return setErr(new ApiError('validation', 'Bitte das Kennwort eingeben.', [{ field: 'password', message: 'Bitte das Kennwort eingeben.' }]));
    setBusy(true);
    setErr(null);
    try {
      const r = await api.webscan.addScanner({ ...form, password: login === 'password' ? form.password : '', fingerprint });
      if (r.state === 'confirm') setConfirm(r.fingerprint);
      else onReady(r.serverId);
    } catch (e) {
      setErr(e);
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={confirm ? 'Ist das dein Server?' : server.id ? 'Scanner verbinden' : 'Neuer Scanner'}
      testId="webscan-scanner-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void run(confirm ?? undefined)} data-testid="webscan-scanner-run">
            {confirm ? 'Ja, das ist mein Server' : 'Verbinden'}
          </Button>
        </>
      }
    >
      {confirm ? (
        <div className="space-y-2 text-sm">
          <p>
            Unter <strong>{form.ipAddress}</strong> antwortet ein Server. Vergleiche die IP-Adresse mit der Anzeige bei deinem Anbieter und bestätige nur, wenn sie gleich ist. CMX One merkt sich danach diesen Server und verbindet sich mit keinem anderen, der sich für ihn ausgibt.
          </p>
          <details>
            <summary className="cursor-pointer text-[var(--muted)]">Fingerabdruck genau vergleichen</summary>
            <div className="mt-2 space-y-2">
              <code className="block break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="webscan-fingerprint">
                {confirm}
              </code>
              <HostKeyCheck hostname="" ipAddress={form.ipAddress} sshPort={22} testId="webscan-hostkey" />
            </div>
          </details>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-[var(--muted)]">
            {server.id ? 'Der Server ist eingetragen, CMX One hat aber noch keinen Zugang. Einmal anmelden genügt, den Rest richtet CMX One selbst ein.' : 'Ein leerer Server mit Debian oder Ubuntu genügt. CMX One richtet ihn aus der Ferne ein, er bekommt keine eigene Oberfläche.'}
          </p>
          <TextField label="Name" value={form.name} onChange={set('name')} disabled={!!server.id} error={fieldError(err, 'name')} data-testid="webscan-scanner-name" />
          <TextField label="IP-Adresse" value={form.ipAddress} onChange={set('ipAddress')} disabled={!!server.id} placeholder="203.0.113.20" error={fieldError(err, 'ipAddress')} data-testid="webscan-scanner-ip" />
          <SelectField
            label="Anmeldung"
            value={login}
            onChange={(v) => (setLogin(v ?? 'password'), setErr(null))}
            options={[
              { value: 'password', label: 'Mit Kennwort' },
              { value: 'key', label: 'Mit SSH-Schlüssel' },
            ]}
            allowEmpty={false}
            data-testid="webscan-scanner-login"
          />
          <TextField label="Benutzer" value={form.username} onChange={set('username')} hint="Meist root." error={fieldError(err, 'username')} data-testid="webscan-scanner-user" />
          {login === 'password' ? (
            <TextField label="Kennwort" type="password" value={form.password} onChange={set('password')} hint="Nur für die Erstanmeldung, wird nie gespeichert." autoComplete="new-password" error={fieldError(err, 'password')} data-testid="webscan-scanner-password" />
          ) : publicKey ? (
            <div className="space-y-1">
              <p className="text-sm text-[var(--muted)]">Diesen Schlüssel von CMX One bei deinem Anbieter als SSH-Schlüssel des Servers hinterlegen, am besten schon beim Bestellen. Ein Kennwort braucht es dann nicht.</p>
              <CopyField value={publicKey} label="Schlüssel kopieren" testId="webscan-scanner-key" />
            </div>
          ) : (
            <p className="text-sm text-[var(--danger)]">Das Terminal von CMX One ist noch nicht eingerichtet, darum gibt es noch keinen Schlüssel.</p>
          )}
          {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {errorMessage(err)}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
