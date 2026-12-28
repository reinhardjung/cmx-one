import { type Netscan, type NetscanInput, type NetscanStatus, type NetscanTarget, type NetscanTargets, type NetscanVia } from '@cmx/contracts';
import {
  ActionMenu, Checkbox, ConfirmDialog, Copy, EditorHeader, ErrorState, FileText, Folder, ForbiddenState, History, IconButton, LoadingState, Mail, MessageSquare, Network, notify, Receipt as ReceiptIcon, RefreshCw, SectionCard, TextField, Ticket, Upload, useFormat, Users,
} from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { NetscanStateChip } from './Netscan';

const back = () => navigate(href('netscan', 'system'));
const NO_TARGETS: NetscanTargets = { emails: [], mobiles: [], invoice: false };
const iconSize = 'inline-flex size-9 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--default)] pointer-coarse:size-11';

/**
 * Netzscan (28.12.2026, Reiny, Regel 150): Kontakt und Artikel wählen, Link per E-Mail oder SMS schicken. Alles Weitere
 * setzt CMX One selbst: Status, Verlauf, Bericht, Rechnung. Der laufende Stand kommt getrennt vom Datensatz, damit das
 * Nachladen nie eine Eingabe überschreibt.
 */
export function NetscanEditor({ id }: { id: string }) {
  const { api, session, settings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const articles = useArticles();
  const ed = useEditor<Netscan, NetscanInput>(api.netscans, id, () => ({ contactId: null, articleId: null, variantId: null, autoInvoice: false, responsibleUserId: session.user.id, notes: [] }));
  const [now, setNow] = useState<NetscanStatus | null>(null);
  const [targets, setTargets] = useState(NO_TARGETS);
  const [ask, setAsk] = useState<{ via: 'email' | 'sms'; to: NetscanTarget } | 'link' | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const recordId = ed.record?.id;
  const contactId = ed.draft.contactId;

  const refresh = useCallback(() => {
    if (recordId) api.netscans.status(recordId).then(setNow, () => undefined);
  }, [api, recordId]);
  useEffect(refresh, [refresh]);
  const live = now?.state === 'running' || now?.state === 'new';
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), 10_000);
    return () => clearInterval(t);
  }, [live, refresh]);
  useEffect(() => {
    setTargets(NO_TARGETS);
    if (!contactId) return;
    let alive = true;
    api.netscans.targets(contactId).then((t) => alive && setTargets(t), () => undefined);
    return () => {
      alive = false;
    };
  }, [api, contactId]);

  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Netzscan" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const ro = !can('files.write');
  const state = now?.state ?? ed.record?.state ?? 'new';
  const started = !!now && !now.url && state === 'running';
  const canSend = !ro && !busy && (ed.isNew || (!!now?.open && !started));
  // Artikel und Belege gehören zum Paket Business (Regel 136)
  const billing = can('receipts.write') && pageInstalled('receipts', settings.packages);

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify.error(what, errorMessage(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const send = async (via: NetscanVia, to?: string) => {
    // Der Versand speichert zuerst: Verschickt wird immer der gespeicherte Stand
    const rec = ed.isNew || ed.dirty ? await ed.save() : ed.record;
    if (!rec) return;
    await run('Nicht verschickt', async () => {
      setNow(await api.netscans.send(rec.id, via, to));
      notify.success(via === 'email' ? 'E-Mail verschickt' : 'SMS verschickt');
    });
    if (ed.isNew) navigate(href(`netscan/${rec.id}`, 'system'), { replace: true });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(now!.url!);
    } catch {
      return notify.error('Nicht kopiert', 'Der Browser erlaubt das Kopieren nicht.');
    }
    notify.success('Link kopiert');
    await run('Nicht im Verlauf vermerkt', async () => setNow(await api.netscans.send(recordId!, 'copy')));
  };
  const createReceipt = () =>
    run('Rechnung nicht erstellt', async () => {
      const r = await api.netscans.createReceipt(recordId!);
      notify.success(`Rechnung ${r.number} erstellt`);
      navigate(href(`receipts/${r.id}`, 'business'));
    });

  const sendIcon = (via: 'email' | 'sms', list: NetscanTarget[]) => {
    const icon = via === 'email' ? Mail : MessageSquare;
    const Icon = icon;
    const label = via === 'email' ? 'Link per E-Mail senden' : 'Link per SMS senden';
    const missing = via === 'email' ? 'Beim Kontakt steht keine E-Mail-Adresse' : 'Beim Kontakt steht keine Handynummer';
    if (!canSend || !list.length) return <IconButton icon={icon} label={canSend && d.contactId ? missing : label} isDisabled className="pointer-coarse:size-11" data-testid={`netscan-${via}`} />;
    return (
      <span title={label}>
        <ActionMenu label={label} trigger={<Icon size={18} aria-hidden />} triggerClassName={iconSize} testId={`netscan-${via}`} actions={list.map((t) => ({ key: t.value, label: t.value, hint: t.name || undefined, onAction: () => setAsk({ via, to: t }) }))} />
      </span>
    );
  };

  return (
    <div className="pb-6" data-testid="netscan-editor">
      <EditorHeader
        title={ed.record?.customer ? `Netzscan ${ed.record.customer}` : 'Neuer Netzscan'}
        subtitle="NetScan"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('netscan/new', 'system'), { force: true })}
        addLabel="Netzscan: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Netzscan"
            readOnly={ro}
            canDelete={can('files.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {billing ? <IconButton icon={ReceiptIcon} label="Rechnung erstellen" isDisabled={!now?.report || !!now.receipt || !ed.record?.articleId || ed.dirty || busy} onPress={() => void createReceipt()} data-testid="netscan-receipt" /> : null}
                <IconButton icon={Upload} label="Ergebnis (ZIP) von Hand hochladen" isDisabled={ro || !now?.open || busy} onPress={() => file.current?.click()} data-testid="netscan-upload" />
                <input
                  ref={file}
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void run('Ergebnis nicht übernommen', async () => (setNow(await api.netscans.upload(recordId!, f)), notify.success('Ergebnis hochgeladen', 'Der Bericht wird jetzt erstellt.')));
                  }}
                  data-testid="netscan-file"
                />
              </>
            }
            onDuplicate={(x) => api.netscans.duplicate(x)}
            onArchive={(x, a) => api.netscans.setArchived(x, a)}
            onRemove={(x, v) => api.netscans.remove(x, v)}
            onDuplicated={(x) => navigate(href(`netscan/${x}`, 'system'))}
            onDone={back}
            testIdPrefix="netscan"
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
                if (s && ed.isNew) navigate(href(`netscan/${s.id}`, 'system'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Netzscan" icon={Network} actions={<span data-testid="netscan-state"><NetscanStateChip state={state} /></span>}>
            <div className="space-y-4">
              <div className="flex items-end gap-1">
                <div className="group min-w-0 flex-1">
                  <TextField
                    label="Link für den Kunden"
                    value={now?.url ?? ''}
                    onChange={() => undefined}
                    readOnly
                    placeholder={ed.isNew ? 'Entsteht beim Speichern' : !now ? '' : started ? 'Verbraucht, das Skript wurde gestartet' : state === 'expired' ? 'Abgelaufen' : 'Verbraucht'}
                    data-testid="netscan-link"
                    endContent={
                      now?.url ? (
                        <span className="transition-opacity [@media(hover:hover)]:[.group:not(:hover)_&:not(:has(:focus-visible))]:opacity-0">
                          <IconButton icon={Copy} label="Link kopieren" size="sm" onPress={() => void copy()} tooltip={false} data-testid="netscan-copy" />
                        </span>
                      ) : undefined
                    }
                  />
                </div>
                {sendIcon('email', targets.emails)}
                {sendIcon('sms', targets.mobiles)}
                <IconButton icon={RefreshCw} label="Neuer Link" isDisabled={ro || busy || !now?.open} onPress={() => setAsk('link')} className="pointer-coarse:size-11" data-testid="netscan-new-link" />
              </div>
              {billing ? (
                <>
                  <ArticleVariantSelect
                    label="Wird verrechnet mit"
                    articles={articles.filter((a) => a.active || a.id === d.articleId)}
                    value={d.variantId}
                    onChange={(articleId, variantId) => ed.update({ articleId, variantId, ...(articleId ? {} : { autoInvoice: false }) })}
                    error={ed.fieldErrors.articleId}
                    disabled={ro}
                    hideDiscontinued
                    testId="netscan-article"
                  />
                  <Checkbox label="Rechnung automatisch versenden" checked={d.autoInvoice} onChange={(v) => ed.update({ autoInvoice: v })} isDisabled={ro || (!d.autoInvoice && !(d.articleId && targets.invoice))} data-testid="netscan-auto-invoice" />
                </>
              ) : null}
            </div>
          </SectionCard>
          {!ed.isNew ? (
            <SectionCard title="Verlauf" icon={History}>
              {now?.log.length ? (
                <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="netscan-log">
                  {now.log.map((e) => (
                    <li key={e.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
                      <span className="shrink-0 tabular-nums text-[var(--muted)] sm:w-36">{fmt.dateTime(e.at)}</span>
                      <span className="min-w-0">
                        <span className="break-words">{e.text}</span>
                        {e.link ? <span className="block break-all text-xs text-[var(--muted)]">{e.link}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">Noch nichts verschickt.</p>
              )}
              {now?.ticket ? (
                <a className="mt-2 inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline" href={href(`tickets/${now.ticket.id}`, 'tickets')} data-testid="netscan-ticket">
                  <Ticket size={14} aria-hidden /> Ticket {now.ticket.number}
                </a>
              ) : null}
            </SectionCard>
          ) : null}
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={ed.record ? `Netzscan ${ed.record.customer}` : 'Netzscan'} contactId={d.contactId} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId} onChange={(v) => ed.update({ contactId: v })} disabled={ro || state !== 'new'}>
            {ed.fieldErrors.contactId ? <p className="mt-1 text-sm text-[var(--danger)]">{ed.fieldErrors.contactId}</p> : null}
          </ContactCard>
          <SectionCard title="Dateien" icon={Folder}>
            {now?.report || now?.receipt ? (
              <ul className="space-y-2 text-sm" data-testid="netscan-files">
                {now.report ? <FileLink onOpen={() => void run('Download fehlgeschlagen', async () => saveBlob(await api.files.content(now.report!.id), now.report!.name))} text={now.report.name} /> : null}
                {now.receipt ? <FileLink onOpen={() => navigate(href(`receipts/${now.receipt!.id}`, 'business'))} text={`Rechnung ${now.receipt.number}`} /> : null}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Bericht und Rechnung erscheinen hier, sobald es sie gibt.</p>
            )}
          </SectionCard>
        </EditorAside>
      </div>
      <ConfirmDialog
        open={!!ask}
        title={ask === 'link' ? 'Neuer Link' : ask?.via === 'sms' ? 'SMS senden' : 'E-Mail senden'}
        message={ask === 'link' ? 'Der bisherige Link gilt dann nicht mehr.' : ask ? `Den Link an ${ask.to.value}${ask.to.name ? ` (${ask.to.name})` : ''} senden?` : ''}
        confirmLabel={ask === 'link' ? 'Neuer Link' : 'Senden'}
        onClose={() => setAsk(null)}
        onConfirm={() => {
          const a = ask;
          setAsk(null);
          if (a === 'link') void run('Kein neuer Link', async () => setNow(await api.netscans.newLink(recordId!)));
          else if (a) void send(a.via, a.to.value);
        }}
      />
    </div>
  );
}

const FileLink = ({ onOpen, text }: { onOpen: () => void; text: string }) => (
  <li>
    <button type="button" onClick={onOpen} className="inline-flex items-start gap-2 text-left text-[var(--accent)] hover:underline">
      <FileText size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span className="break-words">{text}</span>
    </button>
  </li>
);
