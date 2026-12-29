import { MAILSCAN_STATE_TEXT, spamCanMove, spamSenderValue, type Mailscan, type MailscanState, type SpamMode, type SpamOverview } from '@cmx/contracts';
import { Button, Checkbox, ErrorState, LoadingState, notify, PageHeader, SectionCard, SelectField, ShieldCheck, StatusChip, TextField, useFormat, type ColumnDef, type Tone } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { useScanColumns } from '../server/scan-ui';
import { ResourceListPage } from '../shared/ResourceListPage';
import { SpamSenders } from './SpamResults';

const STATE_TONE: Record<MailscanState, Tone> = { new: 'neutral', active: 'success', failed: 'danger', paused: 'neutral', off: 'neutral' };
const STATE_OPTIONS = (Object.keys(MAILSCAN_STATE_TEXT) as MailscanState[]).map((value) => ({ value, label: MAILSCAN_STATE_TEXT[value] }));
export const MailscanStateChip = ({ state }: { state: MailscanState }) => (
  <StatusChip tone={STATE_TONE[state]} dot>
    {MAILSCAN_STATE_TEXT[state]}
  </StatusChip>
);

const HINT: Record<SpamMode, string> = {
  off: 'Neue Mails werden nicht geprüft. Die Sperrliste gilt trotzdem.',
  observe: 'Die KI zeigt je Postfach, was sie aussortieren würde. Verschoben wird nichts.',
  move: 'Spam und Phishing kommen in den Spam-Ordner des Postfachs. Gelöscht wird nichts.',
};

export function useRun(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      notify.success(done);
      return true;
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
      return false;
    } finally {
      setBusy(false);
      reload();
    }
  };
  return { busy, run };
}

