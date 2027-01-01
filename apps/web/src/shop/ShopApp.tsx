/**
 * Schaufenster des Online-Shops (Reiny 20.12.2026): läuft unter shop.<Domain> auf dem CMX-Server (lokal unter /shop),
 * ohne CMX-Anmeldung. Spricht nur /api/v1/shop/…; Kunden melden sich per E-Mail-Link an (Cookie nur für den Shop).
 * Firmenkunden: Preise ohne MWST, die MWST zeigt die Kasse. Warenkorb im Browser (localStorage).
 */
import {
  regionInfo,
  setRegion,
  zoneParts,
  regionNumber,
  shopRegisterIssues,
  SHOP_MAX_QTY,
  shopFirstPeriod,
  shopPerson,
  shopPrices,
  bookingPrice,
  SHOP_ANYONE,
  monthRangeText,
  zoneDay,
  type ArticleKind,
  type ShopArticle,
  type ShopBooking,
  type ShopCartItem,
  type ShopCustomer,
  type ShopInfo,
  type ShopOrderResult,
  type ShopOrderSummary,
  type ShopPayment,
  type ShopQuote,
  type ShopRegisterInput,
  variantLabel as labelOf,
} from '@cmx/contracts';
import { useLiveErrors } from '../app/live-errors';
import { namePaste } from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LightTextField } from '../modules/shared/RichTextField';
import './shop.css';

const API = '/api/v1/shop';
const CART_KEY = 'cmx.shop.cart';

/* ------------------------------------------------------------------------------- Schnittstelle */
class ShopError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: { field: string; message: string }[] = [],
  ) {
    super(message);
  }
}
async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, { method, credentials: 'same-origin', headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = (await res.json().catch(() => null)) as { message?: string; fieldErrors?: { field: string; message: string }[] } | null;
  if (!res.ok) throw new ShopError(data?.message ?? 'Das hat nicht geklappt. Bitte später erneut versuchen.', res.status, data?.fieldErrors ?? []);
  return data as T;
}

/* ------------------------------------------------------------------------------- Navigation (Hash) */
function useHash(): [string, URLSearchParams] {
  const read = () => {
    const h = window.location.hash.replace(/^#/, '') || '/';
    const [path, qs] = h.split('?');
    return [path || '/', new URLSearchParams(qs ?? '')] as [string, URLSearchParams];
  };
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => {
      setV(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return v;
}
const go = (path: string) => {
  window.location.hash = path;
};

/* ------------------------------------------------------------------------------- Warenkorb */
function readCart(): ShopCartItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(CART_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((i): i is ShopCartItem => !!i && typeof i.variantId === 'string' && Number.isInteger(i.quantity) && i.quantity > 0).slice(0, 50) : [];
  } catch {
    return [];
  }
}
function useCart() {
  const [items, setItems] = useState<ShopCartItem[]>(readCart);
  const save = useCallback((next: ShopCartItem[]) => {
    setItems(next);
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(next));
    } catch {
      /* privates Fenster */
    }
  }, []);
  // gleicher Artikel bei zwei Personen = zwei Zeilen
  const add = (variantId: string, quantity: number, person?: string) => {
    const cur = items.find((i) => i.variantId === variantId && i.person === person);
    save(cur ? items.map((i) => (i === cur ? { ...i, quantity: Math.min(SHOP_MAX_QTY, i.quantity + quantity) } : i)) : [...items, { variantId, quantity, ...(person ? { person } : {}) }]);
  };
  const set = (line: ShopCartItem, quantity: number) => save(quantity <= 0 ? items.filter((i) => i !== line) : items.map((i) => (i === line ? { ...i, quantity: Math.min(SHOP_MAX_QTY, quantity) } : i)));
  return { items, add, set, clear: () => save([]), count: items.reduce((s, i) => s + i.quantity, 0) };
}
type Cart = ReturnType<typeof useCart>;

