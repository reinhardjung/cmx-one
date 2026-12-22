import { PRIORITY_TEXT, type EmployeeInfo, type Id, type Priority, type TicketPrep, type TicketPrepPart } from '@cmx/contracts';
import { Button, Check, ChevronDown, ChevronRight, IconButton, notify, Pencil, RefreshCw, SectionCard } from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href } from '../../app/router';
import { EMPLOYEE_ICON, useEmployee } from './avatar';
import { whenText } from './when';

const POLL_MS = 3000;

/** Vorschlag zum Ticket; `prep` ist undefined, solange geladen wird, und null, wenn es keinen gibt (dann gilt die bisherige KI-Auswertung) */
export function useTicketPrep(ticketId: Id | undefined, version: number | undefined) {
  const { api } = useApp();
  const who = useEmployee();
  const on = !!who?.enabled && who.tickets;
  const [prep, setPrep] = useState<TicketPrep | null | undefined>(undefined);
  const alive = useRef(0);
  useEffect(() => {
    const run = ++alive.current;
    if (!who || !ticketId) return;
    if (!on) return setPrep(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api.employee.ticket(ticketId).then(
        (p) => {
          if (run !== alive.current) return;
          setPrep(p);
          if (p && p.state !== 'done') timer = setTimeout(() => void load(), POLL_MS);
        },
        () => run === alive.current && setPrep(null),
      );
    void load();
    return () => {
      alive.current++;
      clearTimeout(timer);
    };
  }, [api, who, on, ticketId, version, prep?.state === 'done']);
  return { who, prep, setPrep };
}

/**
 * „Von Cemi vorbereitet“ (Regel 117): Vorschläge für die zuständige Person. „Übernehmen“ füllt nur das Feld im Editor,
 * „Ins Antwortfeld“ nur den Text der Antwort; gespeichert und gesendet wird von Hand.
 */
export function EmployeeCard({ who, prep, setPrep, contactId, priority, canEdit, canReply, onContact, onPriority, onReply }: { who: EmployeeInfo; prep: TicketPrep; setPrep: (p: TicketPrep) => void; contactId: Id | null; priority: Priority; canEdit: boolean; canReply: boolean; onContact: (id: Id) => void; onPriority: (p: Priority) => void; onReply: (text: string) => void }) {
  const { api } = useApp();
  const [busy, setBusy] = useState(false);
  const [sources, setSources] = useState(false);
  const working = prep.state !== 'done';
  const take = (part: TicketPrepPart, fill: () => void) => {
    fill();
    // nur für die Auswertung im Menü KI; schlägt es fehl, ist der Text trotzdem übernommen
    api.employee.used(prep.ticketId, part).then(setPrep, () => undefined);
  };
  const again = async () => {
    setBusy(true);
    try {
      setPrep(await api.employee.prepare(prep.ticketId));
    } catch (e) {
      notify.error('Nicht neu ausgewertet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const done = (
    <span className="inline-flex items-center gap-1 text-xs text-[var(--success)]">
      <Check size={14} aria-hidden />
      Übernommen
    </span>
  );
  const row = (part: TicketPrepPart, label: string, value: string, reason: string, taken: boolean, fill: () => void): ReactNode => (
    <div className="flex items-center gap-2 py-2 border-b border-[var(--separator)]" data-testid={`prep-${part}`}>
      <span className="flex-1 min-w-0">
        <span className="block text-xs text-[var(--muted)]">{label}</span>
        <strong className="block font-semibold">{value}</strong>
        <span className="block text-xs text-[var(--muted)]">{reason}</span>
      </span>
      {taken ? (
        done
      ) : canEdit ? (
        <Button size="sm" onPress={() => take(part, fill)} aria-label={`${label} übernehmen`}>
          Übernehmen
        </Button>
      ) : null}
    </div>
  );
  const c = prep.contact && (!contactId || contactId === prep.contact.id) ? prep.contact : null;
  const p = prep.priority && (prep.priority.value !== priority || prep.used.includes('priority')) ? prep.priority : null;
  const empty = !working && !prep.summary && !c && !p && !prep.reply && !prep.knowledge;
  return (
    <SectionCard title={`Von ${who.name} vorbereitet`} icon={EMPLOYEE_ICON[who.avatar]} actions={<IconButton icon={RefreshCw} label="Neu auswerten" size="sm" onPress={() => void again()} isDisabled={busy || working} data-testid="prep-again" />}>
      <div className="text-sm" data-testid="prep-card" data-state={prep.state}>
        <p className="text-xs text-[var(--muted)] -mt-1 mb-2">KI-Vorschlag{prep.preparedAt ? ` · ${whenText(prep.preparedAt)}` : ''} · nur für dich sichtbar</p>
        {prep.summary ? <p data-testid="prep-summary">{prep.summary}</p> : null}
        {working ? (
          <p role="status" className="text-[var(--muted)]" data-testid="prep-working">
            {who.name} arbeitet noch daran …
          </p>
        ) : null}
        {empty ? <p className="text-[var(--muted)]">Dazu gibt es keinen Vorschlag.</p> : null}
        {c || p ? (
          <div className="mt-2 border-t border-[var(--separator)]">
            {c ? row('contact', 'Kunde', c.name, c.reason, contactId === c.id, () => onContact(c.id)) : null}
            {p ? row('priority', 'Priorität', PRIORITY_TEXT[p.value], p.reason, p.value === priority, () => onPriority(p.value)) : null}
          </div>
        ) : null}
        {prep.reply ? (
          <>
            <p className="mt-3 text-xs text-[var(--muted)]">Antwortentwurf</p>
            <div className="mt-1 rounded-lg bg-[var(--surface-secondary)] p-3 text-[13px]">
              <div className="line-clamp-5" data-testid="prep-reply-text">
                {prep.reply.replace(/\n+/g, ' ')}
              </div>
            </div>
          </>
        ) : null}
        {prep.knowledge ? (
          <p className="mt-1.5 text-xs text-[var(--muted)]" data-testid="prep-knowledge">
            {prep.reply ? 'Aus Wissen: ' : 'Passt aus Wissen: '}
            <a className="text-[var(--accent)] hover:underline" href={href(`knowledge/${prep.knowledge.id}`, 'tickets')}>
              {prep.knowledge.title}
            </a>
          </p>
        ) : null}
        {prep.reply && canReply ? (
          <div className="mt-3">
            {prep.used.includes('reply') ? (
              done
            ) : (
              <Button variant="primary" size="sm" icon={Pencil} onPress={() => take('reply', () => onReply(prep.reply!))} data-testid="prep-reply">
                Ins Antwortfeld
              </Button>
            )}
          </div>
        ) : null}
        {prep.error && !working ? (
          <p className="mt-2 text-xs text-[var(--muted)]" data-testid="prep-error">
            {prep.error}
          </p>
        ) : null}
        {prep.facts.length ? (
          <div className="mt-3">
            <button type="button" className="inline-flex items-center gap-1 text-[var(--accent)]" onClick={() => setSources((v) => !v)} aria-expanded={sources} data-testid="prep-sources-toggle">
              {sources ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              Quelleninformationen ({prep.facts.length})
            </button>
            {sources ? (
              <ul className="mt-2 space-y-2" data-testid="prep-sources">
                {prep.facts.map((f) => (
                  <li key={f.ref} className="rounded-md bg-[var(--cmx-icon-tile)] p-2">
                    <p className="font-medium">
                      {f.kind}: {f.title}
                    </p>
                    {f.detail ? <p className="whitespace-pre-line text-[var(--muted)] mt-1">{f.detail}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {prep.skipped ? <p className="mt-1 text-xs text-[var(--muted)]">{prep.skipped} Quelle(n) mit Zugangsdaten wurden der KI nicht vorgelegt.</p> : null}
      </div>
    </SectionCard>
  );
}
