/**
 * „Website erstellen“ (Reiny 23.12.2026): Beschreibung der Website an der Instanz und „Mit Claude generieren“, gleich für
 * Astro und WordPress. Die Beschreibung wird mit der Instanz gespeichert. Jede Fassung geht zuerst auf die Temp-Domain.
 */
import {
  BRIEF_IMAGE_BYTES,
  BRIEF_IMAGE_TYPES,
  BRIEF_IMAGES_MAX,
  isApiError,
  lightEmpty,
  shortCommit,
  SITE_GENERATION_STATE_TEXT,
  type SiteBrief,
  type SiteBriefText,
  type SiteGeneration,
  type SiteGenerationBlocker,
  type SiteGenerationInfo,
  type SiteGenerationStart,
  type SiteGenerationState,
} from '@cmx/contracts';
import { Button, Checkbox, Dialog, formatMoney, FormGrid, IconButton, Image as ImageIcon, notify, SectionCard, Sparkles, StatusChip, TextField, Trash2, useFormat, type Tone } from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { leaveGuard } from '../../app/router';
import { LightText, LightTextField } from '../shared/RichTextField';
import { HostingSteps } from './Hosting';
import { webImage } from './site-image';

type Draft = SiteBriefText & { images: { id: string; name: string; alt: string }[] };
const draftOf = (b: SiteBrief): Draft => ({ description: b.description, pages: b.pages, style: b.style, language: b.language, contact: b.contact, images: b.images.map((x) => ({ id: x.id, name: x.name, alt: x.alt })) });
const LINK = 'text-[var(--accent)] hover:underline';

