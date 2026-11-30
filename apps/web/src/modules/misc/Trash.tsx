import type { TrashEntry } from '@cmx/contracts';
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingState, notify, PageHeader, RotateCcw, Trash2, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';

const LABEL: Record<string, string> = { contact: 'Kontakt', article: 'Artikel', receipt: 'Beleg', project: 'Projekt', task: 'Aufgabe', ticket: 'Ticket', file: 'Datei', server: 'Server', instance: 'Instanz', inventory: 'Inventar', snippet: 'Snippet', sshkey: 'SSH-Schlüssel', device: 'Gerät', handover: 'Übergabe', bankaccount: 'Bankkonto', transaction: 'Transaktion' };

export function TrashPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value, status, error, reload } = useLoad<TrashEntry[]>(() => api.trash.list(), [api]);
  const [purge, setPurge] = useState<TrashEntry | null>(null);
  const [emptyAll, setEmptyAll] = useState(false);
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
      {status === 'loading' ? <LoadingState /> : status === 'error' ? <ErrorState message={error} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        value.length === 0 ? (
          <div className="cmx-card">
            <EmptyState title="Der Papierkorb ist leer" icon={Trash2} />
          </div>
        ) : (
          <div className="cmx-card overflow-x-auto">
            <table className="cmx-table" aria-label="Papierkorb">
              <thead>
                <tr>
                  <th>Eintrag</th>
                  <th>Typ</th>
                  <th>Gelöscht</th>
                  <th className="text-right">Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {value.map((t) => (
                  <tr key={`${t.entity}-${t.id}`} data-testid="trash-row">
                    <td className="cmx-primary-cell">{t.title}</td>
                    <td>{LABEL[t.entity] ?? t.entity}</td>
                    <td>{fmt.dateTime(t.deletedAt)}</td>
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