/** System → MailScan (24.12.2026, Reiny, Regeln 125 und 169): Liste der geprüften Postfächer, darunter KI-Prüfung und Sperrliste */
export function MailScanPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { addFn, registerNew } = useRegisterNew();
  const [contact] = useScanColumns(api.mailscans);
  const { value: s, error, reload } = useLoad<SpamOverview>(() => api.spam.overview(), [api]);
  const { busy, run } = useRun(reload);
  const [value, setValue] = useState('');
  const valid = spamSenderValue(value);
  const strong = spamCanMove(s?.model);
  const save = (p: Partial<Pick<SpamOverview, 'mode' | 'ticketOnFailure'>>) => void run(() => api.spam.saveSettings({ mode: s!.mode, ticketOnFailure: s!.ticketOnFailure, ...p }), 'MailScan gespeichert');
  const columns: ColumnDef<Mailscan>[] = [
    contact!,
    {
      key: 'username',
      label: 'Postfach',
      width: 280,
      render: (m) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="break-all">{m.username}</span>
          {m.external ? <StatusChip tone="warning">Extern</StatusChip> : m.own ? <StatusChip>Eigenes</StatusChip> : null}
        </span>
      ),
    },
    { key: 'state', label: 'Status', width: 170, filter: 'select', filterOptions: STATE_OPTIONS, render: (m) => <MailscanStateChip state={m.state} /> },
    { key: 'spamWeek', label: 'Letzte 7 Tage', width: 210, filter: 'none', render: (m) => `${m.checkedWeek} geprüft, ${m.spamWeek} erkannt` },
    { key: 'checkedAt', label: 'Zuletzt geprüft', width: 170, filter: 'date', render: (m) => (m.checkedAt ? fmt.dateTime(m.checkedAt) : '–') },
  ];
  return (
    <div className="space-y-4" data-testid="page-mailscan">
      <PageHeader title="MailScan" icon={ShieldCheck} subtitle="Spam und Phishing in den Postfächern deiner Kunden und in den eigenen erkennen." onAdd={addFn ?? undefined} addLabel="MailScan: neu anlegen" />
      <ResourceListPage<Mailscan>
        hideHeader
        listKey="mailscan"
        pageKey="mailscan"
        perm="files"
        entity="mailscan"
        service={api.mailscans}
        columns={columns}
        rowLabel={(m) => `MailScan ${m.username}`}
        defaultSort={{ field: 'customer', direction: 'asc' }}
        onOpen={(m) => navigate(href(`mailscan/${m.id}`, 'system'))}
        onNew={() => navigate(href('mailscan/new', 'system'))}
        registerNew={registerNew}
        reloadKey={s?.mode}
        noDuplicate
        emptyTitle="Noch keine Postfächer."
      />
      {!s ? (
        error ? <ErrorState message={errorMessage(error)} onRetry={reload} /> : <LoadingState />
      ) : (
        <>
          <SectionCard title="KI-Prüfung" icon={ShieldCheck}>
            <div className="space-y-3">
              <div className="max-w-xs">
                <SelectField<SpamMode>
                  label="Neue Mails von unbekannten Absendern"
                  value={s.mode}
                  allowEmpty={false}
                  onChange={(m) => m && m !== s.mode && save({ mode: m })}
                  options={[
                    { value: 'off', label: 'Nicht prüfen' },
                    ...(s.model || s.mode === 'observe' ? [{ value: 'observe' as const, label: 'Nur beobachten' }] : []),
                    ...(strong || s.mode === 'move' ? [{ value: 'move' as const, label: 'Aussortieren' }] : []),
                  ]}
                  isDisabled={busy}
                  data-testid="spam-mode"
                />
              </div>
              <p className="text-sm text-[var(--muted)]">{HINT[s.mode]}</p>
              <p className="text-xs text-[var(--muted)]" data-testid="spam-model">
                {s.model
                  ? strong
                    ? `Modell ${s.model}, läuft auf deinem Server. Kontakte aus CMX und Personen, denen aus dem Postfach schon geschrieben wurde, werden nie geprüft.`
                    : `Das Modell ${s.model} ist zu klein zum Aussortieren. Nötig ist mindestens qwen2.5:7b.`
                  : 'Keine KI eingerichtet. Die Sperrliste funktioniert trotzdem.'}
              </p>
              <Checkbox label="Ticket, wenn ein Kundenpostfach über eine Stunde nicht erreichbar ist" checked={s.ticketOnFailure} onChange={(ticketOnFailure) => save({ ticketOnFailure })} isDisabled={busy} data-testid="ticket-failure" />
              <p className="text-xs text-[var(--muted)]">Was aussortiert wurde, steht jeden Monat im Kundenbericht (Kontakt → Kundenbericht).</p>
            </div>
          </SectionCard>
          <SectionCard title="Gesperrte Absender">
            <div className="space-y-2" data-testid="spam-blocked">
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (valid) void run(() => api.spam.block(value), `${valid} gesperrt`).then((ok) => ok && setValue(''));
                }}
              >
                <div className="min-w-0 flex-1">
                  <TextField label="Adresse oder Domain" value={value} onChange={setValue} placeholder="z. B. werbung@beispiel.ch oder beispiel.ch" autoComplete="off" />
                </div>
                <Button type="submit" variant="primary" isDisabled={!valid || busy} data-testid="spam-block">
                  Sperren
                </Button>
              </form>
              <SpamSenders items={s.blocked} empty="Noch niemand gesperrt." action="Sperre aufheben" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `Sperre von ${x.value} aufgehoben`)} />
              <p className="text-xs text-[var(--muted)]">
                Gilt für alle Postfächer in der Liste, eine Domain auch für ihre Unterdomains. Solche Mails kommen in den Spam-Ordner.
                {s.server === 'active' ? ' Der eigene Mailserver weist sie schon bei der Annahme ab.' : s.server === 'pending' ? ' Die Liste wird gerade an den eigenen Mailserver übertragen.' : ''}
              </p>
              {s.server === 'error' ? (
                <p className="text-sm text-[var(--danger)]" role="alert">
                  Der Mailserver hat die Sperrliste nicht übernommen: {s.serverError}
                </p>
              ) : null}
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
