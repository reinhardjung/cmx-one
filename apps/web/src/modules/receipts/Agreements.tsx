/**
 * Verträge und Abos (20.12.2026, Reiny): je Kunde ein Vertrag über einen oder mehrere Abo-Artikel (Attika,
 * Concierge, Chalet …), je Periode eine Rechnung mit allen Positionen (22.12.2026).
 * Zahlung monatlich oder jährlich im Voraus, jährlich mit Jahresrabatt (Standard: 1 Monat geschenkt = 12 für 11).
 * Kündigung monatlich auf Ende Monat, jährlich mit Frist (Standard 3 Monate) auf Ende des Vertragsjahres.
 * Der Rechnungslauf legt fällige Rechnungen als Entwurf in den Belegen an; verschickt wird erst nach Durchsicht.
 * Liste und Editor-Seite wie Sets/Geräte (Regel 33, zweispaltig, keine Dialoge).
 */
import {
  AGREEMENT_INTERVAL_TEXT,
  AGREEMENT_STATE_TEXT,
  agreementPeriodAmount,
  agreementState,
  billedMonths,
  earliestEnd,
  firstBilledDate,
  emptyAgreement,
  emptyAgreementPosition,
  nextNoticeDeadline,
  type Agreement,
  type AgreementInput,
  type AgreementInterval,
  type AgreementInvoice,
  type AgreementState,
} from '@cmx/contracts';
import {
  CalendarClock,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  ListOrdered,
  LoadingState,
  newId,
  notify,
  NumberField,
  PageHeader,
  Receipt as ReceiptIcon,
  ScrollText,
  SectionCard,
  SelectField,
  StatusChip,
  SwitchField,
  TextField,
  todayIso,
  formatMoney,
  useFormat,
  type ColumnDef,
  type Tone,
  User,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { ContactField, DateWithToday, UserField, useContactOptions } from '../shared/fields';
import { EditorActions } from '../shared/EditorActions';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorAside } from '../shared/EditorAside';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { NotesCard } from '../shared/NotesCard';
import { AgreementPositions } from './AgreementPositions';
import { insertPositions, revealPosition } from './PositionCard';

const STATE_TONE: Record<AgreementState, Tone> = { active: 'success', cancelled: 'warning', ended: 'neutral' };
const INTERVAL_OPTIONS = (Object.keys(AGREEMENT_INTERVAL_TEXT) as AgreementInterval[]).map((k) => ({ value: k, label: k === 'month' ? 'Monatlich' : 'Jährlich (im Voraus)' }));
const back = () => navigate(href('agreements', 'business'));

export function StateChip({ a }: { a: Pick<Agreement, 'endDate' | 'cancelledOn'> }) {
  const s = agreementState(a, todayIso());
  return <StatusChip tone={STATE_TONE[s]}>{AGREEMENT_STATE_TEXT[s]}</StatusChip>;
}

