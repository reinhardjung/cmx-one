import { MAIL_TILE_ITEMS, MAX_VIP_MAILS, normalizeVip, vipMailIssue, type MailOverview, type MailSummary, type VipMail, type VipStatus } from '@cmx/contracts';
import { Button, Copy, Dialog, ExternalLink, IconButton, Plus, RefreshCw, SimulatedBadge, Star, TextField, notify, useFormat, PageHeader } from '@cmx/core';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { errorMessage, useLoad } from '../../app/hooks';
import { openWebmail, webmailUrl } from '../../app/nav';
import { href } from '../../app/router';
import { useModuleOverview, type OverviewTileDef } from '../shared/ModuleOverview';
import { Mail as MailIcon } from '@cmx/core';

/**
 * Mail-Dashboard (Entscheid 15.12.2026): „Mail“ zeigt zuerst die wichtigsten Zahlen und Listen des eigenen Postfachs –
 * ungelesen, heute, unbeantwortet, markiert, gesendet, häufigste Absender und je VIP-Absender eine eigene Kachel.
 * Jede Kachel einzeln aus-/einblendbar und verschiebbar wie überall. Das Webmail öffnet nur noch auf Knopfdruck.
 * Gelesen wird nur lesend über IMAP: CMX markiert nichts als gelesen.
 */
const Ctx = createContext<{ o: MailOverview | null; reload: () => void } | null>(null);
const useMail = () => useContext(Ctx)!;

/** kurzer, stabiler Kachelschlüssel je VIP-Adresse */
const vipKey = (address: string) => {
  let h = 5381;
  for (const c of address) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  return `vip-${h.toString(36)}`;
};

function when(fmt: ReturnType<typeof useFormat>, iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return fmt.dateTime(iso).split(' - ')[1] ?? '';
  return fmt.dateTime(iso);
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-1">{children}</p>;

/** Listenzeile wie überall: Absender (fett bei ungelesen), Betreff, Zeit; Klick öffnet das Webmail, Kontaktname den Kontakt */
function MailRows({ items, empty, sent }: { items: MailSummary[]; empty: string; sent?: boolean }) {
  const fmt = useFormat();
  const { o } = useMail();
  if (!o) return <Empty>Wird geladen …</Empty>;
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {items.slice(0, MAIL_TILE_ITEMS).map((m) => {
        const who = sent ? m.contactName || m.toAddress : m.contactName || m.fromName || m.fromAddress;
        return (
          <li key={`${m.folder}-${m.uid}`} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="mail-row">
            {!m.seen && !sent ? <span className="size-2 rounded-full bg-[var(--accent)] shrink-0" aria-label="ungelesen" /> : null}
            {m.contactId ? (
              <a href={href(`contacts/${m.contactId}`, 'meeting')} className={`truncate max-w-[38%] shrink-0 hover:underline ${m.seen || sent ? '' : 'font-semibold'}`} title={sent ? m.toAddress : m.fromAddress}>
                {who}
              </a>
            ) : (
              <span className={`truncate max-w-[38%] shrink-0 ${m.seen || sent ? '' : 'font-semibold'}`} title={sent ? m.toAddress : m.fromAddress}>
                {who}
              </span>
            )}
            <button type="button" className="truncate text-left hover:underline min-w-0 flex-1 text-[var(--muted)]" onClick={() => openWebmail(o.webmailUrl)} title="Im Webmail öffnen">
              {m.subject}
            </button>
            {m.flagged ? <Star size={13} className="text-[var(--warning)] shrink-0" aria-label="markiert" /> : null}
            <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{when(fmt, m.date)}</span>
          </li>
        );
      })}
    </ul>
  );
}

const stat = (key: string, label: string, pick: (o: MailOverview) => { value: ReactNode; hint: string; tone?: 'danger' } | null): OverviewTileDef => ({
  key,
  label,
  icon: MailIcon,
  stat: () => {
    const { o } = useMail();
    if (!o) return null;
    if (!o.configured) return { value: '–', hint: 'Kein Postfach verbunden' };
    return pick(o);
  },
});