function useQuote(items: ShopCartItem[], enabled: boolean) {
  const [q, setQ] = useState<ShopQuote | null>(null);
  const key = JSON.stringify(items);
  useEffect(() => {
    if (!enabled || !items.length) return void setQ(null);
    let alive = true;
    call<ShopQuote>('POST', '/quote', { items })
      .then((r) => alive && setQ(r))
      .catch(() => alive && setQ(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return q;
}

/* ------------------------------------------------------------------------------- Kleinteile */
const Icon = ({ d }: { d: string }) => (
  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);
const I = {
  bag: 'M6 7h12l-1 13H7L6 7Zm3 0a3 3 0 0 1 6 0',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0',
  search: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm10 3-5-5',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6 6 18',
  back: 'M15 6l-6 6 6 6',
  truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  repeat: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  calendar: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4',
  check: 'M5 12l5 5L20 7',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6M9 12h6',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
};

function useMoney(currency: string) {
  return useMemo(() => {
    return (n: number) => regionNumber(n, { style: 'currency', currency: currency || 'CHF', minimumFractionDigits: 2 });
  }, [currency]);
}

function Media({ a, className = 'media' }: { a: Pick<ShopArticle, 'id' | 'title' | 'hasImage'>; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={className}>
      {a.hasImage && !broken ? <img src={`${API}/images/${a.id}`} alt="" loading="lazy" onError={() => setBroken(true)} /> : <div className="ph">{a.title.trim().charAt(0).toUpperCase()}</div>}
    </div>
  );
}

const fromPrice = (a: Pick<ShopArticle, 'variants'>) => Math.min(...shopPrices(a));
const ANYONE = 'Egal, wer zuerst Zeit hat';
/** Preis je Monat oder Jahr bei Abos, sonst je Einheit */
const per = (a: ShopArticle) => (a.interval === 'month' ? 'pro Monat' : a.interval === 'year' ? 'pro Jahr' : '');
/** Was der Kunde zum Abo wissen muss, bevor er bestellt */
function aboText(a: ShopArticle): string {
  const p = shopFirstPeriod(a.interval!, zoneDay());
  const first = `Bezahlt wird jetzt für ${monthRangeText(p.from, p.to)}, die Zeit bis dahin ist gratis.`;
  return a.interval === 'year'
    ? `${first} Danach kommt jedes Jahr automatisch eine Rechnung. Kündbar mit 3 Monaten Frist auf Ende des Vertragsjahres.`
    : `${first} Danach kommt jeden Monat automatisch eine Rechnung. Kündbar auf Ende Monat.`;
}
const APPOINTMENT = 'Den Termin wählen Sie nach der Bezahlung.';
const KINDS: [ArticleKind, string][] = [['product', 'Produkte'], ['service', 'Dienstleistungen']];
const variantLabel = (v: ShopArticle['variants'][number]) => labelOf(v) || 'Standard';

/* ------------------------------------------------------------------------------- Seiten */
function Catalog({ info, kind, articles: all, cart, money, toast }: { info: ShopInfo; kind: ArticleKind; articles: ShopArticle[] | null; cart: Cart; money: (n: number) => string; toast: (t: string) => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  // Wechsel zwischen den Bereichen nur, wenn es in beiden etwas gibt; der Warenkorb ist derselbe
  const both = KINDS.every(([k]) => all?.some((a) => a.kind === k));
  const articles = useMemo(() => (all && both ? all.filter((a) => a.kind === kind) : all), [all, both, kind]);
  const cats = useMemo(() => [...new Set((articles ?? []).flatMap((a) => a.categories))].sort((a, b) => a.localeCompare(b, 'de-CH')), [articles]);
  const shown = (articles ?? []).filter((a) => (!cat || a.categories.includes(cat)) && (!q.trim() || `${a.title} ${a.categories.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <>
      <section className="hero wrap">
        <span className="eyebrow">
          <b /> Für Geschäftskunden · Preise exkl. MWST
        </span>
        <h1>
          {info.name}
          <br />
          <em>Online-Shop</em>
        </h1>
        <p>Bestellen Sie direkt online – die Rechnung kommt sofort per E-Mail. Bezahlen per Rechnung{info.payments.includes('payrexx') ? ' oder online mit TWINT und Karte' : ''}.</p>
      </section>
      <div className="wrap">
        {both ? (
          <nav className="tabs kinds" aria-label="Bereich">
            {KINDS.map(([k, label]) => (
              <a key={k} href={k === 'product' ? '#/' : '#/dienstleistungen'} className={k === kind ? 'on' : ''} aria-current={k === kind ? 'page' : undefined} data-testid={`shop-kind-${k}`}>
                {label}
              </a>
            ))}
          </nav>
        ) : null}
        <div className="tools">
          <label className="search">
            <Icon d={I.search} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen …" aria-label="Artikel suchen" onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
          </label>
          {cats.length ? (
            <div className="chips">
              <button className={`chip${cat === null ? ' on' : ''}`} onClick={() => setCat(null)}>
                Alle
              </button>
              {cats.map((c) => (
                <button key={c} className={`chip${cat === c ? ' on' : ''}`} onClick={() => setCat(cat === c ? null : c)}>
                  {c}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="grid">
          {articles === null
            ? Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" />)
            : shown.map((a) => {
                // Auswahl nötig (Variante oder Person): erst auf der Artikelseite
                const one = a.variants.length === 1 && !a.variants[0]!.people.length ? a.variants[0]! : null;
                return (
                  <a key={a.id} className="card" href={`#/artikel/${a.id}`} data-testid="shop-card">
                    <div style={{ position: 'relative' }}>
                      <Media a={a} />
                      {a.variants.every((v) => !v.available) ? <span className="tag warn">Zurzeit nicht lieferbar</span> : a.interval ? <span className="tag">Abo</span> : null}
                    </div>
                    <div className="body">
                      {a.categories[0] ? <div className="cat">{a.categories[0]}</div> : null}
                      <div className="title">{a.title}</div>
                      <div className="row">
                        <div className="price">
                          {new Set(shopPrices(a)).size > 1 ? <small>ab </small> : null}
                          {money(fromPrice(a))} <small className="unit">{a.interval ? `${per(a)}, ` : ''}exkl. MWST</small>
                        </div>
                        {one ? (
                          <button
                            className="add"
                            aria-label="In den Warenkorb"
                            disabled={!one.available}
                            onClick={(e) => {
                              e.preventDefault();
                              cart.add(one.id, 1);
                              toast(`${a.title} im Warenkorb`);
                            }}
                          >
                            <Icon d={I.plus} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </a>
                );
              })}
        </div>
        {articles && !shown.length ? <div className="empty">{articles.length ? 'Keine Treffer.' : 'Das Sortiment ist noch leer.'}</div> : null}
      </div>
    </>
  );
}

function Detail({ a, cart, money, toast }: { a: ShopArticle; cart: Cart; money: (n: number) => string; toast: (t: string) => void }) {
  const [vid, setVid] = useState(a.variants.find((v) => v.available)?.id ?? a.variants[0]!.id);
  const [qty, setQty] = useState(1);
  const v = a.variants.find((x) => x.id === vid)!;
  const choices = [...(v.anyone ? [{ id: SHOP_ANYONE, name: ANYONE, surcharge: null }] : []), ...v.people];
  const [chosen, setWho] = useState<string>();
  // jede Variante kann andere Personen haben: die Wahl bleibt, wenn es die Person dort auch gibt
  const who = (choices.find((c) => c.id === chosen) ?? choices[0])?.id;
  const price = (base: number, id = who) => bookingPrice(base, choices.find((c) => c.id === id)?.surcharge ?? null);
  return (
    <div className="wrap">
      <a className="back" href={a.kind === 'service' ? '#/dienstleistungen' : '#/'}>
        <Icon d={I.back} /> Zum Sortiment
      </a>
      <div className="detail">
        <Media a={a} />
        <div>
          {a.categories.length ? <div className="cat">{a.categories.join(' · ')}</div> : null}
          <h1>{a.title}</h1>
          <div className="big">
            <span data-testid="shop-price">{money(price(v.price))}</span> <span className="vat">{a.interval ? `${per(a)}, exkl. MWST` : `exkl. MWST${v.unit ? ` / ${v.unit}` : ''}`}</span>
          </div>
          {a.variants.length > 1 ? (
            <div className="pills" role="radiogroup" aria-label="Variante">
              {a.variants.map((x) => (
                <button key={x.id} role="radio" aria-checked={x.id === vid} className={`pill${x.id === vid ? ' on' : ''}`} disabled={!x.available} onClick={() => setVid(x.id)}>
                  {variantLabel(x)}
                  <small>{x.available ? `${new Set(shopPrices({ variants: [x] })).size > 1 ? 'ab ' : ''}${money(fromPrice({ variants: [x] }))}` : 'nicht lieferbar'}</small>
                </button>
              ))}
            </div>
          ) : null}
          {choices.length ? (
            <>
              <h3 className="who">Mit wem?</h3>
              <div className="pills" role="radiogroup" aria-label="Mit wem?">
                {choices.map((c) => (
                  <button key={c.id} role="radio" aria-checked={c.id === who} className={`pill${c.id === who ? ' on' : ''}`} onClick={() => setWho(c.id)}>
                    {c.name}
                    <small>{money(price(v.price, c.id))}</small>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <div className="buy">
            <div className="qty">
              <button aria-label="Weniger" onClick={() => setQty(Math.max(1, qty - 1))}>
                −
              </button>
              <span>{qty}</span>
              <button aria-label="Mehr" onClick={() => setQty(Math.min(SHOP_MAX_QTY, qty + 1))}>
                +
              </button>
            </div>
            <button
              className="btn accent"
              disabled={!v.available}
              onClick={() => {
                cart.add(v.id, qty, who);
                toast(`${a.title} im Warenkorb`);
              }}
              data-testid="shop-add"
            >
              <Icon d={I.bag} /> In den Warenkorb
            </button>
          </div>
          {v.limited ? <div className="note">Nur noch wenige verfügbar.</div> : null}
          {a.description ? <div className="desc" dangerouslySetInnerHTML={{ __html: a.description }} /> : null}
          <div className="facts">
            {a.interval ? (
              <div>
                <Icon d={I.repeat} /> <span>{aboText(a)}</span>
              </div>
            ) : null}
            {a.appointment ? (
              <div>
                <Icon d={I.calendar} /> {APPOINTMENT}
              </div>
            ) : null}
            {a.kind === 'service' ? null : a.shippingMethod ? (
              <div>
                <Icon d={I.truck} /> Versand mit <b>{a.shippingMethod}</b>: {money(a.shippingCost ?? 0)} – je Versandart nur einmal pro Bestellung
              </div>
            ) : (
              <div>
                <Icon d={I.truck} /> Ohne Versandkosten
              </div>
            )}
            <div>
              <Icon d={I.receipt} /> Rechnung sofort per E-Mail, MWST {regionNumber(a.vatPercent)} % wird ausgewiesen
            </div>
            {v.number ? (
              <div>
                Artikel-Nr. <b>{v.number}</b>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Summary({ q, money }: { q: ShopQuote; money: (n: number) => string }) {
  const goods = q.lines.reduce((s, l) => s + l.total, 0);
  return (
    <div className="sum">
      <div>
        <span>Zwischensumme</span>
        <span>{money(goods)}</span>
      </div>
      {q.shipping.map((g) => (
        <div key={g.method}>
          <span>Versand ({g.method})</span>
          <span>{money(g.cost)}</span>
        </div>
      ))}
      <div>
        <span>MWST</span>
        <span>{money(q.vat)}</span>
      </div>
      <div className="tot">
        <span>Total</span>
        <span data-testid="shop-total">{money(q.total)}</span>
      </div>
    </div>
  );
}

function CartLines({ cart, articles, money }: { cart: Cart; articles: ShopArticle[]; money: (n: number) => string }) {
  return (
    <>
      {cart.items.map((i) => {
        const a = articles.find((x) => x.variants.some((v) => v.id === i.variantId));
        const v = a?.variants.find((x) => x.id === i.variantId);
        const person = v ? shopPerson(v, i.person) : undefined;
        const key = `${i.variantId}|${i.person ?? ''}`;
        if (!a || !v || person === undefined)
          return (
            <div className="line" key={key}>
              <div className="thumb" />
              <div>
                <div className="t">{a && v ? a.title : 'Nicht mehr erhältlich'}</div>
                {a && v ? <div className="s">Die Auswahl der Person hat sich geändert. Bitte entfernen und neu wählen.</div> : null}
                <button className="rm" onClick={() => cart.set(i, 0)}>
                  Entfernen
                </button>
              </div>
              <div />
            </div>
          );
        const unit = bookingPrice(v.price, person?.surcharge ?? null);
        return (
          <div className="line" key={key}>
            <Media a={a} className="thumb" />
            <div>
              <div className="t">{a.title}</div>
              <div className="s">
                {a.variants.length > 1 ? `${variantLabel(v)} · ` : ''}
                {v.people.length ? `${person ? `mit ${person.name}` : ANYONE} · ` : ''}
                {money(unit)}
                {a.interval ? ` ${per(a)}` : ''}
              </div>
              {a.interval ? <div className="s">{aboText(a)}</div> : null}
              {a.appointment ? <div className="s">{APPOINTMENT}</div> : null}
              <div className="qty sm">
                <button aria-label="Weniger" onClick={() => cart.set(i, i.quantity - 1)}>
                  −
                </button>
                <span>{i.quantity}</span>
                <button aria-label="Mehr" onClick={() => cart.set(i, i.quantity + 1)}>
                  +
                </button>
              </div>
            </div>
            <div className="r">
              <b className="price">{money(unit * i.quantity)}</b>
              <button className="rm" onClick={() => cart.set(i, 0)}>
                Entfernen
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}

function Drawer({ cart, articles, money, onClose }: { cart: Cart; articles: ShopArticle[]; money: (n: number) => string; onClose: () => void }) {
  const q = useQuote(cart.items, true);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Warenkorb">
        <header>
          <h2>Warenkorb</h2>
          <button className="icon-btn" aria-label="Schliessen" onClick={onClose}>
            <Icon d={I.x} />
          </button>
        </header>
        <div className="items">
          {cart.items.length ? (
            <CartLines cart={cart} articles={articles} money={money} />
          ) : (
            <div className="empty">
              <b>Noch leer</b>Stöbern Sie im Sortiment.
            </div>
          )}
        </div>
        {cart.items.length ? (
          <footer>
            {q ? <Summary q={q} money={money} /> : null}
            <button
              className="btn accent block"
              onClick={() => {
                onClose();
                go('/kasse');
              }}
              data-testid="shop-checkout"
            >
              Zur Kasse
            </button>
          </footer>
        ) : null}
      </aside>
    </>
  );
}

const EMPTY_REG: ShopRegisterInput = { email: '', company: '', firstName: '', lastName: '', phone: '', street: '', zip: '', city: '', country: 'CH', vatNumber: '' };

function Account({ initial = 'login' }: { initial?: 'login' | 'register' }) {
  const [tab, setTab] = useState<'login' | 'register'>(initial);
  const [email, setEmail] = useState('');
  const [reg, setReg] = useState<ShopRegisterInput>(() => ({ ...EMPTY_REG, country: regionInfo().country }));
  const [saveErrs, setErrs] = useState<Record<string, string>>({});
  const errs = useLiveErrors(saveErrs, reg);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof ShopRegisterInput, label: string, opts: { type?: string; full?: boolean; auto?: string; paste?: ReturnType<typeof namePaste> } = {}) => (
    <label className={`f${errs[k] ? ' err' : ''}${opts.full ? ' full' : ''}`}>
      {label}
      <input type={opts.type ?? 'text'} autoComplete={opts.auto} value={reg[k]} onChange={(e) => setReg({ ...reg, [k]: e.target.value })} {...opts.paste} />
      {errs[k] ? <em>{errs[k]}</em> : null}
    </label>
  );
  const submit = async () => {
    setMsg(null);
    if (tab === 'register') {
      const issues = shopRegisterIssues(reg);
      setErrs(Object.fromEntries(issues.map((i) => [i.field, i.message])));
      if (issues.length) return;
    }
    setBusy(true);
    try {
      if (tab === 'login') await call('POST', '/login', { email });
      else await call('POST', '/register', reg);
      setMsg({ ok: true, text: tab === 'login' ? 'Falls ein Kundenkonto besteht, ist ein Anmeldelink unterwegs. Bitte Postfach prüfen.' : 'Fast geschafft: Bitte bestätigen Sie Ihre E-Mail-Adresse mit dem Link, den wir Ihnen eben gesendet haben.' });
    } catch (e) {
      const err = e as ShopError;
      setErrs(Object.fromEntries(err.fields.map((f) => [f.field, f.message])));
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'login'} className={tab === 'login' ? 'on' : ''} onClick={() => (setTab('login'), setMsg(null))}>
          Anmelden
        </button>
        <button role="tab" aria-selected={tab === 'register'} className={tab === 'register' ? 'on' : ''} onClick={() => (setTab('register'), setMsg(null))}>
          Neu registrieren
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {tab === 'login' ? (
          <div className="fgrid">
            <label className="f full">
              E-Mail
              <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <p className="full" style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>
              Wir senden Ihnen einen Anmeldelink – ganz ohne Passwort.
            </p>
          </div>
        ) : (
          <div className="fgrid">
            {field('company', 'Firma', { full: true, auto: 'organization' })}
            {field('firstName', 'Vorname', { auto: 'given-name', paste: namePaste('first') })}
            {field('lastName', 'Nachname', { auto: 'family-name', paste: namePaste('last') })}
            {field('email', 'E-Mail', { type: 'email', auto: 'email' })}
            {field('phone', 'Telefon (optional)', { type: 'tel', auto: 'tel' })}
            {field('street', 'Strasse und Nr.', { full: true, auto: 'street-address' })}
            {field('zip', 'PLZ', { auto: 'postal-code' })}
            {field('city', 'Ort', { auto: 'address-level2' })}
            <label className="f">
              Land
              <select value={reg.country} onChange={(e) => setReg({ ...reg, country: e.target.value })}>
                <option value="CH">Schweiz</option>
                <option value="LI">Liechtenstein</option>
                <option value="DE">Deutschland</option>
                <option value="AT">Österreich</option>
              </select>
            </label>
            {field('vatNumber', 'UID/MWST-Nr. (optional)')}
          </div>
        )}
        {msg ? (
          <div className={`note ${msg.ok ? 'ok' : 'err'}`} style={{ marginTop: 18 }} role="status">
            {msg.text}
          </div>
        ) : null}
        <button className="btn accent block" style={{ marginTop: 20 }} disabled={busy} type="submit">
          {tab === 'login' ? 'Anmeldelink senden' : 'Registrieren'}
        </button>
      </form>
    </div>
  );
}

function Checkout({ info, articles, cart, money, onOrdered }: { info: ShopInfo; articles: ShopArticle[]; cart: Cart; money: (n: number) => string; onOrdered: (r: ShopOrderResult) => void }) {
  const q = useQuote(cart.items, true);
  const [payment, setPayment] = useState<ShopPayment>('invoice');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  if (!cart.items.length)
    return (
      <div className="wrap page narrow">
        <div className="empty">
          <b>Der Warenkorb ist leer</b>
          <a className="link" href="#/">
            Zum Sortiment
          </a>
        </div>
      </div>
    );
  const order = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await call<ShopOrderResult>('POST', '/orders', { items: cart.items, payment, note, requestId });
      cart.clear();
      if (r.payUrl) window.location.assign(r.payUrl);
      else onOrdered(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="wrap page">
      <h1>Kasse</h1>
      <p className="lead">Prüfen, Zahlungsart wählen, bestellen – die Rechnung kommt sofort per E-Mail.</p>
      <div className="two">
        <div>
          {info.customer ? (
            <>
              <div className="panel">
                <h2>Rechnungsadresse</h2>
                <Address c={info.customer} />
              </div>
              <div className="panel">
                <h2>Zahlungsart</h2>
                <div className="pay" role="radiogroup">
                  <button role="radio" aria-checked={payment === 'invoice'} className={payment === 'invoice' ? 'on' : ''} onClick={() => setPayment('invoice')}>
                    <i className="dot" />
                    <div>
                      <b>Rechnung</b>
                      <span>Zahlbar per Banküberweisung mit QR-Rechnung.</span>
                    </div>
                  </button>
                  {info.payments.includes('payrexx') ? (
                    <button role="radio" aria-checked={payment === 'payrexx'} className={payment === 'payrexx' ? 'on' : ''} onClick={() => setPayment('payrexx')}>
                      <i className="dot" />
                      <div>
                        <b>Online bezahlen</b>
                        <span>TWINT, Kreditkarte, Apple Pay und mehr über Payrexx.</span>
                      </div>
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="panel">
                <h2>Bemerkung</h2>
                <LightTextField className="note-field" label="Optional, z. B. Lieferhinweis oder Bestellnummer" rows={4} value={note} onChange={setNote} data-testid="shop-note" />
              </div>
            </>
          ) : (
            <>
              <div className="note" style={{ marginBottom: 20 }}>
                Bestellen können registrierte Firmenkunden. Melden Sie sich an oder registrieren Sie sich – der Warenkorb bleibt erhalten.
              </div>
              <Account />
            </>
          )}
        </div>
        <div className="panel sticky">
          <h2>Ihre Bestellung</h2>
          <CartLines cart={cart} articles={articles} money={money} />
          {q ? <Summary q={q} money={money} /> : null}
          {q?.unavailable.length ? <div className="note err" style={{ marginTop: 14 }}>Einige Artikel sind nicht mehr erhältlich. Bitte entfernen.</div> : null}
          {err ? <div className="note err" style={{ marginTop: 14 }}>{err}</div> : null}
          <button className="btn accent block" style={{ marginTop: 18 }} disabled={!info.customer || busy || !q || !!q.unavailable.length} onClick={() => void order()} data-testid="shop-order">
            <Icon d={I.lock} /> {payment === 'payrexx' ? 'Bestellen und bezahlen' : 'Zahlungspflichtig bestellen'}
          </button>
        </div>
      </div>
    </div>
  );
}

const Address = ({ c }: { c: ShopCustomer }) => (
  <div className="addr">
    <b>{c.company}</b>
    <br />
    {c.firstName} {c.lastName}
    <br />
    {c.street}
    <br />
    {c.country}-{c.zip} {c.city}
    <br />
    {c.email}
  </div>
);

function Redeem({ kind, token, onDone }: { kind: 'verify' | 'login'; token: string; onDone: (c: ShopCustomer) => void }) {
  const [err, setErr] = useState('');
  useEffect(() => {
    call<ShopCustomer>('POST', kind === 'verify' ? '/verify' : '/login/confirm', { token })
      .then(onDone)
      .catch((e: Error) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return (
    <div className="wrap page narrow">
      {err ? (
        <>
          <div className="note err">{err}</div>
          <div style={{ marginTop: 24 }}>
            <Account />
          </div>
        </>
      ) : (
        <div className="empty">Einen Moment …</div>
      )}
    </div>
  );
}

/** Seite der Terminwahl, eingebettet; sie meldet ihre Höhe selbst */
function BookingFrame({ b }: { b: ShopBooking }) {
  const [height, setHeight] = useState(620);
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return;
      const d = e.data as { type?: string; height?: number } | null;
      if (d?.type === 'cmx-termin' && typeof d.height === 'number') setHeight(Math.min(4000, Math.max(200, Math.ceil(d.height))));
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return <iframe ref={ref} className="booking" title={`Termin wählen: ${b.title}`} src={b.embedUrl} style={{ height }} />;
}

/** Stand einer Bestellung, so wie ihn der Kunde sieht */
function OrderState({ o }: { o: ShopOrderSummary }) {
  if (o.delivery === 'delivered') return <span className="st paid">Geliefert</span>;
  return o.paid ? <span className="st paid">Bezahlt</span> : <span className="st open">Offen</span>;
}

function Orders({ money, focus }: { money: (n: number) => string; focus?: string }) {
  const [list, setList] = useState<ShopOrderSummary[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    (focus ? call<ShopOrderSummary>('GET', `/orders/${focus}`).then(() => call<ShopOrderSummary[]>('GET', '/orders')) : call<ShopOrderSummary[]>('GET', '/orders')).then(setList).catch((e: Error) => setErr(e.message));
  }, [focus]);
  const f = focus ? list?.find((o) => o.id === focus) : undefined;
  // Payrexx bestätigt manchmal erst einige Sekunden nach der Rückkehr: kurz weiterfragen
  const waiting = !!f && f.payment === 'payrexx' && !f.paid;
  useEffect(() => {
    if (!waiting) return;
    let left = 10;
    const t = setInterval(() => {
      if (--left <= 0) clearInterval(t);
      call<ShopOrderSummary>('GET', `/orders/${focus}`).then((o) => o.paid && setList((l) => l?.map((x) => (x.id === o.id ? o : x)) ?? l)).catch(() => undefined);
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, focus]);
  return (
    <div className="wrap page">
      {f ? (
        <div className="panel done" style={{ marginBottom: 28 }}>
          <div className="ok">
            <Icon d={I.check} />
          </div>
          <h1>{f.paid ? 'Bezahlt – vielen Dank!' : 'Vielen Dank für Ihre Bestellung!'}</h1>
          <p className="lead" style={{ margin: '0 auto' }}>
            Rechnung {f.number} über {money(f.total)} {f.paid ? 'ist bezahlt.' : 'kommt per E-Mail. Wir liefern, sobald sie bezahlt ist.'}
          </p>
          {f.payUrl ? (
            <a className="btn accent" style={{ marginTop: 22 }} href={f.payUrl}>
              Jetzt online bezahlen
            </a>
          ) : null}
        </div>
      ) : null}
      {f?.bookings.map((b) => (
        <div className="panel" style={{ marginBottom: 28 }} key={b.url} data-testid="shop-booking">
          <h2>{b.booked >= b.quantity ? 'Ihr Termin' : b.quantity > 1 ? `Wählen Sie Ihre ${b.quantity} Termine` : 'Wählen Sie Ihren Termin'}: {b.title}</h2>
          <BookingFrame b={b} />
          <p className="hint">
            Lieber später? Den Link zur <a className="link" href={b.url}>Terminwahl</a> haben Sie auch per E-Mail erhalten.
          </p>
        </div>
      ))}
      <h1>Bestellungen</h1>
      <p className="lead">Alle Ihre Bestellungen und deren Zahlungsstand.</p>
      {err ? <div className="note err">{err}</div> : null}
      {list && !list.length ? <div className="empty">Noch keine Bestellungen.</div> : null}
      {list?.length ? (
        <div className="panel" style={{ overflowX: 'auto' }}>
          <table className="orders">
            <thead>
              <tr>
                <th>Rechnung</th>
                <th>Datum</th>
                <th>Zahlung</th>
                <th style={{ textAlign: 'right' }}>Total</th>
                <th>Stand</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id}>
                  <td>
                    <b>{o.number}</b>
                  </td>
                  <td>{o.date.split('-').reverse().join('.')}</td>
                  <td>{o.payment === 'payrexx' ? 'Online' : 'Rechnung'}</td>
                  <td style={{ textAlign: 'right' }}>{money(o.total)}</td>
                  <td>
                    <OrderState o={o} />
                    {o.payUrl ? (
                      <a className="link" style={{ marginLeft: 10 }} href={o.payUrl}>
                        Bezahlen
                      </a>
                    ) : null}
                    {o.bookings.map((b) => (
                      <a key={b.url} className="link" style={{ marginLeft: 10 }} href={b.url}>
                        {b.booked >= b.quantity ? 'Termin ansehen' : 'Termin wählen'}
                      </a>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------- App */
export function ShopApp() {
  const [path, params] = useHash();
  const [info, setInfo] = useState<ShopInfo | null>(null);
  const [error, setError] = useState('');
  const [articles, setArticles] = useState<ShopArticle[] | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [toastText, setToastText] = useState('');
  const cart = useCart();
  const money = useMoney(info?.currency ?? 'CHF');

  const loadInfo = useCallback(() => call<ShopInfo>('GET', '/info').then((i) => (setRegion(i.region.country, i.region.timeZone), setInfo(i))).catch((e: Error) => setError(e.message)), []);
  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);
  useEffect(() => {
    if (info?.enabled) call<ShopArticle[]>('GET', '/catalog').then(setArticles).catch((e: Error) => setError(e.message));
  }, [info?.enabled]);
  useEffect(() => {
    document.title = info ? `${info.name} – Online-Shop` : 'Online-Shop';
  }, [info]);
  useEffect(() => {
    if (!toastText) return;
    const t = setTimeout(() => setToastText(''), 2200);
    return () => clearTimeout(t);
  }, [toastText]);

  const shell = (children: ReactNode) => <div className="cmx-shop">{children}</div>;
  if (error && !info) return shell(<div className="closed"><div><h1>Online-Shop</h1><p>{error}</p></div></div>);
  if (!info) return shell(null);
  if (!info.enabled)
    return shell(
      <div className="closed">
        <div>
          <h1>{info.name}</h1>
          <p>Der Online-Shop ist zurzeit geschlossen.</p>
        </div>
      </div>,
    );

  const logout = async () => {
    await call('POST', '/logout').catch(() => undefined);
    await loadInfo();
    go('/');
  };
  const loggedIn = (c: ShopCustomer) => {
    setInfo({ ...info, customer: c });
    go(cart.items.length ? '/kasse' : '/');
  };

  let page: ReactNode;
  const m = /^\/artikel\/([0-9a-f-]{36})$/.exec(path);
  const o = /^\/bestellung\/([0-9a-f-]{36})$/.exec(path);
  if (m) {
    const a = articles?.find((x) => x.id === m[1]);
    page = a ? <Detail key={a.id} a={a} cart={cart} money={money} toast={setToastText} /> : <div className="wrap page empty">{articles ? 'Artikel nicht gefunden.' : 'Einen Moment …'}</div>;
  } else if (path === '/kasse') page = articles ? <Checkout info={info} articles={articles} cart={cart} money={money} onOrdered={(r) => go(`/bestellung/${r.orderId}`)} /> : null;
  else if (path === '/bestaetigen' || path === '/anmelden') page = <Redeem kind={path === '/bestaetigen' ? 'verify' : 'login'} token={params.get('t') ?? ''} onDone={loggedIn} />;
  else if (path === '/konto')
    page = info.customer ? (
      <div className="wrap page narrow">
        <h1>Konto</h1>
        <div className="panel">
          <Address c={info.customer} />
        </div>
        <button className="btn ghost" style={{ marginTop: 20 }} onClick={() => void logout()}>
          Abmelden
        </button>
      </div>
    ) : (
      <div className="wrap page narrow">
        <h1>Konto</h1>
        <p className="lead">Für Firmenkunden – Anmeldung per E-Mail-Link, ohne Passwort.</p>
        <Account />
      </div>
    );
  else if (path === '/bestellungen' || o) page = info.customer ? <Orders money={money} focus={o?.[1]} /> : <div className="wrap page narrow"><Account /></div>;
  else page = <Catalog key={path} kind={path === '/dienstleistungen' ? 'service' : 'product'} info={info} articles={articles} cart={cart} money={money} toast={setToastText} />;

  return shell(
    <>
      <header className="hd">
        <div className="wrap">
          <a className="brand" href="#/">
            {info.hasLogo ? <img src={`${API}/logo`} alt="" /> : <i />}
            <span>{info.name}</span>
          </a>
          <nav className="nav">
            <a href="#/" className={path === '/' || path === '/dienstleistungen' ? 'on' : ''}>
              Sortiment
            </a>
            {info.customer ? (
              <a href="#/bestellungen" className={path === '/bestellungen' ? 'on' : ''}>
                Bestellungen
              </a>
            ) : null}
          </nav>
          <div className="sp" />
          <a className="icon-btn" href="#/konto" aria-label="Konto">
            <Icon d={I.user} />
            <span className="lbl">{info.customer ? info.customer.company : 'Anmelden'}</span>
          </a>
          <button className="icon-btn cart" onClick={() => setDrawer(true)} aria-label="Warenkorb" data-testid="shop-cart">
            <Icon d={I.bag} />
            <span className="lbl">Warenkorb</span>
            {cart.count ? <span className="badge">{cart.count}</span> : null}
          </button>
        </div>
      </header>
      <main>{page}</main>
      <footer className="ft">
        <div className="wrap">
          <span>
            © {zoneParts().year} {info.name}
          </span>
          <span>Alle Preise in {info.currency} exkl. MWST · Bestellung nur für Firmenkunden</span>
        </div>
      </footer>
      {drawer && articles ? <Drawer cart={cart} articles={articles} money={money} onClose={() => setDrawer(false)} /> : null}
      {toastText ? <div className="shop-toast" role="status">{toastText}</div> : null}
    </>,
  );
}
