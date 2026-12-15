import type { MailHistory, MailOverview, MailSender, MailSummary, UnreadMail, VipMail, WeatherHour, WeatherNow, WeatherPlace } from '@cmx/contracts';

/** 8.3 Frontend Edition: simulierte Wettervorhersage und Postfachinhalte – keine Verbindung nach aussen. */
export const MOCK_PLACES: WeatherPlace[] = [
  { name: 'Zürich', region: 'Zürich', country: 'Schweiz', latitude: 47.3769, longitude: 8.5417, timezone: 'Europe/Zurich' },
  { name: 'Bern', region: 'Bern', country: 'Schweiz', latitude: 46.9481, longitude: 7.4474, timezone: 'Europe/Zurich' },
  { name: 'Basel', region: 'Basel-Stadt', country: 'Schweiz', latitude: 47.5584, longitude: 7.5733, timezone: 'Europe/Zurich' },
  { name: 'Luzern', region: 'Luzern', country: 'Schweiz', latitude: 47.0505, longitude: 8.3054, timezone: 'Europe/Zurich' },
  { name: 'St. Gallen', region: 'St. Gallen', country: 'Schweiz', latitude: 47.4239, longitude: 9.3748, timezone: 'Europe/Zurich' },
  { name: 'Lugano', region: 'Tessin', country: 'Schweiz', latitude: 46.0101, longitude: 8.96, timezone: 'Europe/Zurich' },
  { name: 'Genf', region: 'Genf', country: 'Schweiz', latitude: 46.2022, longitude: 6.1457, timezone: 'Europe/Zurich' },
  { name: 'Berlin', region: 'Berlin', country: 'Deutschland', latitude: 52.5244, longitude: 13.4105, timezone: 'Europe/Berlin' },
  { name: 'Bergen', region: 'Vestland', country: 'Norwegen', latitude: 60.392, longitude: 5.328, timezone: 'Europe/Oslo' },
];

export const MOCK_UNREAD: Omit<UnreadMail, 'uid' | 'date'>[] = [
  { fromName: 'Toni Fischer', fromAddress: 'toni@intern.example.invalid', subject: 'Offerte Netzwerkerneuerung' },
  { fromName: 'Buchhaltung', fromAddress: 'buchhaltung@kunde.example.invalid', subject: 'Rückfrage zu Rechnung RE-2026-0042' },
  { fromName: '', fromAddress: 'noreply@lieferant.example.invalid', subject: 'Lieferavis: Bestellung 77812' },
];

const CODES = [0, 1, 2, 3, 61, 3, 2, 1];

/** gleichmässiger Tagesgang; Stunden ab gestern 00:00 Uhr (UTC-Stunden) für drei Tage */
export function simulatedForecast(now: Date): { current: WeatherNow; hourly: WeatherHour[] } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 24 * 3600_000;
  const hourly: WeatherHour[] = Array.from({ length: 96 }, (_, i) => {
    const t = start + i * 3600_000;
    const h = new Date(t).getUTCHours();
    const isDay = h >= 6 && h < 17;
    return { time: new Date(t).toISOString(), temperature: Math.round((4 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI)) * 10) / 10, code: CODES[Math.floor(i / 6) % CODES.length]!, isDay };
  });
  const cur = hourly.filter((x) => Date.parse(x.time) <= now.getTime()).at(-1)!;
  return { current: { temperature: cur.temperature!, code: cur.code!, isDay: cur.isDay! }, hourly };
}