const STATS: OverviewTileDef[] = [
  stat('unread', 'Ungelesen', (o) => ({ value: o.unread, hint: 'im Posteingang' })),
  stat('today', 'Heute eingegangen', (o) => ({ value: o.today, hint: `${o.week} in 7 Tagen` })),
  stat('sent', 'Heute gesendet', (o) => (o.sentToday === null ? { value: '–', hint: 'kein Gesendet-Ordner' } : { value: o.sentToday, hint: 'aus dem Postfach' })),
  stat('unanswered', 'Unbeantwortet', (o) => ({ value: o.unanswered, hint: 'gelesen, ohne Antwort · 7 Tage', tone: o.unanswered >= 5 ? 'danger' : undefined })),
  stat('flagged', 'Markiert', (o) => ({ value: o.flagged, hint: 'mit Fähnchen' })),
  stat('junk', 'Spam', (o) => (o.junkWeek === null ? { value: '–', hint: 'kein Spam-Ordner' } : { value: o.junkWeek, hint: 'aussortiert · 7 Tage' })),
];

function WeekChart() {
  const { o } = useMail();
  const fmt = useFormat();
  if (!o) return <Empty>Wird geladen …</Empty>;
  const max = Math.max(1, ...o.perDay.map((d) => d.count));
  return (
    <div className="flex items-end gap-2 h-28 pt-2" role="img" aria-label={`Eingegangene E-Mails je Tag: ${o.perDay.map((d) => `${fmt.date(d.date)} ${d.count}`).join(', ')}`}>
      {o.perDay.map((d, i) => (
        <div key={d.date} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${fmt.date(d.date)}: ${d.count}`}>
          <span className="text-[11px] tabular-nums text-[var(--muted)]">{d.count}</span>
          <div className={`w-full rounded-t ${i === o.perDay.length - 1 ? 'bg-[var(--accent)]' : 'bg-[var(--accent)]/40'}`} style={{ height: `${Math.max(3, (d.count / max) * 64)}px` }} />
          <span className="text-[11px] text-[var(--muted)]">{new Date(`${d.date}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short' })}</span>
        </div>
      ))}
    </div>
  );
}

function TopSenders() {
  const { o } = useMail();
  if (!o) return <Empty>Wird geladen …</Empty>;
  if (!o.topSenders.length) return <Empty>In den letzten 7 Tagen keine E-Mails.</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {o.topSenders.map((s) => (
        <li key={s.address} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
          {s.contactId ? (
            <a href={href(`contacts/${s.contactId}`, 'meeting')} className="font-medium truncate hover:underline min-w-0 flex-1">
              {s.contactName}
            </a>
          ) : (
            <span className="font-medium truncate min-w-0 flex-1" title={s.address}>
              {s.name || s.address}
            </span>
          )}
          <span className="text-xs text-[var(--muted)] truncate max-w-[45%]">{s.address}</span>
          <span className="tabular-nums text-xs w-8 text-right">{s.count}</span>
        </li>
      ))}
    </ul>
  );
}

function VipTile({ address }: { address: string }) {
  const v = useMail().o?.vip.find((x) => x.address === address);
  return v ? <VipContent v={v} /> : <Empty>Wird geladen …</Empty>;
}

function VipContent({ v }: { v: VipStatus }) {
  const fmt = useFormat();
  const { prefs, updatePrefs } = useApp();
  return (
    <div data-testid="mail-vip">
      <p className="text-xs text-[var(--muted)] -mt-3 mb-2">
        <strong className={v.unread ? 'text-[var(--accent)]' : ''}>{v.unread} ungelesen</strong> · {v.total} insgesamt{v.last ? ` · zuletzt ${when(fmt, v.last)}` : ''}
      </p>
      <MailRows items={v.items} empty="Von diesem Absender ist nichts im Posteingang." />
      <div className="mt-2 flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          onPress={() => void updatePrefs({ vipMails: (prefs.vipMails ?? []).filter((x) => x.address !== v.address) }).then(() => notify.success('VIP-Absender entfernt'), (e) => notify.error('Nicht gespeichert', errorMessage(e)))}
        >
          Aus VIP entfernen
        </Button>
      </div>
    </div>
  );
}

function VipDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { prefs, updatePrefs } = useApp();
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const list = prefs.vipMails ?? [];
  const save = async () => {
    const issue = vipMailIssue({ address, label });
    if (issue) return setErr(issue);
    const n = normalizeVip({ address, label });
    if (list.some((x) => x.address === n.address)) return setErr('Diese Adresse ist schon VIP.');
    if (list.length >= MAX_VIP_MAILS) return setErr(`Höchstens ${MAX_VIP_MAILS} VIP-Absender.`);
    setBusy(true);
    try {
      await updatePrefs({ vipMails: [...list, n] });
      notify.success('VIP-Absender hinzugefügt', 'Er erscheint als eigene Kachel.');
      setAddress('');
      setLabel('');
      setErr('');
      onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="VIP-Absender hinzufügen"
      testId="vip-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" isPending={busy} onPress={() => void save()} data-testid="vip-save">
            Hinzufügen
          </Button>
        </>
      }
    >
      <p className="text-sm text-[var(--muted)] mb-3">Jeder VIP-Absender bekommt eine eigene Kachel mit seinen neuesten E-Mails. Für E-Mails von VIPs kannst du in den Einstellungen unter „Töne und Hinweise“ einen eigenen Ton wählen.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="E-Mail-Adresse" value={address} onChange={(v) => (setAddress(v), setErr(''))} required autoFocus data-testid="vip-address" />
        <TextField label="Bezeichnung (optional)" value={label} onChange={setLabel} maxLength={80} />
      </div>
      {err ? <p className="mt-2 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}

/**
 * Liste einer Kachel. Liest das Postfach selbst: `render` der Kacheln läuft in MailPage, also oberhalb des Providers –
 * `useMail()` direkt darin liess die Seite abstürzen (23.12.2026).
 */
function MailList({ pick, empty, sent }: { pick: (o: MailOverview) => MailSummary[]; empty: string; sent?: boolean }) {
  const { o } = useMail();
  return <MailRows items={o ? pick(o) : []} empty={empty} sent={sent} />;
}

const LISTS: OverviewTileDef[] = [
  { key: 'week', label: 'Eingang je Tag', hint: 'Letzte 7 Tage, heute hervorgehoben', icon: MailIcon, render: () => <WeekChart /> },
  { key: 'recent', label: 'Neueste E-Mails', hint: 'Posteingang, neueste zuerst', icon: MailIcon, render: () => <MailList pick={(o) => o.recent} empty="Der Posteingang ist leer." /> },
  { key: 'unread-list', label: 'Ungelesen', hint: 'Neueste ungelesene zuerst', icon: MailIcon, render: () => <MailList pick={(o) => o.unreadItems} empty="Alles gelesen." /> },
  { key: 'unanswered-list', label: 'Wartet auf Antwort', hint: 'Gelesen, aber nicht beantwortet · 7 Tage, ohne automatische Absender', icon: MailIcon, render: () => <MailList pick={(o) => o.unansweredItems} empty="Nichts offen." /> },
  { key: 'flagged-list', label: 'Markiert', hint: 'E-Mails mit Fähnchen', icon: MailIcon, render: () => <MailList pick={(o) => o.flaggedItems} empty="Keine markierten E-Mails." /> },
  { key: 'sent-list', label: 'Zuletzt gesendet', hint: 'Letzte 7 Tage', icon: MailIcon, render: () => <MailList sent pick={(o) => o.sentItems} empty="Nichts gesendet." /> },
  { key: 'senders', label: 'Häufigste Absender', hint: 'Letzte 7 Tage', icon: MailIcon, render: () => <TopSenders /> },
];

/**
 * Anmeldung im Webmail ohne Passwort (16.12.2026): Die Anmeldeseite des Webmails leitet hierher (Caddy, services/mail/site.caddy);
 * CMX holt eine Einmal-Adresse für das eigene Postfach und geht damit zurück ins Webmail. Ohne Einrichtung oder bei
 * einem Fehler: Anmeldeformular des Webmails (?local=1, keine erneute Weiterleitung).
 */
export function WebmailLogin() {
  const { api } = useApp();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    api.mailbox.webmailLogin().then(
      (r) => !off && window.location.replace(r.url),
      (e) => {
        if (off) return;
        const base = webmailUrl();
        if (base) window.location.replace(`${base}/login?local=1`);
        else setError(errorMessage(e));
      },
    );
    return () => {
      off = true;
    };
  }, [api]);
  return (
    <div data-testid="page-webmail-login">
      <PageHeader title="Webmail" subtitle={error ?? 'Du wirst im Webmail angemeldet …'} />
    </div>
  );
}

