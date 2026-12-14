import { forecastWindow, weatherKind, weatherText, type Weather, type WeatherKind } from '@cmx/contracts';
import { Checkbox, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudOff, CloudRain, CloudSnow, CloudSun, IconButton, Moon, Sun, X, cx, type LucideIcon } from '@cmx/core';
import { Popover } from '@heroui/react';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';

const REFRESH_MS = 15 * 60_000;
const SHOW_KEY = 'cmx.weather.show';

const ICON: Record<WeatherKind, { day: LucideIcon; night: LucideIcon; tone: string }> = {
  clear: { day: Sun, night: Moon, tone: 'text-amber-500' },
  partly: { day: CloudSun, night: CloudMoon, tone: 'text-amber-500' },
  cloudy: { day: Cloud, night: Cloud, tone: 'text-[var(--muted)]' },
  fog: { day: CloudFog, night: CloudFog, tone: 'text-[var(--muted)]' },
  drizzle: { day: CloudDrizzle, night: CloudDrizzle, tone: 'text-sky-500' },
  rain: { day: CloudRain, night: CloudRain, tone: 'text-sky-600' },
  snow: { day: CloudSnow, night: CloudSnow, tone: 'text-sky-300' },
  thunder: { day: CloudLightning, night: CloudLightning, tone: 'text-violet-500' },
  unknown: { day: Cloud, night: Cloud, tone: 'text-[var(--muted)]' },
};

export function weatherIcon(code: number | null, isDay: boolean | null) {
  const i = ICON[weatherKind(code)];
  return { Icon: isDay === false ? i.night : i.day, tone: i.tone, label: weatherText(code) };
}

const temp = (t: number) => `${t.toLocaleString('de-CH', { maximumFractionDigits: 1 })}°C`;

/** Altversion Portal: Wetter neben der Uhr, Klick öffnet die stündliche Vorhersage (Heute/Morgen). */
/**
 * Wetter neben der Uhr ein/aus (persönlich, dieser Browser). Ausgeschaltet verschwindet auch das Symbol
 * (Entscheid 14.12.2026); wieder einschalten über die Uhr-Einstellungen („Wetter“).
 */
export function useWeatherShown(): [boolean, (v: boolean) => void] {
  const read = () => {
    try {
      return localStorage.getItem(SHOW_KEY) !== '0';
    } catch {
      return true;
    }
  };
  const [shown, setShown] = useState<boolean>(read);
  useEffect(() => {
    const h = () => setShown(read());
    window.addEventListener('cmx:weather-show', h);
    return () => window.removeEventListener('cmx:weather-show', h);
  }, []);
  const set = (v: boolean) => {
    try {
      localStorage.setItem(SHOW_KEY, v ? '1' : '0');
    } catch {
      /* ohne Speicher nur für diese Sitzung */
    }
    setShown(v);
    window.dispatchEvent(new Event('cmx:weather-show'));
  };
  return [shown, set];
}

