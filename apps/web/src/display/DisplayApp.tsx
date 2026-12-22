/**
 * Anzeige-Seite der Bildschirme (Reiny 20.12.2026, ersetzt ScreenTinker): Ein Raspberry Pi oder TV-Browser öffnet
 * display.<Domain> (leitet auf /display) im Vollbild. Ohne Anmeldung: Das Gerät hält ein eigenes Geheimnis im Browser,
 * zeigt bis zur Anmeldung in CMX einen 6-stelligen Code und danach den gewählten Bildschirm. Daten alle 2 Minuten;
 * eigene Vorlagen (Regel 113) laufen einzeln oder im Wechsel, mit Kamerabild alle 30 Sekunden neu;
 * fällt das Netz aus, bleibt der letzte Stand mit Uhrzeit stehen. „Neu laden“ aus CMX lädt die Seite neu.
 */
import {
  DISPLAY_REFRESH_SECONDS,
  DISPLAY_ROTATION_SECONDS,
  displayScreenTitle,
  forecastWindow,
  OWN_TEMPLATES_SCREEN,
  weatherKind,
  weatherText,
  type DisplayFeed,
  type DisplayFeedTable,
  type DisplayFeedTile,
  type DisplayPairStart,
  type DisplayView,
  type Weather,
  type WeatherKind,
} from '@cmx/contracts';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun, type LucideIcon } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { QrSvg } from '../modules/inventory/InventoryLabels';
import { designClass } from '../modules/displays/TileCard';
import { TemplateScreen } from '../modules/displays/TemplateScreen';
import './display.css';

type Ready = Extract<DisplayView, { state: 'ready' }>;
const SECRET_KEY = 'cmx.display.secret';
const PAIR_POLL_MS = 5_000;
const CAMERA_REFRESH_SECONDS = 30;
const TZ = 'Europe/Zurich';

const readSecret = () => {
  try {
    return localStorage.getItem(SECRET_KEY) ?? '';
  } catch {
    return '';
  }
};
const writeSecret = (v: string) => {
  try {
    if (v) localStorage.setItem(SECRET_KEY, v);
    else localStorage.removeItem(SECRET_KEY);
  } catch {
    /* privates Fenster: Code gilt nur bis zum Neuladen */
  }
};

/* ------------------------------------------------------------------------------- Datenfluss */
type State = { kind: 'start' } | { kind: 'pairing'; code: string } | { kind: 'ready'; view: Ready; at: number; offline: boolean } | { kind: 'error'; text: string };

