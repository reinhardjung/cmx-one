import { MEETING_IFRAME_ALLOW, type Meeting, type MeetingConfig, type Note } from '@cmx/contracts';
import { Button, Clock, Copy, ErrorState, ExternalLink, LoadingState, Mail, notify, PageHeader, SectionCard, SimulatedBadge, Video, VideoOff } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, parseHash, previousRoute, useRoute } from '../../app/router';
import { copyInvite, InviteDialog, ParticipantsCard, useMeetingConfig } from './Meetings';
import { NotesCard } from '../shared/NotesCard';

/**
 * G30 / R16: laufende Videokonferenz. MiroTalk-Raum eingebettet (Installation CMX_MEET_URL), daneben Zeit,
 * Teilnehmende, Notiz und Einladen. Beim Beenden: Tätigkeit „Videokonferenz“ mit Dauer und Notiz bei allen
 * beteiligten Kontakten, danach zurück zum Ausgangspunkt.
 */
export function MeetingCall() {
  const { api } = useApp();
  const route = useRoute();
  const id = route.params.get('id') ?? '';
  const legacyContact = route.params.get('contact') ?? '';
  const ret = route.params.get('return');
  const retModule = route.params.get('returnModule') ?? 'start';
  const mod = route.params.get('module') ?? 'meeting';
  // Ausgangspunkt ohne ausdrückliches ?return=: die Seite, von der aus das Meeting aufgerufen wurde (Liste, Editor,
  // Dashboard …). Beim Öffnen festgehalten; nach Neuladen leer → wie bisher die Detailseite des Meetings (18.12.2026).
  const [cameFrom] = useState(() => {
    const prev = previousRoute();
    return prev && !parseHash(prev).segments.includes('meeting-call') ? prev : '';
  });
  const cfg = useMeetingConfig();
  const [m, setM] = useState<Meeting | null>(null);
  const [joinUrl, setJoinUrl] = useState('');
  const [error, setError] = useState('');

  // ältere Lesezeichen/Aufrufe mit ?contact=… → Konferenz anlegen und starten
  useEffect(() => {
    if (id || !legacyContact) return;
    (async () => {
      const c = await api.contacts.get(legacyContact);
      const created = await api.meetings.save(null, { title: `Meeting mit ${[c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName}`, plannedAt: null, contactIds: [c.id], notes: [] });
      await api.meetings.start(created.id);
      navigate(href('meeting-call', mod, { id: created.id, ...(ret ? { return: ret, returnModule: retModule } : {}) }), { replace: true });
    })().catch((e) => setError(errorMessage(e)));
  }, [api, id, legacyContact, mod, ret, retModule]);

  useEffect(() => {
    if (!id) return;
    api.meetings.get(id).then(
      (x) => {
        if (x.state === 'ended') return navigate(href(`meetings/${x.id}`, mod), { replace: true });
        setM(x);
      },
      (e) => setError(errorMessage(e)),
    );
  }, [api, id, mod]);
  useEffect(() => {
    if (!m || !cfg?.configured) return;
    api.meetings.joinUrl(m.id).then(
      (r) => setJoinUrl(r.url),
      (e) => {
        setJoinUrl('');
        notify.error('Raum nicht geöffnet', errorMessage(e));
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, m?.id, cfg?.configured]);

  if (error) return <ErrorState title="Meeting nicht verfügbar" message={error} />;
  if (!id && !legacyContact) return <ErrorState title="Kein Meeting angegeben" message="Ein Meeting wird aus einem Kontakt oder unter Meeting → Meetings gestartet." />;
  if (!m || !cfg) return <LoadingState />;
  return <Call meeting={m} cfg={cfg} joinUrl={joinUrl} mod={mod} onChange={setM} done={() => navigate(ret ? href(ret, retModule) : cameFrom || href(`meetings/${m.id}`, mod))} />;
}

/** Pause zwischen Verlassen des einen und Betreten des anderen Raums (MiroTalk gibt den Namen erst dann frei) */
const MOVE_DELAY_MS = 1500;

function Call({ meeting: m, cfg, joinUrl, onChange, done, mod }: { meeting: Meeting; cfg: MeetingConfig; joinUrl: string; onChange: (m: Meeting) => void; done: () => void; mod: string }) {
  const { api } = useApp();
  const can = useCan();
  const ro = !can('contacts.write');
  const [notes, setNotes] = useState(m.notes);
  const [elapsed, setElapsed] = useState(0);
  const [ending, setEnding] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const latest = useRef(m);
  latest.current = m;
  useEffect(() => {
    const started = new Date(m.startedAt ?? Date.now()).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [m.startedAt]);
  const hh = Math.floor(elapsed / 3600);
  const mm = String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  // Speichervorgänge nacheinander (Notiz beim Verlassen des Felds, Teilnehmende, Beenden) – nie mit veralteter Version
  const queue = useRef<Promise<void>>(Promise.resolve());
  const persist = (patch: Partial<Pick<Meeting, 'contactIds' | 'notes'>>) => {
    queue.current = queue.current.then(async () => {
      const cur = latest.current;
      try {
        const saved = await api.meetings.save(cur.id, { title: cur.title, plannedAt: cur.plannedAt, contactIds: patch.contactIds ?? cur.contactIds, notes: patch.notes }, cur.version);
        latest.current = saved;
        onChange(saved);
      } catch (e) {
        notify.error('Nicht gespeichert', errorMessage(e));
      }
    });
    return queue.current;
  };
  // Notizen speichern: beim Hinzufügen/Entfernen sofort, Texte beim Verlassen des Felds
  const saveNotes = (next: Note[]) => {
    const key = (ns: Note[]) => JSON.stringify(ns.map((n) => [n.id, n.subjectId, n.date, n.time, n.text]));
    if (key(next) !== key(latest.current.notes)) void persist({ notes: next });
  };
  const changeNotes = (next: Note[]) => {
    setNotes(next);
    if (next.length < notes.length) saveNotes(next);
  };
  const end = async () => {
    setEnding(true);
    try {
      await queue.current;
      const ended = await api.meetings.end(m.id, notes, latest.current.version);
      const n = ended.contactIds.length;
      notify.success('Meeting beendet', n ? `Tätigkeit (${ended.durationMinutes} min, nicht verrechenbar) bei ${n} Kontakt${n === 1 ? '' : 'en'} erfasst.` : `${ended.durationMinutes} min – ohne Kontakt wurde keine Tätigkeit erfasst.`);
      done();
    } catch (e) {
      notify.error('Meeting nicht beendet', errorMessage(e));
      setEnding(false);
    }
  };

  // „Verlassen“ im MiroTalk-Raum (eingebettet oder im eigenen Fenster): MiroTalk fragt per postMessage nach einer
  // Weiterleitung. CMX bestätigt (sonst lädt MiroTalk /newroom), beendet die Konferenz und kehrt zum Ausgangspunkt zurück.
  const finish = useRef({ end, done, ro });
  finish.current = { end, done, ro };
  const handled = useRef(false);
  useEffect(() => {
    if (!joinUrl) return;
    let origin = '';
    try {
      origin = new URL(joinUrl).origin;
    } catch {
      return;
    }
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== origin || !ev.source) return;
      const d = ev.data as { type?: unknown; id?: unknown } | null;
      if (!d || d.type !== 'mirotalk:redirect' || typeof d.id !== 'string' || d.id.length > 100) return;
      (ev.source as Window).postMessage({ type: 'mirotalk:redirect-ack', id: d.id }, origin);
      if (handled.current) return;
      handled.current = true;
      if (finish.current.ro) finish.current.done();
      else void finish.current.end();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [joinUrl]);
  const windowUrl = joinUrl ? `${joinUrl}${joinUrl.includes('?') ? '&' : '?'}mirotalk_widget=1` : '';

  // „In neuem Fenster“ zieht die Konferenz um – derselbe Teilnehmer, kein zweiter (15.12.2026). MiroTalk lässt einen
  // Namen nur einmal pro Raum zu; daher zuerst den eingebetteten Raum verlassen (iframe entfernen) und das Fenster
  // erst nach kurzer Pause in den Raum schicken. Das Fenster wird sofort beim Klick geöffnet (sonst Popup-Sperre).
  const [popout, setPopout] = useState<Window | null>(null);
  const openWindow = () => {
    const w = window.open('about:blank', `cmx-meeting-${m.id}`);
    if (!w) {
      notify.error('Fenster nicht geöffnet', 'Der Browser hat das neue Fenster blockiert. Bitte Popups für CMX One erlauben.');
      return;
    }
    setPopout(w);
    setTimeout(() => {
      if (!w.closed) w.location.href = windowUrl;
    }, MOVE_DELAY_MS);
  };
  // Fenster von Hand geschlossen → Konferenz wieder hier eingebettet (ausser „Verlassen“ hat sie gerade beendet)
  useEffect(() => {
    if (!popout) return;
    const t = setInterval(() => {
      if (popout.closed && !handled.current) setPopout(null);
    }, 1000);
    return () => clearInterval(t);
  }, [popout]);
  const takeBack = () => {
    if (popout && !popout.closed) popout.close();
    // Raum erst wieder betreten, wenn das Fenster ihn verlassen hat
    setTimeout(() => setPopout(null), MOVE_DELAY_MS);
  };

  return (
    <div data-testid="page-meeting-call">
      <PageHeader title="Meeting" onTitle={() => navigate(href('meetings', mod))} subtitle={m.title} badge={cfg.simulated ? <SimulatedBadge>Simulierte Konferenz</SimulatedBadge> : undefined} />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px] items-start">
        <div className="space-y-4 min-w-0">
        <div className="cmx-card overflow-hidden min-w-0" data-testid="meeting-room">
          {cfg.simulated ? (
            <div className="grid place-items-center text-center min-h-[60vh] p-6">
              <div>
                <div className="size-20 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center mx-auto">
                  <Video size={36} aria-hidden />
                </div>
                <p className="mt-4 font-semibold">Simulierter Raum</p>
                <p className="text-sm text-[var(--muted)] mt-1">In der Frontend Edition wird MiroTalk nicht geladen.</p>
              </div>
            </div>
          ) : !cfg.configured ? (
            <div className="grid place-items-center text-center min-h-[40vh] p-6" data-testid="meeting-not-configured">
              <div className="max-w-md">
                <VideoOff size={32} className="mx-auto text-[var(--muted)]" aria-hidden />
                <p className="mt-3 font-semibold">MiroTalk ist nicht eingerichtet</p>
                <p className="text-sm text-[var(--muted)] mt-1">Die Administration hinterlegt die Adresse der MiroTalk-Instanz (CMX_MEET_URL). Zeit, Teilnehmende und Notiz werden trotzdem erfasst.</p>
              </div>
            </div>
          ) : joinUrl && popout ? (
            <div className="grid place-items-center text-center min-h-[40vh] p-6" data-testid="meeting-popped-out">
              <div className="max-w-md">
                <ExternalLink size={32} className="mx-auto text-[var(--muted)]" aria-hidden />
                <p className="mt-3 font-semibold">Das Meeting läuft im eigenen Fenster</p>
                <p className="text-sm text-[var(--muted)] mt-1">Zeit, Teilnehmende und Notiz bleiben hier.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button size="sm" icon={ExternalLink} onPress={() => popout.closed ? openWindow() : popout.focus()} data-testid="meeting-focus-window">
                    Zum Fenster
                  </Button>
                  <Button size="sm" icon={Video} onPress={takeBack} data-testid="meeting-take-back">
                    Hier weiterführen
                  </Button>
                </div>
              </div>
            </div>
          ) : joinUrl ? (
            <iframe title="MiroTalk-Raum" src={joinUrl} allow={MEETING_IFRAME_ALLOW} referrerPolicy="no-referrer" className="block w-full h-[70vh] min-h-96 border-0 bg-black" data-testid="meeting-iframe" />
          ) : (
            <LoadingState />
          )}
        </div>
          <div onBlur={() => saveNotes(notes)}>
            <NotesCard notes={notes} onChange={changeNotes} disabled={ro} origin={`Meeting „${m.title}“`} contactId={m.contactIds[0] ?? null} />
          </div>
        </div>
        <div className="space-y-4">
          <SectionCard title="Zeit" icon={Clock}>
            <p className="text-3xl font-semibold tabular-nums" aria-live="off" data-testid="call-timer">
              {hh ? `${hh}:` : ''}
              {mm}:{ss}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {!ro ? (
                <Button variant="danger" icon={VideoOff} onPress={() => void end()} isPending={ending} data-testid="end-call">
                  Konferenz beenden
                </Button>
              ) : null}
              {joinUrl && !popout ? (
                // Fenster mit opener: MiroTalk meldet das Verlassen an dieses Fenster (mirotalk_widget=1) und schliesst sich danach
                <a
                  className="inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline self-center"
                  href={windowUrl}
                  onClick={(e) => {
                    e.preventDefault();
                    openWindow();
                  }}
                  data-testid="meeting-open-window"
                >
                  In neuem Fenster <ExternalLink size={14} aria-hidden />
                </a>
              ) : null}
            </div>
          </SectionCard>
          <ParticipantsCard ids={m.contactIds} onChange={(contactIds) => void persist({ contactIds })} disabled={ro} />
          <SectionCard title="Gäste einladen" icon={Mail}>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={Copy} onPress={() => void copyInvite(m.inviteUrl)} isDisabled={!m.inviteUrl} data-testid="meeting-copy">
                Link kopieren
              </Button>
              <Button size="sm" icon={Mail} onPress={() => setInviteOpen(true)} isDisabled={!cfg.configured || ro} data-testid="meeting-invite">
                Per E-Mail
              </Button>
            </div>
            {m.invites.length ? <p className="mt-2 text-xs text-[var(--muted)]">{m.invites.filter((i) => i.state === 'sent').length} Einladung(en) versandt</p> : null}
          </SectionCard>
        </div>
      </div>
      <InviteDialog meeting={m} open={inviteOpen} onClose={() => setInviteOpen(false)} onSent={onChange} />
    </div>
  );
}