export function MailPage() {
  const { api, prefs } = useApp();
  const fmt = useFormat();
  const [tick, setTick] = useState(0);
  const [vipOpen, setVipOpen] = useState(false);
  const vipSig = JSON.stringify(prefs.vipMails ?? []);
  const { value: o, error } = useLoad(() => api.mailbox.overview(tick > 0), [api, tick, vipSig]);
  const vips: VipMail[] = prefs.vipMails ?? [];
  const vipTiles: OverviewTileDef[] = vips.map((v) => ({
    key: vipKey(v.address),
    label: `VIP: ${v.label || v.address}`,
    hint: v.label ? v.address : undefined,
    icon: Star,
    render: () => <VipTile address={v.address} />,
  }));
  // die Listen dazu stehen im Webmail
  const toMailbox = o?.webmailUrl || webmailUrl() ? () => openWebmail(o?.webmailUrl) : undefined;
  const overview = useModuleOverview('mail', [...STATS, ...vipTiles, ...LISTS].map((t) => ({ ...t, onOpen: toMailbox })));
  const copyPassword = async () => {
    try {
      const p = await api.mailbox.password();
      await navigator.clipboard.writeText(p.password);
      notify.success('Passwort kopiert', `Für ${p.address} – im Webmail einfügen. „Angemeldet bleiben“ spart die Anmeldung für 30 Tage.`);
    } catch (e) {
      notify.error('Passwort nicht verfügbar', errorMessage(e));
    }
  };
  return (
    <Ctx.Provider value={{ o: o ?? null, reload: () => setTick((t) => t + 1) }}>
      <div data-testid="page-mail">
        <PageHeader
          title="Mail"
          iconSlot={overview.menu}
          onAdd={() => setVipOpen(true)}
          addLabel="VIP-Absender hinzufügen"
          subtitle={
            o?.configured ? (
              <>
                Postfach {o.address}
                {o.checkedAt ? ` · Stand ${fmt.dateTime(o.checkedAt)}` : ''}
                {api.kind === 'mock' ? <SimulatedBadge /> : null}
              </>
            ) : o ? (
              'Für dich ist noch kein Postfach verbunden. Es wird bei der nächsten Anmeldung angelegt oder lässt sich unter Einstellungen → Postfach eintragen.'
            ) : (
              'Dein Postfach auf einen Blick.'
            )
          }
          actions={
            <>
              <IconButton icon={RefreshCw} label="Neu abrufen" onPress={() => setTick((t) => t + 1)} data-testid="mail-refresh" />
              {o?.configured ? <IconButton icon={Copy} label="Postfach-Passwort kopieren (für die Webmail-Anmeldung)" onPress={() => void copyPassword()} data-testid="mail-copy-password" /> : null}
              <Button variant="primary" onPress={() => openWebmail(o?.webmailUrl)} data-testid="mail-open-webmail">
                <ExternalLink size={16} aria-hidden /> Webmail öffnen
              </Button>
              <OverviewLockButton />
            </>
          }
        />
        {error || o?.error ? <p className="mb-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/5 p-3 text-sm text-[var(--danger)]">{o?.error ?? errorMessage(error)}</p> : null}
        {overview.view}
        {!vips.length && o?.configured ? (
          <div className="cmx-card p-5 flex flex-wrap items-center gap-3 justify-between">
            <p className="text-sm text-[var(--muted)]">Lege wichtige Absender als VIP an – jeder bekommt eine eigene Kachel und auf Wunsch einen eigenen Ton.</p>
            <Button variant="outline" onPress={() => setVipOpen(true)}>
              <Plus size={16} aria-hidden /> VIP-Absender hinzufügen
            </Button>
          </div>
        ) : null}
        <VipDialog open={vipOpen} onClose={() => setVipOpen(false)} />
      </div>
    </Ctx.Provider>
  );
}
