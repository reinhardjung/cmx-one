import { contactListName, type Contact } from '@cmx/contracts';
import { Button, ErrorState, LoadingState, PageHeader, SimulatedBadge, Video, VideoOff, notify } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';

/**
 * R16: Vom Kontakt gestartete Videokonferenz. Die eigentliche Konferenzsoftware ist noch nicht festgelegt (simuliert).
 * Beim Beenden: Rückkehr zum Ausgangskontakt und nicht verrechenbare Tätigkeit „Videokonferenz“ mit Datum, Uhrzeit, Dauer.
 */
export function MeetingCall() {
  const { api } = useApp();
  const route = useRoute();
  const contactId = route.params.get('contact') ?? '';
  const ret = route.params.get('return') ?? 'contacts';
  const retModule = route.params.get('returnModule') ?? 'start';
  const { value, status, error, reload } = useLoad<Contact>(() => api.contacts.get(contactId), [contactId]);
  const startedAt = useRef(new Date());
  const [elapsed, setElapsed] = useState(0);
  const [ending, setEnding] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current.getTime()) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  if (!contactId) return <ErrorState title="Kein Kontakt angegeben" message="Eine Videokonferenz wird aus einem Kontakt gestartet." />;
  if (status === 'loading') return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  const end = async () => {
    setEnding(true);
    try {
      const minutes = Math.max(1, Math.round(elapsed / 60));
      await api.contacts.recordVideoConference(contactId, startedAt.current.toISOString(), minutes);
      notify.success('Videokonferenz beendet', `Tätigkeit (${minutes} min, nicht verrechenbar) wurde erfasst.`);
      navigate(href(ret, retModule));
    } catch (e) {
      notify.error('Tätigkeit konnte nicht erfasst werden', errorMessage(e));
      setEnding(false);
    }
  };
  return (
    <div data-testid="page-meeting-call">
      <PageHeader title="Videokonferenz" subtitle={`Mit ${contactListName(value)}`} badge={<SimulatedBadge>Simulierte Konferenz</SimulatedBadge>} />
      <div className="cmx-card p-6 grid place-items-center text-center min-h-80">
        <div>
          <div className="size-20 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center mx-auto">
            <Video size={36} aria-hidden />
          </div>
          <p className="mt-4 text-3xl font-semibold tabular-nums" aria-live="off" data-testid="call-timer">
            {mm}:{ss}
          </p>
          <p className="text-sm text-[var(--muted)] mt-1">Die Konferenzlösung wird in Phase 6 angebunden.</p>
          <Button variant="danger" icon={VideoOff} className="mt-6" onPress={end} isPending={ending} data-testid="end-call">
            Konferenz beenden
          </Button>
        </div>
      </div>
    </div>
  );
}
