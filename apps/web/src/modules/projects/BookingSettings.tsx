import { ApiError, BOOKING_CALENDARS_MAX, BOOKING_LEAD_HOURS, surchargeText, type BookingHours, type BookingPerson, type BookingSettings } from '@cmx/contracts';
import { Button, CalendarDays, Checkbox, IconButton, notify, Plus, SelectField, TextField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useLiveErrors } from '../../app/live-errors';

/**
 * Einstellungen → Kalender: wann Kunden bei mir Termine buchen können (1.1.2027, Reiny, Regel 190). Persönlich je Benutzer.
 * Weitere Kalender (z. B. der private) blockieren Zeiten; gespeichert werden davon nur Beginn und Ende.
 */
const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const leadText = (h: number) => (h >= 48 ? `${h / 24} Tage vorher` : h === 24 ? '1 Tag vorher' : `${h} Stunden vorher`);
interface Draft {
  enabled: boolean;
  leadHours: number;
  hours: BookingHours[];
  calendars: { id: string | null; label: string; url?: string; host: string; lastSuccessAt: string | null; error: string | null }[];
}
const draftOf = (s: BookingSettings): Draft => ({ enabled: s.enabled, leadHours: s.leadHours, hours: s.hours, calendars: s.calendars.map((c) => ({ ...c })) });

