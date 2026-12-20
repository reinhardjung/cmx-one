import { NOTIFY_EVENTS, NOTIFY_LEVEL_TEXT, NOTIFY_LEVELS, notifyRules, type MailSummary, type NotifyEvent, type NotifyLevel, type NotifyRule } from '@cmx/contracts';
import { BellRing, Button, Checkbox, IconButton, Mail, SelectField, Ticket, Timer, Siren, Volume2, X, notify } from '@cmx/core';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';
import { openWebmail } from '../app/nav';
import { navigate } from '../app/router';

/**
 * Signale (Entscheid 15.12.2026): je Ereignis – neue E-Mail, E-Mail von VIP, neues Ticket, Systemticket – ein Ton in
 * drei Stufen (leicht, mittel, hoch) und ein Hinweisfenster mit „Öffnen“ und „Ausblenden“. Ist der Tab im Hintergrund,
 * erscheint zusätzlich eine Desktop-Mitteilung (falls erlaubt). Die Töne erzeugt der Browser selbst (Web Audio),
 * es werden keine Tondateien geladen.
 */

/* ------------------------------------------------------------------------------- Töne */
let audio: AudioContext | null = null;
const ctx = () => {
  if (!audio) {
    const A = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!A) return null;
    audio = new A();
  }
  if (audio.state === 'suspended') void audio.resume();
  return audio;
};
// Browser erlauben Ton erst nach einer Bedienung: beim ersten Klick freischalten
if (typeof window !== 'undefined') {
  const unlock = () => (ctx(), window.removeEventListener('pointerdown', unlock), window.removeEventListener('keydown', unlock));
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
function tone(a: AudioContext, at: number, freq: number, dur: number, type: OscillatorType, vol: number) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}
/** leicht: ein sanfter Ton · mittel: zwei aufsteigende Töne · hoch: dreimal ein eindringlicher Doppelton */
export function playLevel(level: NotifyLevel) {
  if (level === 'off') return;
  const a = ctx();
  if (!a) return;
  const t = a.currentTime + 0.02;
  if (level === 'low') tone(a, t, 880, 0.35, 'sine', 0.12);
  else if (level === 'medium') {
    tone(a, t, 660, 0.22, 'triangle', 0.18);
    tone(a, t + 0.2, 990, 0.32, 'triangle', 0.18);
  } else {
    for (let i = 0; i < 3; i++) {
      tone(a, t + i * 0.42, 1175, 0.16, 'square', 0.09);
      tone(a, t + i * 0.42 + 0.18, 880, 0.16, 'square', 0.09);
    }
  }
}

/* ------------------------------------------------------------------------------- Hinweisfenster */
export interface Signal {
  key: string;
  event: NotifyEvent;
  title: string;
  body: string;
  open: () => void;
}
let stack: Signal[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const dismiss = (key: string) => ((stack = stack.filter((s) => s.key !== key)), emit());
const push = (s: Signal) => ((stack = [s, ...stack.filter((x) => x.key !== s.key)].slice(0, 5)), emit());

/** Gleiches Ereignis in mehreren CMX-Tabs nur einmal melden */
function claim(key: string): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem('cmx-signals') ?? '{}') as Record<string, number>;
    const now = Date.now();
    for (const [k, t] of Object.entries(raw)) if (now - t > 6 * 3600_000) delete raw[k];
    if (raw[key]) return false;
    raw[key] = now;
    localStorage.setItem('cmx-signals', JSON.stringify(raw));
  } catch {
    /* ohne Speicher: in jedem Tab melden */
  }
  return true;
}

function fire(s: Signal, rule: NotifyRule) {
  if (!claim(s.key)) return;
  playLevel(rule.sound);
  if (!rule.popup) return;
  push(s);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(s.title, { body: s.body, tag: s.key, requireInteraction: rule.sound === 'high' });
      n.onclick = () => (window.focus(), s.open(), dismiss(s.key), n.close());
    } catch {
      /* einige Browser erlauben Mitteilungen nur über einen Service Worker */
    }
  }
}

const ICON: Record<NotifyEvent, typeof Mail> = { 'mail.normal': Mail, 'mail.vip': Mail, 'ticket.user': Ticket, 'ticket.system': Siren, 'ticket.sla': Timer };
const TONE: Record<NotifyEvent, string> = {
  'mail.normal': 'border-[var(--border)]',
  'mail.vip': 'border-[var(--accent)]',
  'ticket.user': 'border-[var(--accent)]',
  'ticket.system': 'border-[var(--danger)]',
  'ticket.sla': 'border-[var(--warning)]',
};