export function HeaderWeather() {
  const { api } = useApp();
  const [w, setW] = useState<Weather | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<'today' | 'tomorrow'>('today');
  const [shown, setShownRaw] = useWeatherShown();
  const toggleShown = (v: boolean) => {
    if (!v) setOpen(false);
    setShownRaw(v);
  };

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.weather.get().then(
        (v) => alive && (setW(v), setFailed(false)),
        () => alive && setFailed(true),
      );
    void load();
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    const onVisible = () => !document.hidden && void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('cmx:weather-changed', load);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('cmx:weather-changed', load);
    };
  }, [api]);

  if (!shown) return null;
  if (w && !w.enabled) return null;
  const place = w?.place.name ?? '';
  const now = w?.current ?? null;
  const down = failed || !!w?.error;
  const look = now ? weatherIcon(now.code, now.isDay) : { Icon: CloudOff, tone: 'text-[var(--accent)]', label: down ? 'Wetter derzeit nicht verfügbar' : 'Wetter wird geladen' };
  const tz = w?.place.timezone;
  const hourFmt = new Intl.DateTimeFormat('de-CH', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const hours = w ? forecastWindow(w.hourly, new Date(), day) : [];
  const hasData = hours.some((h) => h.temperature !== null || h.code !== null);

  return (
    <Popover
      isOpen={open}
      onOpenChange={(v) => {
        if (v) setDay('today');
        setOpen(v);
      }}
    >
      <Popover.Trigger>
        <button
          type="button"
          className="flex items-center gap-1 text-xs text-[var(--muted)] rounded-md px-1 -mx-1 hover:text-[var(--foreground)] hover:bg-[var(--default)]"
          aria-label={`Wettervorhersage öffnen: ${place || 'Wetter'} · ${look.label}${now ? `, ${temp(now.temperature)}` : ''}`}
          title={`Wettervorhersage ${place || ''} öffnen · ${look.label}${w?.stale ? ' (letzte bekannte Werte)' : ''}`}
          data-testid="header-weather"
        >
          <look.Icon size={14} className={look.tone} aria-hidden />
          <span className="tabular-nums">{now ? temp(now.temperature) : '—°C'}</span>
          {/* Ort nur im Tooltip und in der Vorhersage – die Modulspalte ist schmal (Entscheid 02.12.2026) */}
        </button>
      </Popover.Trigger>
      <Popover.Content placement="bottom end" className="w-[min(340px,92vw)]">
        <Popover.Dialog aria-label="Wettervorhersage" className="p-0" data-testid="weather-forecast">
          <div className="flex items-start justify-between px-4 pt-3">
            <div>
              <div className="font-semibold">Wettervorhersage</div>
              <div className="text-xs text-[var(--muted)]">{[w?.place.name, w?.place.region !== w?.place.name ? w?.place.region : '', w?.place.country].filter(Boolean).join(', ')}</div>
            </div>
            <IconButton icon={X} size="sm" label="Wettervorhersage schliessen" onPress={() => setOpen(false)} tooltip={false} />
          </div>
          <div className="flex gap-1 px-4 pt-2" role="group" aria-label="Vorhersagetag">
            {(
              [
                ['today', 'Heute'],
                ['tomorrow', 'Morgen'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={day === k}
                onClick={() => setDay(k)}
                className={cx('px-2.5 py-1 text-xs rounded-lg', day === k ? 'bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold' : 'hover:bg-[var(--default)]')}
                data-testid={`weather-day-${k}`}
              >
                {l}
              </button>
            ))}
          </div>
          {down && !hasData ? (
            <p className="px-4 py-4 text-sm text-[var(--muted)]" role="status">
              Der Wetterdienst ist derzeit nicht erreichbar.
            </p>
          ) : !w ? (
            <p className="px-4 py-4 text-sm text-[var(--muted)]" role="status">
              Wettervorhersage wird geladen …
            </p>
          ) : !hasData ? (
            <p className="px-4 py-4 text-sm text-[var(--muted)]" role="status">
              Für diesen Zeitraum sind keine Wetterdaten verfügbar.
            </p>
          ) : (
            <div className="max-h-80 overflow-auto mt-2 cmx-scrollbar-thin" tabIndex={0} role="region" aria-label="Stündliche Wettervorhersage">
              <table className="w-full text-sm" data-testid="weather-hours">
                <thead className="sticky top-0 bg-[var(--overlay,var(--surface))] text-xs text-[var(--muted)]">
                  <tr>
                    <th scope="col" className="text-left font-medium px-4 py-1.5">
                      Zeit
                    </th>
                    <th scope="col" className="text-left font-medium py-1.5">
                      Wetter
                    </th>
                    <th scope="col" className="text-right font-medium px-4 py-1.5" aria-label="Temperatur in Grad Celsius">
                      °C
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hours.map((h, i) => {
                    const l = h.code !== null ? weatherIcon(h.code, h.isDay) : null;
                    const current = day === 'today' && i === 0;
                    return (
                      <tr key={h.time} aria-current={current ? 'time' : undefined} className={current ? 'bg-[var(--cmx-nav-active)]' : ''}>
                        <td className="px-4 py-1 whitespace-nowrap tabular-nums">
                          <time dateTime={h.time}>{hourFmt.format(new Date(h.time))}</time>
                        </td>
                        <td className="py-1">
                          {l ? (
                            <span className="inline-flex items-center gap-1.5">
                              <l.Icon size={15} className={l.tone} aria-hidden />
                              {l.label}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-1 text-right tabular-nums">{h.temperature === null ? '—' : h.temperature.toLocaleString('de-CH', { maximumFractionDigits: 1 })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="px-4 py-2 border-t border-[var(--border)]">
            <Checkbox label="Wetter neben der Uhr anzeigen" checked={shown} onChange={toggleShown} data-testid="weather-show" />
          </div>
          <p className="px-4 py-2 text-xs text-[var(--muted)] border-t border-[var(--border)]">
            {w?.stale ? 'Letzte bekannte Werte · ' : ''}Wetterdaten:{' '}
            <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="text-[var(--accent)]">
              Open-Meteo
            </a>
          </p>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