export function BookingSettingsPanel() {
  const { api } = useApp();
  const write = useCan()('tasks.write');
  const fmt = useFormat();
  const [saved, setSaved] = useState<Draft | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { d });
  useEffect(() => {
    let live = true;
    api.booking.settings().then(
      (s) => live && (setSaved(draftOf(s)), setD(draftOf(s))),
      (e) => notify.error('Buchbare Zeiten nicht geladen', errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (!d || !saved) return null;
  const fe = (field: string) => (err instanceof ApiError ? err.fieldErrors.find((f) => f.field === field)?.message : undefined);
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const ofDay = (day: number) => d.hours.filter((h) => h.day === day);
  const setDay = (day: number, list: BookingHours[]) => set({ hours: [...d.hours.filter((h) => h.day !== day), ...list].sort((a, b) => a.day - b.day) });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = draftOf(await api.booking.save({ enabled: d.enabled, leadHours: d.leadHours, hours: d.hours, calendars: d.calendars.map((c) => ({ id: c.id, label: c.label, ...(c.url !== undefined ? { url: c.url } : {}) })) }));
      setSaved(s);
      setD(s);
      notify.success('Buchbare Zeiten gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const ro = !write;
  return (
    <section className="space-y-3" data-testid="booking-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <CalendarDays size={18} className="text-[var(--accent)]" aria-hidden /> Terminbuchung
      </h3>
      <Checkbox label="Kunden können bei mir Termine buchen" checked={d.enabled} onChange={(enabled) => set({ enabled })} isDisabled={ro} data-testid="booking-enabled" />
      {d.enabled ? (
        <>
          <p className="text-sm text-[var(--muted)]">Kunden sehen nur freie Zeiten. Deine Termine, Meetings und Serientermine zählen als belegt, Feiertage sind zu. Wofür man buchen kann, legst du im Artikel fest (nur Dienstleistungen).</p>
          <div className="space-y-2" role="group" aria-label="Buchbare Zeiten">
            {DAYS.map((name, i) => {
              const day = i + 1;
              const list = ofDay(day);
              return (
                <div key={day} className="flex flex-wrap items-center gap-x-3 gap-y-2 min-h-10" data-testid={`booking-day-${day}`}>
                  <span className="w-32 shrink-0">
                    <Checkbox label={name} checked={list.length > 0} onChange={(v) => setDay(day, v ? [{ day, start: '09:00', end: '12:00' }, { day, start: '13:30', end: '17:00' }] : [])} isDisabled={ro} />
                  </span>
                  {list.map((h, n) => (
                    <span key={n} className="flex items-center gap-1">
                      {(['start', 'end'] as const).map((k) => (
                        <span key={k} className="flex items-center gap-1">
                          {k === 'end' ? <span className="text-sm text-[var(--muted)]">bis</span> : null}
                          <TextField type="time" aria-label={`${name}, ${n ? 'zweite Zeit, ' : ''}${k === 'start' ? 'von' : 'bis'}`} className="w-34" value={h[k]} onChange={(v) => setDay(day, list.map((x, m) => (m === n ? { ...x, [k]: v } : x)))} disabled={ro} />
                        </span>
                      ))}
                      <IconButton icon={Trash2} size="sm" label={`${name}: Zeit entfernen`} onPress={() => setDay(day, list.filter((_, m) => m !== n))} isDisabled={ro} />
                    </span>
                  ))}
                  {list.length === 1 ? <IconButton icon={Plus} size="sm" label={`${name}: zweite Zeit hinzufügen`} onPress={() => setDay(day, [...list, { day, start: '13:30', end: '17:00' }])} isDisabled={ro} /> : null}
                  {fe(`hours.${day}`) ? <p className="basis-full text-xs text-[var(--danger)]">{fe(`hours.${day}`)}</p> : null}
                </div>
              );
            })}
            {fe('hours') ? <p className="text-xs text-[var(--danger)]">{fe('hours')}</p> : null}
          </div>
          <SelectField
            label="Spätestens buchen, verschieben oder absagen"
            className="max-w-xs"
            allowEmpty={false}
            required
            value={String(d.leadHours)}
            onChange={(v) => v && set({ leadHours: Number(v) })}
            options={[...new Set<number>([...BOOKING_LEAD_HOURS, d.leadHours])].sort((a, b) => a - b).map((h) => ({ value: String(h), label: leadText(h) }))}
            error={fe('leadHours')}
            isDisabled={ro}
            data-testid="booking-lead"
          />
          <div className="space-y-2">
            <h4 className="pt-2 text-sm font-semibold flex items-center gap-2">
              Weitere Kalender, die Zeiten belegen
              {!ro && d.calendars.length < BOOKING_CALENDARS_MAX ? <IconButton icon={Plus} size="sm" label="Kalender hinzufügen" onPress={() => set({ calendars: [...d.calendars, { id: null, label: '', url: '', host: '', lastSuccessAt: null, error: null }] })} data-testid="booking-calendar-add" /> : null}
            </h4>
            <p className="text-sm text-[var(--muted)]">
              Zum Beispiel dein privater iCloud-Kalender: in Apple Kalender beim Kalender «Öffentlicher Kalender» einschalten und die Adresse hier einfügen. Wer diese Adresse kennt, kann den Kalender lesen, gib sie also niemandem weiter. CMX One speichert sie verschlüsselt, merkt sich nur Beginn und Ende, keine Titel, und zeigt auch diese niemandem.
            </p>
            {d.calendars.map((c, i) => {
              const upd = (p: Partial<Draft['calendars'][number]>) => set({ calendars: d.calendars.map((x, n) => (n === i ? { ...x, ...p } : x)) });
              return (
                <div key={c.id ?? `neu-${i}`} className="grid gap-2 grid-cols-[minmax(0,1fr)_auto] items-start" data-testid="booking-calendar">
                  <div className="grid gap-2 sm:grid-cols-2 items-start">
                    <TextField label="Bezeichnung" required value={c.label} onChange={(label) => upd({ label })} placeholder="Privat" error={fe(`calendars.${i}.label`)} disabled={ro} />
                    {c.url !== undefined ? (
                      <TextField label="Adresse des Kalenders" required value={c.url} onChange={(url) => upd({ url })} placeholder="webcal://…" error={fe(`calendars.${i}.url`)} disabled={ro} autoComplete="off" />
                    ) : (
                      <div className="text-sm text-[var(--muted)] sm:pt-7">
                        {c.host}
                        {c.lastSuccessAt ? ` · gelesen ${fmt.dateTime(c.lastSuccessAt)}` : ''}
                        {c.error ? <p className="text-[var(--danger)]">{c.error} Es gelten die zuletzt gelesenen Zeiten.</p> : null}
                      </div>
                    )}
                  </div>
                  <IconButton icon={Trash2} size="sm" label={`Kalender ${c.label || i + 1} entfernen`} className="mt-7" onPress={() => set({ calendars: d.calendars.filter((_, n) => n !== i) })} isDisabled={ro} />
                </div>
              );
            })}
          </div>
        </>
      ) : null}
      {write ? (
        <Button variant="primary" isPending={busy} isDisabled={JSON.stringify(d) === JSON.stringify(saved)} onPress={() => void save()} data-testid="booking-save">
          Speichern
        </Button>
      ) : null}
    </section>
  );
}

/**
 * Zuschlag je Mitarbeiter (1.1.2027, Reiny: „einen Wert eingeben kann mit und ohne Prozentzeichen“), nur Administration: gilt für
 * alle Dienstleistungen mit Termin, damit kein Artikel doppelt nötig ist.
 */
export function BookingSurchargePanel() {
  const { api } = useApp();
  const can = useCan();
  const [people, setPeople] = useState<BookingPerson[]>([]);
  const [d, setD] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { d });
  const admin = can('settings.manage') && can('articles.read');
  const load = (list: BookingPerson[]) => {
    setPeople(list);
    setD(Object.fromEntries(list.map((p) => [p.id, surchargeText(p.surcharge)])));
  };
  useEffect(() => {
    let live = true;
    if (admin) api.booking.people().then((v) => live && load(v), (e) => notify.error('Zuschläge nicht geladen', errorMessage(e)));
    return () => {
      live = false;
    };
  }, [api, admin]);
  if (!admin || !people.length) return null;
  const changed = people.filter((p) => d[p.id] !== surchargeText(p.surcharge));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      load(await api.booking.saveSurcharges(changed.map((p) => ({ userId: p.id, surcharge: d[p.id] ?? '' }))));
      notify.success('Zuschläge gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="booking-surcharges">
      <h3 className="font-semibold">Zuschlag je Mitarbeiter</h3>
      <p className="text-sm text-[var(--muted)]">Kostet ein Termin bei jemandem mehr als der Artikelpreis? «50%» rechnet einen Prozentsatz dazu, «50» einen Betrag je Termin. Leer = normaler Preis.</p>
      <div className="space-y-2">
        {people.map((p) => (
          <div key={p.id} className="flex items-start gap-3">
            <span className="w-48 min-w-0 truncate pt-2 text-sm">{p.name}</span>
            <TextField aria-label={`Zuschlag ${p.name}`} className="w-32" value={d[p.id] ?? ''} onChange={(v) => setD({ ...d, [p.id]: v })} placeholder="50% oder 50" error={err instanceof ApiError ? err.fieldErrors.find((f) => f.field === `surcharge.${p.id}`)?.message : undefined} data-testid={`booking-surcharge-${p.id}`} />
          </div>
        ))}
      </div>
      <Button variant="primary" isPending={busy} isDisabled={!changed.length} onPress={() => void save()} data-testid="booking-surcharge-save">
        Speichern
      </Button>
    </section>
  );
}
