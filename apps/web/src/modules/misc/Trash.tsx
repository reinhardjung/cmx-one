import { TRASH_RETENTION_DAYS, type TrashEntry } from '@cmx/contracts';
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingState, notify, PageHeader, RotateCcw, SelectField, StatusChip, Trash2, todayIso, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';

const LABEL: Record<string, string> = { contact: 'Kontakt', article: 'Artikel', receipt: 'Beleg', project: 'Projekt', task: 'Aufgabe', ticket: 'Ticket', file: 'Datei', server: 'Server', instance: 'Instanz', inventory: 'Inventar', snippet: 'Snippet', sshkey: 'SSH-Key', device: 'Gerät', handover: 'Übergabe', bankaccount: 'Bankkonto', transaction: 'Transaktion', appointment: 'Termin', timeEntry: 'Zeiteintrag', workItem: 'Erfasster Artikel', meeting: 'Meeting' };

export function TrashPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value, status, error, reload } = useLoad<TrashEntry[]>(() => api.trash.list(), [api]);
  const [purge, setPurge] = useState<TrashEntry | null>(null);
  const [emptyAll, setEmptyAll] = useState(false);
  // G33: Filter nach Art
  const [kind, setKind] = useState<string | null>(null);
  const kinds = Array.from(new Set((value ?? []).map((t) => t.entity))).sort((a, b) => (LABEL[a] ?? a).localeCompare(LABEL[b] ?? b, 'de-CH'));
  const shown = (value ?? []).filter((t) => !kind || t.entity === kind);
  const today = todayIso();
  // Löschtag in der Ortszeit (purgeAt ist UTC; .slice(0, 10) lieferte kurz nach Mitternacht den Vortag)
  const purgeDay = (t: TrashEntry) => todayIso(new Date(t.purgeAt));
  const daysLeft = (t: TrashEntry) => Math.max(0, Math.round((Date.parse(purgeDay(t)) - Date.parse(today)) / 86_400_000));
  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      notify.success(ok);
      reload();
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    }
  };
  return (
    <div data-testid="page-trash">
      <PageHeader
        title={PAGE_TEXT.trash!.title}
        subtitle={PAGE_TEXT.trash!.subtitle}
        actions={
          value?.length && can('settings.manage') ? (
            <Button variant="danger-soft" icon={Trash2} onPress={() => setEmptyAll(true)} data-testid="trash-empty">
              Papierkorb leeren
            </Button>
          ) : null
        }
      />
      <p className="text-sm text-[var(--muted)] -mt-2 mb-4" data-testid="trash-retention">
        Gelöschte Einträge bleiben {TRASH_RETENTION_DAYS} Tage im Papierkorb und werden danach automatisch endgültig gelöscht.
      </p>
      {status === 'loading' ? <LoadingState /> : status === 'error' ? <ErrorState message={error} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        value.length === 0 ? (
          <div className="cmx-card">
            <EmptyState title="Der Papierkorb ist leer" icon={Trash2} />
          </div>
        ) : (
          <>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <SelectField
              aria-label="Art"
              className="w-56"
              value={kind ?? 'all'}
              onChange={(v) => setKind(!v || v === 'all' ? null : v)}
              options={[{ value: 'all', label: 'Alle Arten' }, ...kinds.map((k) => ({ value: k, label: `${LABEL[k] ?? k} (${value.filter((t) => t.entity === k).length})` }))]}
              data-testid="trash-kind"
            />
            <span className="text-sm text-[var(--muted)]" data-testid="trash-count">
              {shown.length === 1 ? '1 Eintrag' : `${shown.length} Einträge`}
            </span>
          </div>
          <div className="cmx-card cmx-table-scroll">
            <table className="cmx-table" aria-label="Papierkorb">
              <thead>
                <tr>
                  <th>Eintrag</th>
                  <th>Art</th>
                  <th>Gelöscht</th>
                  <th>Wird gelöscht am</th>
                  <th className="text-right">Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={`${t.entity}-${t.id}`} data-testid="trash-row">
                    <td className="cmx-primary-cell">{t.title}</td>
                    <td>{LABEL[t.entity] ?? t.entity}</td>
                    <td>{fmt.dateTime(t.deletedAt)}</td>
                    <td className="whitespace-nowrap" data-testid="trash-purge-at">
                      {fmt.date(purgeDay(t))}{' '}
                      {daysLeft(t) <= 7 ? <StatusChip tone="warning">{daysLeft(t) === 0 ? 'heute' : daysLeft(t) === 1 ? 'in 1 Tag' : `in ${daysLeft(t)} Tagen`}</StatusChip> : null}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <Button size="sm" icon={RotateCcw} onPress={() => void run(() => api.trash.restore(t.entity, t.id), 'Wiederhergestellt')} data-testid="trash-restore">
                        Wiederherstellen
                      </Button>{' '}
                      <Button size="sm" variant="danger-soft" icon={Trash2} isDisabled={!can('settings.manage')} onPress={() => setPurge(t)}>
                        Endgültig löschen
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )
      ) : null}
      <ConfirmDialog
        open={emptyAll}
        title="Papierkorb leeren?"
        message={<>Alle {value?.length ?? 0} Einträge werden unwiderruflich gelöscht, auch die gespeicherten Dateiinhalte. Einträge, die noch verwendet werden, bleiben liegen.</>}
        confirmLabel="Endgültig löschen"
        onClose={() => setEmptyAll(false)}
        onConfirm={() => {
          setEmptyAll(false);
          void (async () => {
            try {
              const r = await api.trash.empty();
              notify.success(`${r.purged} endgültig gelöscht`, r.skipped ? `${r.skipped} noch verwendet und daher behalten` : undefined);
              reload();
            } catch (e) {
              notify.error('Papierkorb nicht geleert', errorMessage(e));
            }
          })();
        }}
      />
      <ConfirmDialog
        open={!!purge}
        title="Endgültig löschen?"
        message={<>„{purge?.title}“ wird unwiderruflich gelöscht.</>}
        confirmLabel="Endgültig löschen"
        danger
        onClose={() => setPurge(null)}
        onConfirm={() => {
          const p = purge!;
          setPurge(null);
          void run(() => api.trash.purge(p.entity, p.id), 'Endgültig gelöscht');
        }}
      />
    </div>
  );
}