export function AgreementsPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const contacts = useContactOptions();
  const { addFn, registerNew } = useRegisterNew();
  const contactName = (id: string | null) => contacts.find((c) => c.value === id)?.label ?? '';
  const columns: ColumnDef<Agreement>[] = [
    { key: 'number', label: 'Nr.', width: 120, primary: true, render: (a) => a.number },
    { key: 'title', label: 'Vertrag', width: 220, render: (a) => a.title },
    { key: 'contact', label: 'Kunde', width: 220, render: (a) => contactName(a.contactId) },
    { key: 'interval', label: 'Zahlung', width: 120, filter: 'select', filterOptions: [{ value: 'month', label: 'monatlich' }, { value: 'year', label: 'jährlich' }], render: (a) => AGREEMENT_INTERVAL_TEXT[a.interval] },
    { key: 'periodAmount', label: 'Betrag je Periode', width: 150, amount: true, filter: 'none', render: (a) => <span className="tabular-nums">{formatMoney(a.periodAmount ?? agreementPeriodAmount(a))}</span> },
    { key: 'nextInvoiceDate', label: 'Nächste Rechnung', width: 150, render: (a) => (a.nextInvoiceDate ? fmt.date(a.nextInvoiceDate) : '–') },
    { key: 'state', label: 'Status', width: 120, filter: 'select', filterOptions: [{ value: 'active', label: 'aktiv' }, { value: 'cancelled', label: 'gekündigt' }, { value: 'ended', label: 'beendet' }], render: (a) => <StateChip a={a} /> },
    { key: 'endDate', label: 'Vertragsende', width: 140, defaultVisible: false, render: (a) => (a.endDate ? fmt.date(a.endDate) : '–') },
    { key: 'startDate', label: 'Beginn', width: 120, defaultVisible: false, render: (a) => fmt.date(a.startDate) },
  ];
  return (
    <div>
      <PageHeader title="Verträge" subtitle="Abos und Pakete je Kunde – Rechnungen entstehen automatisch als Entwurf." icon={ScrollText} actions={<OverviewLockButton />} onAdd={addFn ?? undefined} addLabel="Vertrag: neu anlegen" />
      <ResourceListPage<Agreement>
        hideHeader
        backup="agreements"
        listKey="agreements"
        pageKey="agreements"
        perm="receipts"
        entity="agreement"
        service={api.agreements}
        columns={columns}
        rowLabel={(a) => `${a.number} ${a.title}`}
        defaultSort={{ field: 'number', direction: 'desc' }}
        onOpen={(a) => navigate(href(`agreements/${a.id}`, 'business'))}
        onNew={() => navigate(href('agreements/new', 'business'))}
        registerNew={registerNew}
        emptyTitle="Noch keine Verträge."
      />
    </div>
  );
}