/* Mail-Dashboard (15.12.2026): simuliertes Postfach – feste Absender, Zeiten relativ zu „jetzt“ */
const SIM_MAILS: { fromName: string; fromAddress: string; subject: string; minutesAgo: number; seen: boolean; answered?: boolean; flagged?: boolean }[] = [
  { fromName: 'Toni Fischer', fromAddress: 'toni@intern.example.invalid', subject: 'Offerte Netzwerkerneuerung', minutesAgo: 12, seen: false },
  { fromName: 'Buchhaltung', fromAddress: 'buchhaltung@kunde.example.invalid', subject: 'Rückfrage zu Rechnung RE-2026-0042', minutesAgo: 55, seen: false, flagged: true },
  { fromName: '', fromAddress: 'noreply@lieferant.example.invalid', subject: 'Lieferavis: Bestellung 77812', minutesAgo: 140, seen: false },
  { fromName: 'Anna Keller', fromAddress: 'anna.keller@kunde.example.invalid', subject: 'Drucker im 2. OG druckt nicht', minutesAgo: 320, seen: true },
  { fromName: 'Toni Fischer', fromAddress: 'toni@intern.example.invalid', subject: 'Termin Serverumzug', minutesAgo: 1500, seen: true, answered: true },
  { fromName: 'Marco Brunner', fromAddress: 'marco@partner.example.invalid', subject: 'Zugang VPN für neue Mitarbeiterin', minutesAgo: 2900, seen: true, flagged: true },
  { fromName: 'Anna Keller', fromAddress: 'anna.keller@kunde.example.invalid', subject: 'Danke für die schnelle Hilfe', minutesAgo: 4300, seen: true },
  { fromName: 'Hosting', fromAddress: 'support@hosting.example.invalid', subject: 'Wartungsfenster am Wochenende', minutesAgo: 7000, seen: true },
];
export function simulatedMailOverview(now: number, address: string, webmailUrl: string, vips: VipMail[]): MailOverview {
  const mk = (m: (typeof SIM_MAILS)[number], i: number): MailSummary => ({
    uid: 1000 - i,
    folder: 'inbox',
    fromName: m.fromName,
    fromAddress: m.fromAddress,
    toAddress: address,
    subject: m.subject,
    date: new Date(now - m.minutesAgo * 60_000).toISOString(),
    seen: m.seen,
    answered: !!m.answered,
    flagged: !!m.flagged,
    contactId: null,
    contactName: null,
  });
  const all = SIM_MAILS.map(mk);
  const day0 = new Date(now);
  day0.setHours(0, 0, 0, 0);
  const perDay = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(day0.getTime() - (6 - i) * 86_400_000);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { date: iso, count: all.filter((m) => m.date!.slice(0, 10) === d.toISOString().slice(0, 10)).length + ((i * 3) % 5) };
  });
  const senders = new Map<string, MailSender>();
  for (const m of all) {
    if (/noreply/.test(m.fromAddress)) continue;
    const s = senders.get(m.fromAddress) ?? { address: m.fromAddress, name: m.fromName, count: 0, contactId: null, contactName: null };
    s.count++;
    senders.set(m.fromAddress, s);
  }
  const unanswered = all.filter((m) => m.seen && !m.answered && !/noreply/.test(m.fromAddress));
  return {
    configured: true,
    address,
    webmailUrl,
    checkedAt: new Date(now).toISOString(),
    error: null,
    unread: all.filter((m) => !m.seen).length,
    today: all.filter((m) => Date.parse(m.date!) >= day0.getTime()).length,
    week: all.length,
    sentToday: 2,
    flagged: all.filter((m) => m.flagged).length,
    unanswered: unanswered.length,
    junkWeek: 4,
    perDay,
    recent: all.slice(0, 6),
    unreadItems: all.filter((m) => !m.seen).slice(0, 6),
    flaggedItems: all.filter((m) => m.flagged).slice(0, 6),
    unansweredItems: unanswered.slice(0, 6),
    sentItems: [
      { ...mk({ fromName: '', fromAddress: address, subject: 'Re: Termin Serverumzug', minutesAgo: 1400, seen: true }, 50), folder: 'sent', toAddress: 'toni@intern.example.invalid' },
      { ...mk({ fromName: '', fromAddress: address, subject: 'Offerte Wartungsvertrag 2027', minutesAgo: 30, seen: true }, 51), folder: 'sent', toAddress: 'anna.keller@kunde.example.invalid' },
    ],
    topSenders: [...senders.values()].sort((a, b) => b.count - a.count).slice(0, 6),
    vip: vips.map((v) => {
      const items = all.filter((m) => m.fromAddress === v.address);
      return { ...v, unread: items.filter((m) => !m.seen).length, total: items.length, last: items[0]?.date ?? null, items: items.slice(0, 6) };
    }),
  };
}
export function simulatedMailHistory(now: number, address: string, own: string): MailHistory {
  const items = SIM_MAILS.filter((m) => m.fromAddress === address).map(
    (m, i): MailSummary => ({ uid: 900 - i, folder: 'inbox', fromName: m.fromName, fromAddress: m.fromAddress, toAddress: own, subject: m.subject, date: new Date(now - m.minutesAgo * 60_000).toISOString(), seen: m.seen, answered: !!m.answered, flagged: !!m.flagged, contactId: null, contactName: null }),
  );
  items.push({ uid: 1, folder: 'sent', fromName: '', fromAddress: own, toAddress: address, subject: 'Kurze Rückmeldung', date: new Date(now - 26 * 3600_000).toISOString(), seen: true, answered: false, flagged: false, contactId: null, contactName: null });
  items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return { configured: true, address, error: null, lastIn: items.find((m) => m.folder === 'inbox')?.date ?? null, lastOut: items.find((m) => m.folder === 'sent')?.date ?? null, items };
}
