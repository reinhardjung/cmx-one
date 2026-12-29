/**
 * Hilfeseite (Reiny 20.12.2026): help.<Domain> zeigt die Anleitungen aus „Wissen“, die „Für Kunden sichtbar“ sind –
 * ohne Anmeldung, nur lesend (lokal unter /help). Kunden suchen hier, bevor sie ein Ticket eröffnen; wer nichts findet,
 * schreibt an die Adresse des Ticket-Eingangs. Eigenes, schlichtes Design wie der Shop (nicht die CMX-Oberfläche).
 */
import { helpPageTitle, type HelpEntry, type HelpEntrySummary, type HelpInfo, regionTimeZone, setRegion } from '@cmx/contracts';
import { useEffect, useMemo, useState, type AnchorHTMLAttributes } from 'react';
import { logoTone } from '../shell/logo-tone';
import './help.css';

const API = '/api/v1/help';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { credentials: 'omit' });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(data?.message ?? 'Das hat nicht geklappt. Bitte später erneut versuchen.');
  return data as T;
}

/** Unter help.<Domain> liegt die Seite an der Wurzel, lokal unter /help. Jede Anleitung hat ihren eigenen Pfad. */
const BASE = /^\/help(\/|$)/i.test(window.location.pathname) ? '/help' : '';
const readPath = () => {
  // frühere Links (#/<ID>) gelten weiter
  const old = /^#\/([0-9a-f-]{36})$/i.exec(window.location.hash);
  if (old) window.history.replaceState(null, '', `${BASE}/${old[1]}`);
  return window.location.pathname.slice(BASE.length).replace(/^\/|\/$/g, '');
};
const NAV = 'cmx-help-nav';

function usePath(): string {
  const [v, setV] = useState(readPath);
  useEffect(() => {
    const on = () => setV(readPath());
    for (const e of ['popstate', 'hashchange', NAV]) window.addEventListener(e, on);
    return () => {
      for (const e of ['popstate', 'hashchange', NAV]) window.removeEventListener(e, on);
    };
  }, []);
  return v;
}