export function AgreementEditor({ id }: { id: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const ed = useEditor<Agreement, AgreementInput & { number?: string }>(api.agreements as never, id, () => emptyAgreement(todayIso(), newId()));
  const [invoices, setInvoices] = useState<AgreementInvoice[]>([]);
  const [busy, setBusy] = useState(false);
  const rid = ed.record?.id;
  useEffect(() => {
    if (!rid) return setInvoices([]);
    void api.agreements.invoices(rid).then(setInvoices, () => setInvoices([]));
  }, [api, rid, ed.record?.version]);
  const ro = !can('receipts.write');
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Vertrag" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const amount = agreementPeriodAmount(d);
  const notice = d.startDate && !d.cancelledOn && !d.endDate ? nextNoticeDeadline(d, todayIso()) : null;

  const setInterval = (v: AgreementInterval | null) => {
    if (!v) return;
    // jährlich: üblich 3 Monate Frist; monatlich: auf Ende Monat
    ed.update({ interval: v, noticeMonths: v === 'year' ? 3 : 0, ...(ed.isNew && d.startDate ? { nextInvoiceDate: firstBilledDate(d.startDate, v) } : {}) });
  };
  const setCancelled = (v: string | null) => {
    ed.update({ cancelledOn: v, endDate: v && d.startDate ? earliestEnd(d, v) : d.endDate });
  };
  const invoiceNow = async () => {
    if (!ed.record) return;
    setBusy(true);
    try {
      const r = await api.agreements.invoiceNow(ed.record.id);
      notify.success(`Rechnung ${r.number} als Entwurf erstellt`);
      ed.reload();
    } catch (e) {
      notify.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-6" data-testid="agreement-editor">
      <EditorHeader
        title={ed.isNew ? 'Neuer Vertrag' : `${ed.record?.number} ${d.title}`}
        subtitle="Verträge"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('agreements/new', 'business'), { force: true })}
        addLabel="Vertrag: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Vertrag"
            readOnly={ro}
            canDelete={can('receipts.delete')}
            dirty={ed.dirty}
            actions={!ro ? <IconButton icon={ReceiptIcon} label="Jetzt verrechnen (nächste Periode als Entwurf)" isDisabled={!ed.record || ed.dirty || busy || !ed.record.nextInvoiceDate} onPress={() => void invoiceNow()} data-testid="agreement-invoice-now" /> : null}
            onDuplicate={(x) => api.agreements.duplicate(x)}
            onArchive={(x, a) => api.agreements.setArchived(x, a)}
            onRemove={(x, v) => api.agreements.remove(x, v)}
            onDuplicated={(nid) => navigate(href(`agreements/${nid}`, 'business'))}
            onDone={back}
            testIdPrefix="agreement"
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
                if (s && ed.isNew) navigate(href(`agreements/${s.id}`, 'business'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Vertrag" icon={ScrollText}>
            <FormGrid cols={3}>
              <TextField label="Bezeichnung" required value={d.title} onChange={(v) => ed.update({ title: v })} error={ed.fieldErrors.title} placeholder="z. B. Attika" disabled={ro} data-testid="agreement-title" />
              <ContactField label="Kunde" value={d.contactId} onChange={(v) => ed.update({ contactId: v })} disabled={ro} testId="agreement-contact" />
              <TextField label="Nr." value={ed.record?.number ?? ''} onChange={() => undefined} readOnly placeholder="Wird automatisch vergeben" />
              <SelectField label="Zahlung" value={d.interval} onChange={setInterval} options={INTERVAL_OPTIONS} allowEmpty={false} isDisabled={ro} data-testid="agreement-interval" />
              {d.interval === 'year' ? (
                <>
                  <NumberField
                    label="Jahresrabatt (geschenkte Monate)"
                    value={d.freeMonths}
                    onChange={(v) => ed.update({ freeMonths: Math.max(0, Math.round(v ?? 0)) })}
                    error={ed.fieldErrors.freeMonths}
                    hint={`${billedMonths(d)} von 12 Monaten verrechnet`}
                    step={1}
                    disabled={ro}
                    data-testid="agreement-free-months"
                  />
                  <NumberField
                    label="Jahresrabatt (%)"
                    value={d.discountPercent ?? 0}
                    onChange={(v) => ed.update({ discountPercent: Math.max(0, v ?? 0) })}
                    error={ed.fieldErrors.discountPercent}
                    hint="statt geschenkter Monate"
                    disabled={ro}
                    data-testid="agreement-discount"
                  />
                </>
              ) : null}
              <TextField label={d.interval === 'year' ? 'Betrag pro Jahr' : 'Betrag pro Monat'} value={formatMoney(amount)} onChange={() => undefined} readOnly hint="ohne MWST" data-testid="agreement-amount" />
            </FormGrid>
          </SectionCard>

          <SectionCard title="Positionen" icon={ListOrdered} onAdd={ro ? undefined : () => ed.update({ positions: [...d.positions, emptyAgreementPosition(newId())] })} addLabel="Artikel hinzufügen">
            <AgreementPositions
              agreement={d}
              ro={ro}
              errors={ed.fieldErrors}
              onChange={(positions) => ed.update({ positions })}
              onAddBelow={(afterId) => {
                const added = emptyAgreementPosition(newId());
                ed.update({ positions: insertPositions(d.positions, [added], afterId) });
                revealPosition(added.id);
              }}
              onArticle={(p, articleId, a) => {
                const variant = a?.variants.find((x) => x.isDefault) ?? a?.variants[0];
                const price = variant?.salesPrice ?? null;
                const next = {
                  ...p,
                  articleId,
                  ...(a ? { title: a.title } : {}),
                  ...(price != null ? { monthlyPrice: a?.billingUnit === 'year' ? Math.round((price / 12) * 100) / 100 : price } : {}),
                };
                ed.update({ positions: d.positions.map((x) => (x.id === p.id ? next : x)), ...(a && !d.title.trim() ? { title: a.title } : {}) });
              }}
            />
          </SectionCard>

          <SectionCard title="Laufzeit und Kündigung" icon={CalendarClock}>
            <FormGrid cols={3}>
              <DateWithToday label="Vertragsbeginn" value={d.startDate} onChange={(v) => ed.update({ startDate: v ?? '', ...(ed.isNew ? { nextInvoiceDate: v ? firstBilledDate(v, d.interval) : v } : {}) })} error={ed.fieldErrors.startDate} disabled={ro} />
              <NumberField
                label="Kündigungsfrist (Monate)"
                value={d.noticeMonths}
                onChange={(v) => ed.update({ noticeMonths: Math.max(0, Math.round(v ?? 0)) })}
                error={ed.fieldErrors.noticeMonths}
                hint={d.interval === 'year' ? 'vor Ende des Vertragsjahres' : d.noticeMonths ? 'vor Ende Monat' : 'auf Ende Monat'}
                step={1}
                disabled={ro}
              />
              <div />
              <DateWithToday label="Kündigung eingegangen am" value={d.cancelledOn} onChange={setCancelled} error={ed.fieldErrors.cancelledOn} disabled={ro} />
              <DateWithToday label="Vertragsende" value={d.endDate} onChange={(v) => ed.update({ endDate: v })} error={ed.fieldErrors.endDate} disabled={ro} />
            </FormGrid>
            {notice ? (
              <p className="text-xs text-[var(--muted)] mt-3" data-testid="agreement-notice">
                Nächster Kündigungstermin: Kündigung bis {fmt.date(notice.deadline)} wirkt auf {fmt.date(notice.end)}.
              </p>
            ) : null}
          </SectionCard>

          <SectionCard title={`Rechnungen (${invoices.length})`} icon={ReceiptIcon}>
            {invoices.length ? (
              <ul data-testid="agreement-invoices">
                {invoices.map((x, n) => (
                  <li key={x.receiptId} className={`flex items-center gap-3 py-1.5 text-sm ${n < invoices.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
                    <a className="font-semibold hover:underline truncate" href={href(`receipts/${x.receiptId}`, 'business')}>
                      {x.number || 'Entwurf'}
                    </a>
                    <span className="text-xs text-[var(--muted)] flex-1 truncate">
                      {fmt.date(x.from)}–{fmt.date(x.to)}
                    </span>
                    <StatusChip tone={x.status === 'draft' ? 'warning' : 'success'}>{x.status === 'draft' ? 'Entwurf' : 'erstellt'}</StatusChip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Noch keine Rechnung. Der Rechnungslauf erstellt sie am 20. des Vormonats, fällig am 1.</p>
            )}
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Vertrag „${d.title}“`} contactId={d.contactId} />
        </div>

        <EditorAside className="min-w-0">
          <SectionCard title="Status" icon={ScrollText} actions={<StateChip a={d} />}>
            <div className="space-y-3">
              <DateWithToday label="Nächste Rechnung" value={d.nextInvoiceDate} onChange={(v) => ed.update({ nextInvoiceDate: v })} error={ed.fieldErrors.nextInvoiceDate} disabled={ro} />
              <SwitchField label="Automatisch verrechnen" checked={d.autoInvoice} onChange={(v) => ed.update({ autoInvoice: v, ...(v ? {} : { autoSend: false }) })} isDisabled={ro} />
              <SwitchField label="Automatisch versenden (sonst Entwurf)" checked={!!d.autoSend} onChange={(v) => ed.update({ autoSend: v })} isDisabled={ro || !d.autoInvoice} />
              <NumberField label="Zahlungsfrist (Tage)" value={d.paymentDays} onChange={(v) => ed.update({ paymentDays: Math.max(0, Math.round(v ?? 0)) })} error={ed.fieldErrors.paymentDays} step={1} disabled={ro} />
            </div>
          </SectionCard>
          <SectionCard title="Zuständig" icon={User}>
            <UserField label="Zuständig" value={d.responsibleUserId} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
