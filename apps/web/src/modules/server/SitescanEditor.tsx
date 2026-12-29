import {
  sitescanGrade, sitescanImprovements, sitescanMetricGrade, sitescanMetricText, sitescanPagespeedUrl, sitescanScore, SITESCAN_CATEGORIES, SITESCAN_DEVICES, SITESCAN_GRADE_TEXT, SITESCAN_IMPROVEMENT_MAX, SITESCAN_IMPROVEMENTS, SITESCAN_MAX_SCORE, SITESCAN_METHOD, SITESCAN_METRICS, SITESCAN_POINTS, SITESCAN_QUESTIONS,
  type Sitescan, type SitescanAnswers, type SitescanCategory, type SitescanGrade, type SitescanInput, type SitescanPoint, type SitescanPointKey, type SitescanResult, type SitescanStatus,
} from '@cmx/contracts';
import {
  Button, Check, cx, EditorHeader, ErrorState, Folder, ForbiddenState, Gauge, Globe, History, IconButton, ListChecks, LoadingState, notify, Receipt as ReceiptIcon, SectionCard, StatusChip, TextField, useFormat, Users, type Tone,
} from '@cmx/core';
import { useCallback, useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { pageInstalled } from '../../app/nav';
import { href, navigate } from '../../app/router';
import { saveBlob } from '../files/FileContent';
import { ArticleVariantSelect } from '../shared/ArticleVariantSelect';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, useArticles, UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { FileLink } from './NetscanEditor';
import { SendIcons, useScanTargets } from './ScanConsent';
import { SitescanStateChip } from './Sitescan';

const back = () => navigate(href('sitescan', 'system'));
type Answers = Partial<Record<SitescanPointKey, boolean | null>>;

/**
 * SiteScan (28.12.2026, Reiny, Regel 160): Kontakt und Webadresse wählen, scannen, die acht Punkte bestätigen, Bericht senden
 * und verrechnen. Der laufende Stand kommt getrennt vom Datensatz, damit das Nachladen nie eine Eingabe überschreibt.
 */
export function SitescanEditor({ id }: { id: string }) {
  const { api, session, settings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const articles = useArticles();
  const ed = useEditor<Sitescan, SitescanInput>(api.sitescans, id, () => ({ contactId: null, address: '', articleId: null, variantId: null, responsibleUserId: session.user.id, notes: [] }));
  const [now, setNow] = useState<SitescanStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const recordId = ed.record?.id;
  const targets = useScanTargets(ed.draft.contactId);

  const refresh = useCallback(() => {
    if (recordId) api.sitescans.status(recordId).then(setNow, () => undefined);
  }, [api, recordId]);
  useEffect(refresh, [refresh]);
  const running = now?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), 3000);
    return () => clearInterval(t);
  }, [running, refresh]);
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen SiteScan" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const ro = !can('files.write');
  const state = now?.state ?? ed.record?.state ?? 'new';
  const open = state === 'new' || state === 'failed';
  // Artikel und Belege gehören zum Paket Business (Regel 136)
  const billing = can('receipts.write') && pageInstalled('receipts', settings.packages);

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
  const start = async () => {
    // Gescannt wird immer der gespeicherte Stand
    const rec = ed.isNew || ed.dirty ? await ed.save() : ed.record;
    if (!rec) return;
    await run('Scan nicht gestartet', async () => setNow(await api.sitescans.start(rec.id)));
    if (ed.isNew) navigate(href(`sitescan/${rec.id}`, 'system'), { replace: true });
  };
  const send = (via: 'email' | 'sms', to: string) =>
    run('Nicht verschickt', async () => {
      setNow(await api.sitescans.send(recordId!, via, to));
      notify.success(via === 'email' ? 'E-Mail verschickt' : 'SMS verschickt');
    });
  const createReceipt = () =>
    run('Rechnung nicht erstellt', async () => {
      const r = await api.sitescans.createReceipt(recordId!);
      notify.success(`Rechnung ${r.number} erstellt`);
      navigate(href(`receipts/${r.id}`, 'business'));
    });

  return (
    <div className="pb-6" data-testid="sitescan-editor">
      <EditorHeader
        title={ed.record ? `SiteScan ${ed.record.address}` : 'Neuer SiteScan'}
        subtitle="SiteScan"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('sitescan/new', 'system'), { force: true })}
        addLabel="SiteScan: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="SiteScan"
            readOnly={ro}
            canDelete={can('files.delete')}
            dirty={ed.dirty}
            actions={
              <>
                <SendIcons what="Bericht" targets={targets} hasContact={!!d.contactId} disabled={ro || busy || !now?.report || ed.dirty} onSend={(via, to) => void send(via, to)} testId="sitescan" />
                {billing ? <IconButton icon={ReceiptIcon} label="Rechnung erstellen" isDisabled={!now?.report || !!now.receipt || !ed.record?.articleId || ed.dirty || busy} onPress={() => void createReceipt()} data-testid="sitescan-receipt" /> : null}
              </>
            }
            onDuplicate={(x) => api.sitescans.duplicate(x)}
            onArchive={(x, a) => api.sitescans.setArchived(x, a)}
            onRemove={(x, v) => api.sitescans.remove(x, v)}
            onDuplicated={(x) => navigate(href(`sitescan/${x}`, 'system'))}
            onDone={back}
            testIdPrefix="sitescan"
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
                if (s && ed.isNew) navigate(href(`sitescan/${s.id}`, 'system'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Website" icon={Globe} actions={<span data-testid="sitescan-state"><SitescanStateChip state={state} /></span>}>
            <div className="space-y-4">
              <TextField label="Webadresse" value={d.address} onChange={(address) => ed.update({ address })} placeholder="muster.ch" required error={ed.fieldErrors.address} readOnly={ro || !open} data-testid="sitescan-address" />
              {billing ? (
                <ArticleVariantSelect
                  label="Wird verrechnet mit"
                  articles={articles.filter((a) => a.active || a.id === d.articleId)}
                  value={d.variantId}
                  onChange={(articleId, variantId) => ed.update({ articleId, variantId })}
                  error={ed.fieldErrors.articleId}
                  disabled={ro}
                  hideDiscontinued
                  testId="sitescan-article"
                />
              ) : null}
              {state === 'failed' && now?.error ? (
                <p className="text-sm text-[var(--danger)]" role="alert" data-testid="sitescan-error">
                  {now.error}
                </p>
              ) : null}
              {running ? (
                <p className="text-sm text-[var(--muted)]" role="status" data-testid="sitescan-step">
                  {now?.step || 'Scan läuft …'} Das dauert ein paar Minuten.
                </p>
              ) : state !== 'done' && !ro ? (
                <Button variant={open ? 'primary' : 'outline'} icon={Gauge} onPress={() => void start()} isPending={busy} data-testid="sitescan-start">
                  {state === 'review' ? 'Nochmals scannen' : 'Scan starten'}
                </Button>
              ) : null}
            </div>
          </SectionCard>
          {now?.result ? (
            <Points
              key={`${recordId}-${now.state}`}
              result={now.result}
              done={now.state === 'done'}
              readOnly={ro}
              busy={busy}
              onConfirm={(answers, improvements) =>
                void run('Bericht nicht erstellt', async () => {
                  setNow(await api.sitescans.confirm(recordId!, { answers, improvements }));
                  notify.success('Bericht erstellt');
                })
              }
            />
          ) : null}
          {now?.result ? <Values result={now.result} previous={now.previous} /> : null}
          {!ed.isNew ? (
            <SectionCard title="Verlauf" icon={History}>
              {now?.log.length ? (
                <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="sitescan-log">
                  {now.log.map((e) => (
                    <li key={e.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
                      <span className="shrink-0 tabular-nums text-[var(--muted)] sm:w-36">{fmt.dateTime(e.at)}</span>
                      <span className="min-w-0 break-words">{e.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">Noch nicht gescannt.</p>
              )}
            </SectionCard>
          ) : null}
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={ed.record ? `SiteScan ${ed.record.address}` : 'SiteScan'} contactId={d.contactId} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId} onChange={(v) => ed.update({ contactId: v })} disabled={ro || !open}>
            {ed.fieldErrors.contactId ? <p className="mt-1 text-sm text-[var(--danger)]">{ed.fieldErrors.contactId}</p> : null}
          </ContactCard>
          <SectionCard title="Dateien" icon={Folder}>
            {now?.report || now?.receipt ? (
              <ul className="space-y-2 text-sm" data-testid="sitescan-files">
                {now.report ? <FileLink onOpen={() => void run('Download fehlgeschlagen', async () => saveBlob(await api.files.content(now.report!.id), now.report!.name))} text={now.report.name} /> : null}
                {now.receipt ? <FileLink onOpen={() => navigate(href(`receipts/${now.receipt!.id}`, 'business'))} text={`Rechnung ${now.receipt.number}`} /> : null}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Bericht und Rechnung erscheinen hier, sobald es sie gibt.</p>
            )}
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}

const answersOf = (points: SitescanPoint[]): Answers => Object.fromEntries(points.map((p) => [p.key, p.answer ?? p.suggested]));

/** Die vier Fragen mit Vorschlag; erst das Bestätigen macht daraus den Bericht */
function Points({ result, done, readOnly, busy, onConfirm }: { result: SitescanResult; done: boolean; readOnly: boolean; busy: boolean; onConfirm: (a: SitescanAnswers, improvements: string[]) => void }) {
  const [answers, setAnswers] = useState<Answers>(() => answersOf(result.points));
  // eigene Texte; solange niemand etwas ändert, folgen die Vorschläge den Antworten
  const [own, setOwn] = useState<string[] | null>(() => (done ? result.improvements : null));
  const texts = own ?? sitescanImprovements(result, answers);
  const missing = SITESCAN_POINTS.filter((p) => typeof answers[p.key] !== 'boolean').length;
  const changed = !done || JSON.stringify([answersOf(result.points), result.improvements]) !== JSON.stringify([answers, texts.map((t) => t.trim()).filter(Boolean)]);
  return (
    <SectionCard title="Vier Fragen" icon={ListChecks} actions={<span className="text-sm font-semibold tabular-nums" data-testid="sitescan-score">{sitescanScore(answers)} von {SITESCAN_MAX_SCORE}</span>}>
      <div className="space-y-5">
        {!done ? (
          <p className="text-sm text-[var(--muted)]">
            {result.ai ? 'Das sind Vorschläge.' : 'Vorgeschlagen ist nur, was sich sicher erkennen lässt.'} Bitte kurz auf der{' '}
            <a className="text-[var(--accent)] hover:underline" href={result.url} target="_blank" rel="noopener noreferrer">
              Website
            </a>{' '}
            nachschauen und bestätigen.
          </p>
        ) : null}
        {SITESCAN_QUESTIONS.map((q, i) => (
          <div key={q.key}>
            <h3 className="font-semibold">
              {i + 1}. {q.title} <span className="font-normal text-[var(--muted)]">{q.text}</span>
            </h3>
            <ul className="divide-y divide-[var(--separator)]">
              {SITESCAN_POINTS.filter((p) => p.question === q.key).map((p) => {
                const s = result.points.find((x) => x.key === p.key);
                return (
                  <li key={p.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0 text-sm">
                      <div className="font-medium">{p.label}</div>
                      <div className="text-[var(--muted)]">{p.hint}</div>
                      {s?.quote ? <div className="mt-1 break-words" data-testid={`sitescan-quote-${p.key}`}>{p.key === 'order' ? s.quote : `«${s.quote}»`}</div> : null}
                    </div>
                    <YesNo label={p.label} value={answers[p.key] ?? null} onChange={(v) => setAnswers({ ...answers, [p.key]: v })} disabled={readOnly || busy} testId={`sitescan-${p.key}`} />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <div className="space-y-3">
          <h3 className="font-semibold">Wichtigste Verbesserungen</h3>
          {Array.from({ length: SITESCAN_IMPROVEMENTS }, (_, i) => (
            <TextField
              key={i}
              label={`Verbesserung ${i + 1}`}
              value={texts[i] ?? ''}
              onChange={(v) => setOwn(Array.from({ length: SITESCAN_IMPROVEMENTS }, (_x, j) => (j === i ? v.slice(0, SITESCAN_IMPROVEMENT_MAX) : (texts[j] ?? ''))))}
              readOnly={readOnly}
              data-testid={`sitescan-improvement-${i + 1}`}
            />
          ))}
        </div>
        {!readOnly ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" icon={Check} isDisabled={missing > 0 || !changed} isPending={busy} onPress={() => onConfirm(answers as SitescanAnswers, texts.map((t) => t.trim()).filter(Boolean))} data-testid="sitescan-confirm">
              {done ? 'Bericht neu erstellen' : 'Bestätigen und Bericht erstellen'}
            </Button>
            {missing ? <span className="text-sm text-[var(--muted)]" data-testid="sitescan-missing">{missing === 1 ? 'Ein Punkt ist noch offen.' : `${missing} Punkte sind noch offen.`}</span> : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}

function YesNo({ label, value, onChange, disabled, testId }: { label: string; value: boolean | null; onChange: (v: boolean) => void; disabled: boolean; testId: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 self-start overflow-hidden rounded-lg border border-[var(--border)]" data-testid={testId}>
      {([[true, 'Ja'], [false, 'Nein']] as const).map(([v, text]) => (
        <label key={text} className={cx('inline-flex min-h-9 min-w-14 items-center justify-center px-3 text-sm pointer-coarse:min-h-11 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]', disabled ? 'opacity-60' : 'cursor-pointer', value === v ? 'bg-[var(--accent)] font-semibold text-[var(--accent-foreground)]' : 'bg-[var(--surface)] hover:bg-[var(--default)]')}>
          <input type="radio" className="sr-only" name={testId} checked={value === v} disabled={disabled} onChange={() => onChange(v)} />
          {text}
        </label>
      ))}
    </div>
  );
}

const GRADE_TONE: Record<SitescanGrade, Tone> = { good: 'success', medium: 'warning', poor: 'danger', none: 'neutral' };

function Grade({ grade }: { grade: SitescanGrade }) {
  return <StatusChip tone={GRADE_TONE[grade]}>{SITESCAN_GRADE_TEXT[grade]}</StatusChip>;
}

/** Werte wie bei Google PageSpeed Insights, SEO-Grundlagen und Besucherzählung: gemessen, nichts zu bestätigen */
function Values({ result: r, previous }: { result: SitescanResult; previous: SitescanStatus['previous'] }) {
  const fmt = useFormat();
  const before = { performance: previous?.performance, seo: previous?.seo } as Partial<Record<SitescanCategory, number | null>>;
  return (
    <SectionCard title="Werte wie bei Google" icon={Gauge}>
      <div className="space-y-4 text-sm" data-testid="sitescan-values">
        {SITESCAN_DEVICES.map((d) => (
          <div key={d.key} className="space-y-2" data-testid={`sitescan-values-${d.key}`}>
            <h3 className="font-semibold">{d.label}</h3>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {SITESCAN_CATEGORIES.map((c) => {
                const value = r.measures[d.key].scores[c.key];
                const old = d.key === 'phone' ? before[c.key] : null;
                return (
                  <div key={c.key} className="rounded-lg border border-[var(--separator)] p-3">
                    <dt className="text-[var(--muted)]">{c.label}</dt>
                    <dd className="flex flex-wrap items-center gap-2">
                      <span className="text-xl font-semibold tabular-nums">{value ?? '–'}</span>
                      <Grade grade={sitescanGrade(value)} />
                    </dd>
                    {typeof old === 'number' ? <dd className="text-xs text-[var(--muted)]">vorher {old}</dd> : null}
                  </div>
                );
              })}
            </dl>
          </div>
        ))}
        <div>
          <h3 className="font-semibold">Messwerte zur Leistung</h3>
          <ul className="divide-y divide-[var(--separator)]" data-testid="sitescan-metrics">
            {SITESCAN_METRICS.map((m) => (
              <li key={m.key} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <span className="min-w-0">
                  <span className="font-medium">{m.label}</span> <span className="text-[var(--muted)]">{m.text}</span>
                </span>
                <span className="flex shrink-0 flex-wrap gap-x-4 gap-y-1">
                  {SITESCAN_DEVICES.map((d) => {
                    const v = r.measures[d.key].metrics[m.key];
                    return (
                      <span key={d.key} className="inline-flex items-center gap-2 tabular-nums">
                        <span className="text-[var(--muted)]">{d.label}</span> {sitescanMetricText(m.key, v)} <Grade grade={sitescanMetricGrade(m.key, d.key, v)} />
                      </span>
                    );
                  })}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[var(--muted)]">{SITESCAN_METHOD}{' '}
            <a className="text-[var(--accent)] hover:underline" href={sitescanPagespeedUrl(r.url)} target="_blank" rel="noopener noreferrer" data-testid="sitescan-pagespeed">
              Bei Google PageSpeed Insights nachmessen
            </a>
          </p>
        </div>
        <p data-testid="sitescan-trackers">
          <span className="font-medium">Besucherzählung:</span> {r.trackers.length ? r.trackers.join(', ') : 'keine erkannt'}
        </p>
        {previous ? <p className="text-[var(--muted)]">Letzter Scan am {fmt.date(previous.scannedAt)}: {previous.score} von {SITESCAN_MAX_SCORE} Punkten.</p> : null}
        <ul className="divide-y divide-[var(--separator)]">
          {r.findings.filter((f) => f.area === 'seo').map((f) => (
            <li key={f.title} className="flex items-start gap-3 py-2">
              <StatusChip tone={f.ok ? 'success' : 'warning'}>{f.ok ? 'Ja' : 'Nein'}</StatusChip>
              <span className="min-w-0 break-words">
                <span className="font-medium">{f.title}</span> <span className="text-[var(--muted)]">{f.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        {r.findings.some((f) => f.area === 'hint') ? (
          <div>
            <h3 className="font-semibold">Hinweise für die Umsetzung</h3>
            <ul className="list-disc ps-5">
              {r.findings.filter((f) => f.area === 'hint').map((f) => (
                <li key={f.title} className="break-words">
                  {f.title}
                  {f.detail ? <span className="text-[var(--muted)]"> ({f.detail})</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