/** Link innerhalb der Hilfeseite: echte Adresse (zum Weiterleiten), Klick ohne neues Laden */
function Go({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>) {
  const href = `${BASE}/${to}`;
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        window.history.pushState(null, '', href);
        window.dispatchEvent(new Event(NAV));
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

/** Kopf links: Logo der Hauptdomain (Regel 120) und Name; ein breiter Schriftzug steht allein. Ohne Logo wie bisher. */
function Brand({ title }: { title: string }) {
  const [state, setState] = useState<'load' | 'none' | 'logo' | 'wide'>('load');
  const [tone, setTone] = useState<'dark' | 'light' | null>(null);
  return (
    <Go className="brand" to="">
      {state === 'none' ? (
        <i />
      ) : (
        <img
          className="logo"
          src={`${API}/logo`}
          alt={state === 'wide' ? title : ''}
          data-tone={tone ?? undefined}
          data-testid="help-logo"
          onLoad={(e) => {
            const img = e.currentTarget;
            setTone(logoTone(img));
            setState(img.naturalWidth > img.naturalHeight * 2.5 ? 'wide' : 'logo');
          }}
          onError={() => setState('none')}
        />
      )}
      {state === 'wide' ? null : <span>{title}</span>}
    </Go>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);
const SEARCH = 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm10 3-5-5';
const BACK = 'M15 6l-6 6 6 6';
const MAIL = 'M4 6h16v12H4zM4 7l8 6 8-6';

export function HelpApp() {
  const path = usePath();
  const [info, setInfo] = useState<HelpInfo | null>(null);
  const [entries, setEntries] = useState<HelpEntrySummary[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    get<HelpInfo>('/info').then((i) => (i.region && setRegion(i.region.country, i.region.timeZone), setInfo(i)), (e) => setError((e as Error).message));
    get<HelpEntrySummary[]>('/entries').then(setEntries, (e) => setError((e as Error).message));
  }, []);
  useEffect(() => {
    document.title = helpPageTitle(info?.title ?? 'Hilfe');
  }, [info]);
  const id = /^[0-9a-f-]{36}$/i.test(path) ? path : null;
  return (
    <div className="cmx-help">
      <header className="hd">
        <div className="wrap">
          <Brand title={info?.title ?? 'Hilfe'} />
          <span className="sp" />
          {info?.contactEmail ? (
            <a className="btn ghost" href={`mailto:${info.contactEmail}`}>
              <Icon d={MAIL} /> Kontakt
            </a>
          ) : null}
        </div>
      </header>
      <main className="wrap">
        {error ? <p className="msg err">{error}</p> : id ? <Article id={id} info={info} /> : <Overview info={info} entries={entries} />}
      </main>
      <footer className="ft">
        <div className="wrap">
          {info?.contactEmail ? (
            <p>
              Nicht gefunden, was Sie suchen? Schreiben Sie uns an <a href={`mailto:${info.contactEmail}`}>{info.contactEmail}</a> – wir melden uns.
            </p>
          ) : null}
        </div>
      </footer>
    </div>
  );
}

function Overview({ info, entries }: { info: HelpInfo | null; entries: HelpEntrySummary[] | null }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [hits, setHits] = useState<HelpEntrySummary[] | null>(null);
  // Suche auf dem Server (auch im Text der Anleitungen), kurz verzögert
  useEffect(() => {
    const term = q.trim();
    if (!term) return setHits(null);
    let alive = true;
    const t = setTimeout(() => {
      get<HelpEntrySummary[]>(`/entries?q=${encodeURIComponent(term)}`).then(
        (r) => alive && setHits(r),
        () => alive && setHits([]),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);
  const shown = useMemo(() => (hits ?? entries ?? []).filter((e) => !cat || e.categoryId === cat), [hits, entries, cat]);
  return (
    <>
      <section className="hero">
        <h1>Wie können wir helfen?</h1>
        <label className="search">
          <Icon d={SEARCH} />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} placeholder="Anleitung suchen …" aria-label="Anleitung suchen" autoFocus data-testid="help-search" />
        </label>
        {info?.categories.length ? (
          <div className="chips">
            <button type="button" className={`chip${cat === null ? ' on' : ''}`} onClick={() => setCat(null)}>
              Alle
            </button>
            {info.categories.map((c) => (
              <button key={c.id} type="button" className={`chip${cat === c.id ? ' on' : ''}`} onClick={() => setCat(cat === c.id ? null : c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        ) : null}
      </section>
      {entries === null ? (
        <p className="msg">Wird geladen …</p>
      ) : !shown.length ? (
        <p className="msg">{q.trim() ? 'Keine Anleitung gefunden.' : 'Noch keine Anleitungen.'}</p>
      ) : (
        <ul className="list" data-testid="help-list">
          {shown.map((e) => (
            <li key={e.id}>
              <Go to={e.id} className="item" data-testid="help-item">
                {e.category ? <span className="cat">{e.category}</span> : null}
                <span className="title">{e.title}</span>
                <span className="ex">{e.excerpt}</span>
              </Go>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Article({ id, info }: { id: string; info: HelpInfo | null }) {
  const [e, setE] = useState<HelpEntry | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setE(null);
    setError('');
    get<HelpEntry>(`/entries/${id}`).then(setE, (x) => setError((x as Error).message));
  }, [id]);
  useEffect(() => {
    if (e) document.title = `${e.title} · ${helpPageTitle(info?.title ?? 'Hilfe')}`;
  }, [e, info]);
  return (
    <article className="art" data-testid="help-article">
      <Go className="back" to="">
        <Icon d={BACK} /> Alle Anleitungen
      </Go>
      {error ? (
        <p className="msg err">{error}</p>
      ) : !e ? (
        <p className="msg">Wird geladen …</p>
      ) : (
        <>
          {e.category ? <span className="cat">{e.category}</span> : null}
          <h1>{e.title}</h1>
          {/* bereinigtes HTML vom Server (gleiche Erlaubnisliste wie in CMX) */}
          <div className="body" dangerouslySetInnerHTML={{ __html: e.html }} />
          {e.files.some((f) => f.image) ? (
            <div className="imgs">
              {e.files
                .filter((f) => f.image)
                .map((f) => (
                  <img key={f.id} src={`${API}/files/${f.id}`} alt={f.name} loading="lazy" />
                ))}
            </div>
          ) : null}
          {e.files.some((f) => !f.image) ? (
            <ul className="files">
              {e.files
                .filter((f) => !f.image)
                .map((f) => (
                  <li key={f.id}>
                    <a href={`${API}/files/${f.id}`}>{f.name}</a>
                  </li>
                ))}
            </ul>
          ) : null}
          <p className="upd">Zuletzt aktualisiert am {new Date(e.updatedAt).toLocaleDateString('de-CH', { timeZone: regionTimeZone() })}</p>
        </>
      )}
    </article>
  );
}