function useDisplay(): State {
  const [state, setState] = useState<State>({ kind: 'start' });
  const reloadToken = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let secret = readSecret();
    const next = (ms: number) => {
      if (alive) timer = setTimeout(() => void run(), ms);
    };
    const pair = async () => {
      const r = await fetch('/api/v1/display/pair', { method: 'POST', credentials: 'omit' });
      if (!r.ok) throw new Error(r.status === 429 ? 'Zu viele neue Codes. Bitte später erneut.' : `Anmeldung nicht möglich (${r.status}).`);
      const p = (await r.json()) as DisplayPairStart;
      secret = p.secret;
      writeSecret(secret);
      setState({ kind: 'pairing', code: p.code });
    };
    const run = async () => {
      try {
        if (!secret) {
          await pair();
          return next(PAIR_POLL_MS);
        }
        const r = await fetch('/api/v1/display/view', { headers: { Authorization: `Bearer ${secret}` }, credentials: 'omit', cache: 'no-store' });
        if (r.status === 401) {
          secret = '';
          writeSecret('');
          return next(0);
        }
        if (!r.ok) throw new Error(String(r.status));
        const v = (await r.json()) as DisplayView;
        if (!alive) return;
        if (v.state === 'pairing') {
          setState({ kind: 'pairing', code: v.code });
          return next(PAIR_POLL_MS);
        }
        if (reloadToken.current !== null && reloadToken.current !== v.reloadToken) return window.location.reload();
        reloadToken.current = v.reloadToken;
        setState({ kind: 'ready', view: v, at: Date.now(), offline: false });
        // Kamerabilder altern schnell
        const camera = v.templates.some((t) => t.tiles.some((x) => x.view.type === 'camera'));
        next((camera ? CAMERA_REFRESH_SECONDS : DISPLAY_REFRESH_SECONDS) * 1000);
      } catch (e) {
        if (!alive) return;
        // letzten Stand stehen lassen, nur „offline“ markieren
        setState((s) => (s.kind === 'ready' ? { ...s, offline: true } : s.kind === 'pairing' ? s : { kind: 'error', text: e instanceof Error && e.message.length > 3 ? e.message : 'CMX One ist gerade nicht erreichbar.' }));
        next(30_000);
      }
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  return state;
}

function useNow(ms = 15_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
function usePortrait() {
  const get = () => window.innerHeight > window.innerWidth;
  const [p, setP] = useState(get);
  useEffect(() => {
    const f = () => setP(get());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return p;
}

const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('de-CH', { timeZone: TZ, ...o }).format(d);
const hhmm = (d: Date) => fmt(d, { hour: '2-digit', minute: '2-digit' });
const dayLong = (d: Date) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });

/* ------------------------------------------------------------------------------- Bausteine */
function Brand({ company, big = false }: { company: string; big?: boolean }) {
  return (
    <div className={big ? 'brand big' : 'brand'}>
      <img src="/cmx-logo.png" alt="" />
      {company ? <span>{company}</span> : null}
    </div>
  );
}
function Clock() {
  const now = useNow();
  return (
    <div className="clock">
      <b>{hhmm(now)}</b>
      <span>{dayLong(now)}</span>
    </div>
  );
}
function Footer({ at, offline, label }: { at: number; offline: boolean; label: string }) {
  return (
    <footer className="ft">
      <span className={offline ? 'stale' : ''}>{offline ? `Keine Verbindung · Stand ${hhmm(new Date(at))}` : `CMX One · aktualisiert ${hhmm(new Date(at))}`}</span>
      <span>{label}</span>
    </footer>
  );
}
function Tile({ t }: { t: DisplayFeedTile }) {
  return (
    <div className={`t ${t.health}`}>
      <h3>{t.label}</h3>
      <div className="fig">{t.figure || '—'}</div>
      {t.caption ? <div className="cap">{t.caption}</div> : null}
    </div>
  );
}
function Table({ t, portrait }: { t: DisplayFeedTable; portrait: boolean }) {
  // Hochformat: höchstens drei Spalten, damit nichts abgeschnitten wird
  const n = portrait ? Math.min(3, t.columns.length) : t.columns.length;
  return (
    <section className="tb">
      <h3>{t.title}</h3>
      {!t.rows.length ? (
        <div className="empty-row">{t.empty || '—'}</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th />
              {t.columns.slice(0, n).map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r, i) => (
              <tr key={i}>
                <td className="dot">
                  <i className={r.health} />
                </td>
                {r.cells.slice(0, n).map((c, k) => (
                  <td key={k}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
const columnsFor = (n: number, portrait: boolean, row: boolean) => (row ? Math.min(n, portrait ? 2 : 6) : portrait ? (n <= 3 ? 1 : 2) : n <= 4 ? n : n <= 6 ? 3 : 4);

function Dashboard({ feed, company, portrait }: { feed: DisplayFeed; company: string; portrait: boolean }) {
  const table = feed.table.title ? feed.table : null;
  const tiles = table && !portrait ? feed.tiles.slice(0, 6) : feed.tiles;
  return (
    <>
      <header className="hd">
        <div>
          <Brand company={company} />
          <h1>{feed.title}</h1>
          {feed.subtitle ? <div className="sub">{feed.subtitle}</div> : null}
        </div>
        <Clock />
      </header>
      {tiles.length ? (
        <main className={table ? 'tiles row' : 'tiles'} style={{ gridTemplateColumns: `repeat(${columnsFor(tiles.length, portrait, !!table)}, minmax(0, 1fr))` }}>
          {tiles.map((t, i) => (
            <Tile key={i} t={t} />
          ))}
        </main>
      ) : null}
      {table ? <Table t={table} portrait={portrait} /> : null}
    </>
  );
}

const ICON: Record<WeatherKind, [LucideIcon, LucideIcon]> = {
  clear: [Sun, Moon],
  partly: [CloudSun, CloudMoon],
  cloudy: [Cloud, Cloud],
  fog: [CloudFog, CloudFog],
  drizzle: [CloudDrizzle, CloudDrizzle],
  rain: [CloudRain, CloudRain],
  snow: [CloudSnow, CloudSnow],
  thunder: [CloudLightning, CloudLightning],
  unknown: [Cloud, Cloud],
};
const WIcon = ({ code, isDay }: { code: number | null; isDay: boolean | null }) => {
  const [d, n] = ICON[weatherKind(code)];
  const I = isDay === false ? n : d;
  return <I className="wicon" aria-label={weatherText(code)} />;
};
const deg = (t: number | null) => (t === null ? '—' : `${Math.round(t)}°`);

function WeatherCard({ w }: { w: Weather | null }) {
  if (!w || !w.enabled || !w.current) return null;
  return (
    <div className="t weather">
      <div>
        <h3>{w.place.name}</h3>
        <div className="big">{deg(w.current.temperature)}</div>
      </div>
      <div className="cond">
        <WIcon code={w.current.code} isDay={w.current.isDay} />
        <div>{weatherText(w.current.code)}</div>
      </div>
    </div>
  );
}
function wifiPayload(ssid: string, pw: string) {
  const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:${pw ? 'WPA' : 'nopass'};S:${esc(ssid)};${pw ? `P:${esc(pw)};` : ''};`;
}

function Welcome({ v }: { v: Ready }) {
  const now = useNow();
  const o = v.options;
  const ssid = o.wifiSsid.trim();
  return (
    <main className="welcome">
      <div className="left">
        <Brand company={v.company} big />
        <div className="hello">{o.greeting || 'Willkommen'}</div>
        {o.line ? <div className="line">{o.line}</div> : null}
      </div>
      <div className="right">
        <div className="t">
          <h3>{dayLong(now)}</h3>
          <div className="big">{hhmm(now)}</div>
        </div>
        <WeatherCard w={v.weather} />
        {ssid ? (
          <div className="t wifi">
            <QrSvg text={wifiPayload(ssid, o.wifiPassword)} size={160} title="WLAN-Code" />
            <div>
              <h3>Gäste-WLAN</h3>
              <div className="name">{ssid}</div>
              <div className="pw">{o.wifiPassword && o.wifiShowPassword ? `Passwort: ${o.wifiPassword}` : 'Code scannen zum Verbinden'}</div>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

function WeatherScreen({ v }: { v: Ready }) {
  const w = v.weather;
  const now = useNow(60_000);
  const hours = w ? forecastWindow(w.hourly, now, 'today').filter((_, i) => i % 3 === 0).slice(0, 8) : [];
  return (
    <>
      <header className="hd">
        <div>
          <Brand company={v.company} />
          <h1>Wetter{w ? ` · ${w.place.name}` : ''}</h1>
          {w?.current ? <div className="sub">{weatherText(w.current.code)}</div> : null}
        </div>
        <Clock />
      </header>
      {!w || !w.enabled ? (
        <div className="msg">Das Wetter ist in CMX One ausgeschaltet (Einstellungen → Wetter).</div>
      ) : !w.current ? (
        <div className="msg">{w.error || 'Keine Wetterdaten.'}</div>
      ) : (
        <main className="wx">
          <div className="t now">
            <WIcon code={w.current.code} isDay={w.current.isDay} />
            <div className="fig">{deg(w.current.temperature)}</div>
          </div>
          <div className="hours">
            {hours.map((h) => (
              <div className="t" key={h.time}>
                <h3>{hhmm(new Date(h.time))}</h3>
                <WIcon code={h.code} isDay={h.isDay} />
                <div className="fig">{deg(h.temperature)}</div>
              </div>
            ))}
          </div>
        </main>
      )}
    </>
  );
}

function Screen({ v, portrait }: { v: Ready; portrait: boolean }) {
  const [i, setI] = useState(0);
  const n = v.feeds.length;
  useEffect(() => {
    if (n < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), DISPLAY_ROTATION_SECONDS * 1000);
    return () => clearInterval(t);
  }, [n]);
  if (v.screen === 'empfang') return <Welcome v={v} />;
  if (v.screen === 'wetter') return <WeatherScreen v={v} />;
  const feed = v.feeds[i % Math.max(1, n)];
  if (!feed) return <div className="msg">Keine Daten.</div>;
  return <Dashboard feed={feed} company={v.company} portrait={portrait} />;
}

/** Eigene Vorlagen (Regel 113): eine oder mehrere im Wechsel, jede so lange wie eingestellt; füllt den Bildschirm */
function Templates({ v, at, offline }: { v: Ready; at: number; offline: boolean }) {
  const [i, setI] = useState(0);
  const n = v.templates.length;
  const cur = v.templates[n ? i % n : 0];
  const seconds = cur?.seconds ?? 0;
  useEffect(() => {
    if (n < 2) return;
    const t = setTimeout(() => setI((x) => (x + 1) % n), seconds * 1000);
    return () => clearTimeout(t);
  }, [n, i, seconds]);
  if (!cur) return <div className="msg">Keine Vorlage gewählt.</div>;
  return (
    <div className={`own ${designClass(cur.design)}`}>
      <TemplateScreen key={i % n} design={cur.design} format={cur.format} company={v.company} stale={offline ? `Keine Verbindung, Stand ${hhmm(new Date(at))}` : undefined} fit="both" tiles={cur.tiles.map((t, k) => ({ key: String(k), ...t }))} />
    </div>
  );
}

function Pairing({ code }: { code: string }) {
  return (
    <main className="pairing">
      <Brand company="" big />
      <h1>Bildschirm anmelden</h1>
      <div className="code">
        {code.slice(0, 3)} {code.slice(3)}
      </div>
      <p>In CMX One unter Display auf „+“ tippen, diesen Code eingeben und die Vorlage wählen.</p>
      <p className="host">{window.location.host}</p>
    </main>
  );
}

/** Normaler Browser (PC/Mac, Reiny 20.12.2026): Mauszeiger nur nach 3 s Ruhe ausblenden; Doppelklick schaltet Vollbild */
function useDesktopBrowser() {
  useEffect(() => {
    const root = document.documentElement;
    let timer = 0;
    const move = () => {
      root.classList.remove('cmx-display-idle');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => root.classList.add('cmx-display-idle'), 3000);
    };
    const toggle = () => {
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
      else void root.requestFullscreen?.().catch(() => undefined);
    };
    move();
    window.addEventListener('mousemove', move);
    window.addEventListener('dblclick', toggle);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('dblclick', toggle);
    };
  }, []);
}

export function DisplayApp() {
  const s = useDisplay();
  const portrait = usePortrait();
  useDesktopBrowser();
  useEffect(() => {
    document.title = s.kind === 'ready' ? `${s.view.name} · CMX One` : 'Bildschirm · CMX One';
    document.documentElement.classList.add('cmx-display-root');
  }, [s]);
  return (
    <div className={portrait ? 'cmx-display portrait' : 'cmx-display'} data-testid="display-screen">
      <div className="app">
        {s.kind === 'start' ? null : s.kind === 'pairing' ? (
          <Pairing code={s.code} />
        ) : s.kind === 'error' ? (
          <div className="msg">{s.text}</div>
        ) : s.view.screen === OWN_TEMPLATES_SCREEN ? (
          <Templates v={s.view} at={s.at} offline={s.offline} />
        ) : (
          <>
            <Screen v={s.view} portrait={portrait} />
            <Footer at={s.at} offline={s.offline} label={displayScreenTitle(s.view.screen)} />
          </>
        )}
      </div>
    </div>
  );
}