/** Beschreibung laden, Entwurf halten, mit der Instanz speichern (enabled: nur gespeicherte Instanzen der passenden Typen) */
export function useSiteBrief(instanceId: string | null) {
  const { api } = useApp();
  const [saved, setSaved] = useState<SiteBrief | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState('');
  const load = useCallback(() => {
    setSaved(null);
    setDraft(null);
    setErrors({});
    setFailed('');
    if (!instanceId) return undefined;
    let alive = true;
    api.siteGeneration.brief(instanceId).then(
      (b) => alive && (setSaved(b), setDraft(draftOf(b))),
      (e) => alive && setFailed(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, instanceId]);
  useEffect(load, [load]);
  const dirty = !!saved && !!draft && JSON.stringify(draft) !== JSON.stringify(draftOf(saved));
  const save = async (): Promise<boolean> => {
    if (!instanceId || !saved || !draft || !dirty) return true;
    try {
      const b = await api.siteGeneration.saveBrief(instanceId, { ...draft, images: draft.images.map(({ id, alt }) => ({ id, alt })), expectedVersion: saved.version });
      setSaved(b);
      setDraft(draftOf(b));
      setErrors({});
      leaveGuard.markSaved();
      return true;
    } catch (e) {
      setErrors(isApiError(e) ? Object.fromEntries(e.fieldErrors.map((f) => [f.field, f.message])) : {});
      notify.error('Beschreibung nicht gespeichert', errorMessage(e));
      return false;
    }
  };
  return { instanceId, draft, dirty, errors, failed, save, version: saved?.version ?? 0, reset: () => saved && (setDraft(draftOf(saved)), setErrors({})), set: (p: Partial<Draft>) => (setDraft((d) => d && { ...d, ...p }), setErrors({})) };
}
export type SiteBriefEditor = ReturnType<typeof useSiteBrief>;

const TONE: Record<SiteGenerationState, Tone> = { running: 'accent', succeeded: 'success', failed: 'danger', cancelled: 'neutral', interrupted: 'warning' };
const PLACE: Partial<Record<NonNullable<SiteGenerationBlocker['where']>, string>> = { server: 'field-server', hosting: 'instance-hosting', repo: 'website-repo', brief: 'site-brief' };

/** unsaved: Instanz oder Beschreibung ist noch nicht gespeichert; onFinished: Auslieferungen und Hosting neu laden */
export function SiteGeneratorCard({ brief, unsaved, readOnly, admin, onFinished }: { brief: SiteBriefEditor; unsaved: boolean; readOnly: boolean; admin: boolean; onFinished: () => void }) {
  const { api } = useApp();
  const id = brief.instanceId!;
  const [info, setInfo] = useState<SiteGenerationInfo | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const finished = useRef(onFinished);
  finished.current = onFinished;
  const running = info?.runs[0]?.state === 'running';
  const wasRunning = useRef(false);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api.siteGeneration.info(id).then(
        (i) => {
          if (!alive) return;
          setInfo(i);
          const now = i.runs[0]?.state === 'running';
          if (wasRunning.current && !now) finished.current();
          wasRunning.current = now;
          if (now) timer = setTimeout(load, 1500);
        },
        // Verbindung kurz weg: ein laufender Lauf wird weiter abgefragt
        () => alive && wasRunning.current && (timer = setTimeout(load, 5000)),
      );
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, id, tick, brief.version]);
  // andere Karten (Server gewählt, auf dem Server angelegt) ändern die Voraussetzungen: beim Zurückkehren neu prüfen
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener('focus', again);
    window.addEventListener('cmx:site-changed', again);
    return () => {
      window.removeEventListener('focus', again);
      window.removeEventListener('cmx:site-changed', again);
    };
  }, []);
  const d = brief.draft;
  if (brief.failed)
    return (
      <SectionCard title="Website erstellen" icon={Sparkles}>
        <p className="text-sm text-[var(--danger)]">{brief.failed}</p>
      </SectionCard>
    );
  if (!d) return null;
  const goTo = (where: SiteGenerationBlocker['where']) => {
    if (where === 'settings') return void window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'ai' }));
    const el = where && document.querySelector<HTMLElement>(`[data-testid="${PLACE[where]}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el?.matches('input,button') ? el : el?.querySelector<HTMLElement>('[contenteditable="true"],input,button'))?.focus({ preventScroll: true });
  };
  const start = async (input: SiteGenerationStart) => {
    setBusy(true);
    try {
      setInfo(await api.siteGeneration.start(id, input));
      setOpen(false);
      wasRunning.current = true;
      setTick((n) => n + 1);
    } catch (e) {
      notify.error('Nicht gestartet', errorMessage(e));
      setTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      setInfo(await api.siteGeneration.cancel(id));
      setTick((n) => n + 1);
    } catch (e) {
      notify.error('Nicht abgebrochen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const blocker = unsaved && !running ? { text: 'Zuerst speichern.', where: null } : (info?.blocker ?? null);
  const last = info?.runs[0];
  return (
    <SectionCard title="Website erstellen" icon={Sparkles} actions={last ? <StatusChip tone={TONE[last.state]} dot>{SITE_GENERATION_STATE_TEXT[last.state]}</StatusChip> : null}>
      <div className="space-y-3" data-testid="site-brief">
        <LightTextField
          label="Beschreibung"
          required
          rows={5}
          value={d.description}
          onChange={(description) => brief.set({ description })}
          error={brief.errors.description}
          disabled={readOnly}
          placeholder="Worum geht es, für wen ist die Website, was soll sie erreichen?"
          data-testid="brief-description"
        />
        <FormGrid cols={2}>
          <LightTextField label="Gewünschte Seiten" rows={2} value={d.pages} onChange={(pages) => brief.set({ pages })} error={brief.errors.pages} disabled={readOnly} data-testid="brief-pages" />
          <LightTextField label="Stil und Farben" rows={2} value={d.style} onChange={(style) => brief.set({ style })} error={brief.errors.style} disabled={readOnly} data-testid="brief-style" />
          <LightTextField label="Kontaktangaben für die Website" rows={2} value={d.contact} onChange={(contact) => brief.set({ contact })} error={brief.errors.contact} disabled={readOnly} data-testid="brief-contact" />
          <TextField label="Sprache" required value={d.language} onChange={(language) => brief.set({ language })} error={brief.errors.language} disabled={readOnly} data-testid="brief-language" />
        </FormGrid>
        <BriefImages brief={brief} readOnly={readOnly} />
        {last ? <GenerationResult run={last} stageDomain={info.stageDomain} onLive={() => goTo('hosting')} /> : null}
        {admin && info ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            {running ? (
              <Button isPending={busy} onPress={() => void cancel()} data-testid="generation-cancel">
                Abbrechen
              </Button>
            ) : (
              <Button variant="primary" icon={Sparkles} isDisabled={!!blocker} onPress={() => setOpen(true)} data-testid="generation-open">
                Mit Claude generieren
              </Button>
            )}
            {blocker && !running ? (
              <span data-testid="generation-blocker">
                {blocker.where ? (
                  <button type="button" className={`text-left cursor-pointer ${LINK}`} onClick={() => goTo(blocker.where)}>
                    {blocker.text}
                  </button>
                ) : (
                  <span className="text-[var(--muted)]">{blocker.text}</span>
                )}
              </span>
            ) : null}
          </div>
        ) : null}
        {info && info.runs.length > 1 ? <GenerationHistory runs={info.runs.slice(1)} /> : null}
      </div>
      {info ? <GenerateDialog open={open} onClose={() => setOpen(false)} instanceId={id} info={info} busy={busy} onStart={(x) => void start(x)} /> : null}
    </SectionCard>
  );
}

function BriefImages({ brief, readOnly }: { brief: SiteBriefEditor; readOnly: boolean }) {
  const { api } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const images = brief.draft!.images;
  const take = async (files: File[]) => {
    const free = BRIEF_IMAGES_MAX - images.length;
    if (files.length > free) notify.warning(`Höchstens ${BRIEF_IMAGES_MAX} Bilder`, free > 0 ? `Nur die ersten ${free} werden übernommen.` : undefined);
    setBusy(true);
    const added: Draft['images'] = [];
    try {
      for (const f of files.slice(0, Math.max(0, free))) {
        if (!(BRIEF_IMAGE_TYPES as readonly string[]).includes(f.type)) throw new Error(`„${f.name}“ ist kein JPEG, PNG oder WebP.`);
        const small = await webImage(f, BRIEF_IMAGE_BYTES);
        const r = await api.siteGeneration.uploadImage(brief.instanceId!, small);
        added.push({ id: r.id, name: r.name, alt: r.alt });
      }
    } catch (e) {
      notify.error('Bild nicht übernommen', errorMessage(e));
    } finally {
      if (added.length) brief.set({ images: [...images, ...added] });
      setBusy(false);
    }
  };
  if (readOnly && !images.length) return null;
  return (
    <div className="space-y-2" data-testid="brief-images">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium">Bilder</span>
        {!readOnly ? (
          <Button size="sm" icon={ImageIcon} isPending={busy} isDisabled={images.length >= BRIEF_IMAGES_MAX} onPress={() => input.current?.click()} data-testid="brief-image-add">
            Bilder wählen
          </Button>
        ) : null}
        <input
          ref={input}
          type="file"
          multiple
          accept={BRIEF_IMAGE_TYPES.join(',')}
          className="sr-only"
          aria-label="Bilder für die Website"
          data-testid="brief-image-input"
          onChange={(e) => {
            const f = [...(e.target.files ?? [])];
            e.target.value = '';
            if (f.length) void take(f);
          }}
        />
      </div>
      {brief.errors.images ? <p className="text-sm text-[var(--danger)]">{brief.errors.images}</p> : null}
      {images.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {images.map((x) => (
            <li key={x.id} className="flex items-center gap-3" data-testid="brief-image">
              <img src={api.siteGeneration.imageUrl(brief.instanceId!, x.id)} alt={x.alt || x.name} className="size-14 shrink-0 rounded-lg object-cover border border-[var(--border)]" />
              <TextField
                aria-label={`Bildbeschreibung zu ${x.name}`}
                className="min-w-0 flex-1"
                placeholder="Was ist zu sehen?"
                value={x.alt}
                onChange={(alt) => brief.set({ images: images.map((y) => (y.id === x.id ? { ...y, alt } : y)) })}
                disabled={readOnly}
              />
              {!readOnly ? <IconButton icon={Trash2} size="sm" label={`${x.name} entfernen`} onPress={() => brief.set({ images: images.filter((y) => y.id !== x.id) })} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function GenerationResult({ run, stageDomain, onLive }: { run: SiteGeneration; stageDomain: string | null; onLive: () => void }) {
  return (
    <div className="space-y-3 border-t border-[var(--border)] pt-3 text-sm" data-testid="generation" data-state={run.state}>
      {run.state !== 'succeeded' || run.steps.some((s) => s.state === 'warn') ? <HostingSteps run={run} /> : null}
      {run.error ? (
        <p role="alert" className={run.state === 'failed' ? 'text-[var(--danger)]' : 'text-[var(--muted)]'} data-testid="generation-error">
          {run.error}
        </p>
      ) : null}
      {run.state === 'succeeded' ? (
        <>
          <p data-testid="generation-done">
            Version {run.versionNo} liegt auf{' '}
            {stageDomain ? (
              <a className={LINK} href={`https://${stageDomain}`} target="_blank" rel="noopener noreferrer">
                {stageDomain}
              </a>
            ) : (
              'der Temp-Domain'
            )}
            . Wenn sie passt, kannst du sie{' '}
            <button type="button" className={`cursor-pointer ${LINK}`} onClick={onLive}>
              auf Live übernehmen
            </button>
            .
          </p>
          <p className="whitespace-pre-line">{run.summary}</p>
        </>
      ) : null}
      {run.placeholders.length ? (
        <div data-testid="generation-placeholders">
          <h3 className="font-medium">Bitte noch ergänzen</h3>
          <ul className="list-disc pl-5">
            {run.placeholders.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {run.costUsd ? <p className="text-[var(--muted)]">Kosten: {formatMoney(run.costUsd, 'USD')}</p> : null}
    </div>
  );
}

function GenerationHistory({ runs }: { runs: SiteGeneration[] }) {
  const fmt = useFormat();
  return (
    <details className="text-sm" data-testid="generation-history">
      <summary className={`cursor-pointer ${LINK}`}>Frühere Versionen</summary>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {runs.map((r) => (
          <li key={r.id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.versionNo ? `Version ${r.versionNo}` : 'Ohne Version'}</span>
              <StatusChip tone={TONE[r.state]}>{SITE_GENERATION_STATE_TEXT[r.state]}</StatusChip>
              <span className="text-xs text-[var(--muted)]">
                {fmt.dateTime(r.startedAt)}, {r.actorName}, {formatMoney(r.costUsd, 'USD')}
                {r.commit ? `, ${shortCommit(r.commit)}` : ''}
              </span>
            </div>
            {!lightEmpty(r.changeRequest) ? <LightText value={r.changeRequest} className="text-[var(--muted)]" /> : null}
            {r.error ? <p className="text-[var(--muted)]">{r.error}</p> : r.summary ? <p className="whitespace-pre-line text-[var(--muted)]">{r.summary}</p> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function GenerateDialog({ open, onClose, instanceId, info, busy, onStart }: { open: boolean; onClose: () => void; instanceId: string; info: SiteGenerationInfo; busy: boolean; onStart: (input: SiteGenerationStart) => void }) {
  const { api } = useApp();
  const [change, setChange] = useState('');
  const [manual, setManual] = useState(0);
  const [overwrite, setOverwrite] = useState(false);
  const wordpress = info.kind === 'wordpress';
  const again = info.runs.some((r) => r.versionNo);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setChange('');
    setOverwrite(false);
    setManual(0);
    api.siteGeneration.preview(instanceId).then(
      (p) => alive && setManual(p.manualCommits),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [api, instanceId, open]);
  const budget = Math.min(info.runLimitUsd, Math.max(0, info.monthLimitUsd - info.monthUsedUsd));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Mit Claude generieren"
      testId="generate-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" icon={Sparkles} isPending={busy} onPress={() => onStart(wordpress ? { changeRequest: change, overwritePages: overwrite } : { changeRequest: change })} data-testid="generation-start">
            Generieren
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {info.model} erstellt {again ? 'eine neue Version der' : 'die'} Website für höchstens {formatMoney(budget, 'USD')}. In diesem Monat sind {formatMoney(info.monthUsedUsd, 'USD')} von {formatMoney(info.monthLimitUsd, 'USD')} verbraucht.
        </p>
        <p>Die Website erscheint auf {info.stageDomain ?? 'der Temp-Domain'}. Live ändert sich nichts, bis du sie übernimmst.</p>
        {wordpress ? <p>{again ? 'Das Theme und die Seiten' : 'Das Theme und die Startseite'} dort werden ersetzt. Seiten, die in WP-Admin geändert wurden, bleiben, wie sie sind.</p> : null}
        <p>Beschreibung, Bilder, die Dateien der Website und Fehlermeldungen beim Bauen gehen an Anthropic.</p>
        {manual ? (
          <p className="text-[var(--warning)]" data-testid="generation-manual">
            Seit der letzten Version wurde die Website {manual === 1 ? 'einmal' : `${manual}-mal`} von Hand geändert. Claude baut auf diesem Stand auf und kann die geänderten Stellen anpassen.
          </p>
        ) : null}
        {again ? <LightTextField label="Was soll anders werden?" rows={4} value={change} onChange={setChange} data-testid="generation-change" /> : null}
        {wordpress ? <Checkbox label="Auch Seiten ersetzen, die in WP-Admin geändert wurden" checked={overwrite} onChange={setOverwrite} data-testid="generation-overwrite" /> : null}
      </div>
    </Dialog>
  );
}