function SignalStack() {
  const items = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => stack,
  );
  if (!items.length) return null;
  return (
    <div className="fixed bottom-16 right-4 z-[60] flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))]" role="region" aria-label="Hinweise" data-testid="signal-stack">
      {items.map((s) => {
        const Icon = ICON[s.event];
        return (
          <div key={s.key} role="alert" className={`cmx-card border-l-4 ${TONE[s.event]} p-3 shadow-lg flex gap-3 items-start`} data-testid="signal">
            <Icon size={18} className={s.event === 'ticket.system' ? 'text-[var(--danger)] mt-0.5' : 'text-[var(--accent)] mt-0.5'} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{NOTIFY_EVENTS.find((e) => e.key === s.event)?.label}</p>
              <p className="text-sm font-semibold truncate">{s.title}</p>
              {s.body ? <p className="text-xs text-[var(--muted)] line-clamp-2">{s.body}</p> : null}
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="primary" onPress={() => (s.open(), dismiss(s.key))} data-testid="signal-open">
                  Öffnen
                </Button>
                <Button size="sm" variant="ghost" onPress={() => dismiss(s.key)} data-testid="signal-dismiss">
                  Ausblenden
                </Button>
              </div>
            </div>
            <IconButton icon={X} label="Hinweis schliessen" size="sm" onPress={() => dismiss(s.key)} />
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------------- Beobachter */
const TICKET_EVERY = 30_000;
const MAIL_EVERY = 60_000;

/** In der Shell eingebunden: fragt Tickets und Postfach ab und meldet Neues gemäss den persönlichen Signal-Regeln */
export function SignalWatcher() {
  const { api, prefs } = useApp();
  const can = useCan();
  const rules = notifyRules(prefs.notify);
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const vipRef = useRef(new Set((prefs.vipMails ?? []).map((v) => v.address)));
  vipRef.current = new Set((prefs.vipMails ?? []).map((v) => v.address));
  const ticketsOn = can('tickets.read');
  const anyMail = rules['mail.normal'].sound !== 'off' || rules['mail.normal'].popup || rules['mail.vip'].sound !== 'off' || rules['mail.vip'].popup;
  const anyTicket = ticketsOn && (rules['ticket.user'].sound !== 'off' || rules['ticket.user'].popup || rules['ticket.system'].sound !== 'off' || rules['ticket.system'].popup);

  useEffect(() => {
    if (!anyTicket) return;
    let since = new Date().toISOString();
    let stop = false;
    const tick = async () => {
      try {
        const list = await api.notifications.tickets(since);
        for (const t of list) {
          if (t.createdAt > since) since = t.createdAt;
          const ev: NotifyEvent = t.system ? 'ticket.system' : 'ticket.user';
          fire({ key: `ticket:${t.id}`, event: ev, title: `${t.number ? `${t.number} · ` : ''}${t.subject.replace(/^\[System\]\s*/, '')}`, body: t.priority === 'urgent' || t.priority === 'high' ? `Priorität ${t.priority === 'urgent' ? 'dringend' : 'hoch'}` : '', open: () => navigate(`#/tickets/${t.id}?module=tickets`) }, rulesRef.current[ev]);
        }
      } catch {
        /* nächster Versuch beim nächsten Takt */
      }
    };
    const t = setInterval(() => !stop && void tick(), TICKET_EVERY);
    return () => ((stop = true), clearInterval(t));
  }, [api, anyTicket]);

  // SLA-Fristen (20.12.2026): eigene Mitteilungen „bald fällig“ (75 %) und „überschritten“
  const anySla = ticketsOn && (rules['ticket.sla'].sound !== 'off' || rules['ticket.sla'].popup);
  useEffect(() => {
    if (!anySla) return;
    let since = new Date().toISOString();
    let stop = false;
    const tick = async () => {
      try {
        const list = await api.notifications.sla(since);
        for (const n of list) {
          if (n.createdAt > since) since = n.createdAt;
          fire({ key: `sla:${n.id}`, event: 'ticket.sla', title: n.title, body: n.body, open: () => navigate(`#/tickets/${n.ticketId}?module=tickets`) }, rulesRef.current['ticket.sla']);
        }
      } catch {
        /* nächster Versuch beim nächsten Takt */
      }
    };
    const t = setInterval(() => !stop && void tick(), TICKET_EVERY);
    return () => ((stop = true), clearInterval(t));
  }, [api, anySla]);

  useEffect(() => {
    if (!anyMail) return;
    let known: Set<number> | null = null;
    let stop = false;
    const tick = async () => {
      try {
        const o = await api.mailbox.overview();
        if (!o.configured || o.error) return;
        const fresh: MailSummary[] = [...o.unreadItems, ...o.vip.flatMap((v) => v.items.filter((m) => !m.seen))];
        const ids = new Set(fresh.map((m) => m.uid));
        // erster Abruf: Bestand merken, nichts melden
        if (known) {
          const done = new Set<number>();
          for (const m of fresh) {
            if (known.has(m.uid) || done.has(m.uid)) continue;
            done.add(m.uid);
            const ev: NotifyEvent = vipRef.current.has(m.fromAddress) ? 'mail.vip' : 'mail.normal';
            fire({ key: `mail:${o.address}:${m.uid}`, event: ev, title: m.contactName || m.fromName || m.fromAddress, body: m.subject, open: () => openWebmail() }, rulesRef.current[ev]);
          }
        }
        known = new Set([...(known ?? []), ...ids]);
      } catch {
        /* Postfach später wieder */
      }
    };
    void tick();
    const t = setInterval(() => !stop && !document.hidden && void tick(), MAIL_EVERY);
    // im Hintergrund seltener, aber weiter (damit Ton und Desktop-Mitteilung kommen)
    const bg = setInterval(() => !stop && document.hidden && void tick(), MAIL_EVERY * 2);
    return () => ((stop = true), clearInterval(t), clearInterval(bg));
  }, [api, anyMail]);

  return <SignalStack />;
}

/* ------------------------------------------------------------------------------- Einstellungen */
export function SignalSettingsPanel() {
  const { prefs, updatePrefs } = useApp();
  const [rules, setRules] = useState<Record<NotifyEvent, NotifyRule>>(() => notifyRules(prefs.notify));
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const save = async (next: Record<NotifyEvent, NotifyRule>) => {
    setRules(next);
    try {
      await updatePrefs({ notify: next });
    } catch (e) {
      notify.error('Signale nicht gespeichert', errorMessage(e));
    }
  };
  const levelOptions = NOTIFY_LEVELS.map((l) => ({ value: l, label: NOTIFY_LEVEL_TEXT[l] }));
  return (
    <div className="space-y-4" data-testid="signal-settings">
      <p className="text-sm text-[var(--muted)]">
        Je Ereignis ein Ton in drei Stufen und ein Hinweisfenster mit „Öffnen“ und „Ausblenden“. Gilt nur für dich, in diesem und allen anderen Browsern, in denen CMX offen ist.
      </p>
      <div className="divide-y divide-[var(--separator)]">
        {NOTIFY_EVENTS.map((e) => {
          const r = rules[e.key];
          return (
            <div key={e.key} className="py-3 grid gap-3 sm:grid-cols-[1fr_170px_auto_auto] items-center" data-testid={`signal-${e.key}`}>
              <div className="min-w-0">
                <p className="text-sm font-medium">{e.label}</p>
                <p className="text-xs text-[var(--muted)]">{e.hint}</p>
              </div>
              <SelectField label="Ton" value={r.sound} options={levelOptions} required onChange={(v) => v && void save({ ...rules, [e.key]: { ...r, sound: v } })} />
              <IconButton icon={Volume2} label={`Ton „${NOTIFY_LEVEL_TEXT[r.sound]}“ anhören`} isDisabled={r.sound === 'off'} onPress={() => playLevel(r.sound)} />
              <Checkbox label="Hinweisfenster" checked={r.popup} onChange={(v) => void save({ ...rules, [e.key]: { ...r, popup: v } })} />
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
        <BellRing size={16} className="text-[var(--muted)]" aria-hidden />
        <span className="text-sm">
          Desktop-Mitteilungen, wenn CMX im Hintergrund ist:{' '}
          <strong>{perm === 'granted' ? 'erlaubt' : perm === 'denied' ? 'im Browser blockiert' : perm === 'unsupported' ? 'vom Browser nicht unterstützt' : 'noch nicht erlaubt'}</strong>
        </span>
        {perm === 'default' ? (
          <Button size="sm" variant="outline" onPress={() => void Notification.requestPermission().then(setPerm)} data-testid="signal-permission">
            Erlauben
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onPress={() => fire({ key: `test:${Date.now()}`, event: 'ticket.system', title: 'Testhinweis', body: 'So erscheint ein Hinweis. „Öffnen“ führt direkt zum Eintrag.', open: () => undefined }, { sound: rules['ticket.system'].sound, popup: true })}
          data-testid="signal-test"
        >
          Test-Hinweis zeigen
        </Button>
      </div>
      <p className="text-xs text-[var(--muted)]">Töne spielt der Browser erst ab, nachdem du einmal irgendwo in CMX geklickt hast. Tickets werden alle 30 Sekunden geprüft, das Postfach jede Minute.</p>
    </div>
  );
}
