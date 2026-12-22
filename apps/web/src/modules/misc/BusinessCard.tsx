/**
 * Digitale Visitenkarte (22.12.2026, Reiny, Regel 116): jede Person bearbeitet ihre eigene Karte. Links Angaben und
 * soziale Netze, rechts Veröffentlichung, QR-Code und Vorschau. Die Vorschau zeichnet dieselbe Funktion wie die
 * öffentliche Seite. Neue Karten sind mit Kontakt, Benutzerkonto und Firma vorausgefüllt und ausgeschaltet.
 */
import {
  ApiError,
  CARD_LINK_KINDS,
  CARD_MAX_LINKS,
  cardName,
  cardPageHtml,
  CARD_SLUG_RE,
  cardView,
  randomCardSlug,
  type BusinessCard,
  type BusinessCardInput,
  type CardLink,
  type CardLinkKind,
  type CardPart,
  type CardTextField,
  type TeamCard,
} from '@cmx/contracts';
import { Camera, CircleOff, ConfirmDialog, cx, Download, EditorHeader, ErrorState, ExternalLink, Eye, EyeOff, FormGrid, Globe, IconButton, IdCard, LoadingState, notify, QrCode, RadioGroup, RefreshCw, SectionCard, SelectField, Share2, Smartphone, SwitchField, Tabs, TextField, Trash2, User, Users } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate } from '../../app/router';
import { notifySaveError } from '../../app/save-errors';
import { CopyField } from '../shared/CopyField';
import { EditorAside } from '../shared/EditorAside';
import { useCountryOptions } from '../shared/fields';
import { loadImage, logoColor, phoneImage, qrPng, squarePhoto } from './business-card-images';

const input = (c: BusinessCard): BusinessCardInput => ({ enabled: c.enabled, slug: c.slug, values: c.values, hidden: c.hidden, links: c.links, color: c.color, center: c.center, photo: c.photo });
const jpeg = (b64: string) => `data:image/jpeg;base64,${b64}`;

/** Auf Handy und Tablet öffnet sich „Teilen“ (dort „Bild sichern“ in die Fotos), sonst lädt der Browser die Datei */
async function hand(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function BusinessCardPage() {
  const { api, session } = useApp();
  const [card, setCard] = useState<BusinessCard | null>(null);
  const [d, setD] = useState<BusinessCardInput | null>(null);
  const [base, setBase] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [logo, setLogo] = useState<{ img: HTMLImageElement; url: string } | null>(null);

  const apply = (c: BusinessCard, x = input(c)) => {
    setCard(c);
    setD(x);
    setBase(JSON.stringify(x));
  };
  useEffect(() => {
    let alive = true;
    let logoUrl: string | null = null;
    void (async () => {
      try {
        const c = await api.businessCard.get();
        const x = input(c);
        const content = (id: string | null) => (id ? api.files.content(id).catch(() => null) : null);
        const [logoBlob, photoBlob] = await Promise.all([content(c.logoFileId), c.saved ? null : content(c.contactPhotoFileId)]);
        let l: { img: HTMLImageElement; url: string } | null = null;
        if (logoBlob) {
          logoUrl = URL.createObjectURL(logoBlob);
          l = await loadImage(logoUrl).then((img) => ({ img, url: logoUrl! }), () => null);
        }
        if (!c.saved) {
          // Vorschlag für die erste Karte: Kontaktbild und Farbe aus dem Logo
          if (photoBlob) x.photo = await squarePhoto(photoBlob).catch(() => null);
          if (l) x.color = logoColor(l.img) ?? x.color;
          x.center = x.photo ? 'photo' : l ? 'logo' : 'none';
        }
        if (!alive) return;
        setLogo(l);
        apply(c, x);
      } catch (e) {
        if (alive) setLoadError(errorMessage(e));
      }
    })();
    return () => {
      alive = false;
      if (logoUrl) URL.revokeObjectURL(logoUrl);
    };
  }, [api]);

  const dirty = !!d && JSON.stringify(d) !== base;
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  useUnsavedGuard(dirty, () => saveRef.current());
  const countries = useCountryOptions('contacts', d ? [d.values.countryCode] : []);
  if (loadError) return <ErrorState message={loadError} />;
  if (!card || !d) return <LoadingState rows={6} />;

  const back = () => navigate(href('dashboard', 'meeting'));
  const set = (p: Partial<BusinessCardInput>) => setD((x) => x && { ...x, ...p });
  const fe = (field: string) => (err instanceof ApiError ? err.fieldErrors.find((f) => f.field === field)?.message : undefined);
  const off = (p: CardPart) => d.hidden.includes(p);
  const show = (p: CardPart, on: boolean) => set({ hidden: on ? d.hidden.filter((h) => h !== p) : [...d.hidden, p] });
  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const c = await api.businessCard.save(d, card.version);
      apply(c);
      leaveGuard.markSaved();
      notify.success('Gespeichert');
      return c;
    } catch (e) {
      setErr(e);
      notifySaveError(e);
      return null;
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;

  /** Auge im Feld: Angabe auf der Karte zeigen oder ausblenden */
  const eye = (part: CardPart, label: string) => <IconButton icon={off(part) ? EyeOff : Eye} size="sm" label={off(part) ? `${label} auf der Karte zeigen` : `${label} auf der Karte ausblenden`} onPress={() => show(part, off(part))} data-testid={`card-eye-${part}`} />;
  const text = (f: CardTextField, label: string, o: { part?: CardPart; name?: string; type?: 'email' | 'tel' | 'url'; required?: boolean } = {}) => (
    <TextField label={label} type={o.type} required={o.required} value={d.values[f]} onChange={(v) => set({ values: { ...d.values, [f]: v } })} error={fe(f)} fieldClassName={o.part && off(o.part) ? 'opacity-50' : undefined} endContent={o.part && o.name ? eye(o.part, o.name) : undefined} data-testid={`card-${f}`} />
  );
  const setLink = (i: number, p: Partial<CardLink>) => set({ links: d.links.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const view = cardView(d, { photo: !!d.photo, logo: !!logo });

  return (
    <div className="pb-6" data-testid="business-card">
      <EditorHeader title="Visitenkarte" subtitle={cardName(d.values) || undefined} dirty={dirty} onBack={back} onCancel={() => (dirty ? (setD(JSON.parse(base) as BusinessCardInput), setErr(null), notify.info('Änderungen verworfen')) : back())} onSave={() => void save()} saving={saving} />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Angaben" icon={IdCard}>
            <div className="flex flex-col gap-5 md:flex-row">
              <div className="flex flex-col items-center gap-3 md:w-40 shrink-0">
                <Photo value={d.photo} onChange={(photo) => set({ photo, center: photo && d.center === 'none' ? 'photo' : d.center })} />
                <div className="flex flex-col items-start gap-2">
                  <SwitchField label="Foto zeigen" checked={!off('photo')} onChange={(v) => show('photo', v)} />
                  {logo ? <SwitchField label="Logo zeigen" checked={!off('logo')} onChange={(v) => show('logo', v)} /> : null}
                </div>
                {fe('photo') ? <p role="alert" className="text-xs text-[var(--danger)]">{fe('photo')}</p> : null}
              </div>
              <div className="min-w-0 flex-1 space-y-4">
                <FormGrid cols={2}>
                  {text('firstName', 'Vorname')}
                  {text('lastName', 'Nachname', { required: !d.values.firstName.trim() })}
                  {text('jobTitle', 'Funktion', { part: 'jobTitle', name: 'Funktion' })}
                  {text('company', 'Firma', { part: 'company', name: 'Firma' })}
                  {text('mobile', 'Mobile', { part: 'mobile', name: 'Mobile', type: 'tel' })}
                  {text('phone', 'Telefon', { part: 'phone', name: 'Telefon', type: 'tel' })}
                  {text('email', 'E-Mail', { part: 'email', name: 'E-Mail', type: 'email' })}
                  {text('website', 'Website', { part: 'website', name: 'Website' })}
                  {text('street', 'Strasse und Nummer', { part: 'address', name: 'Adresse' })}
                  <div className="grid grid-cols-[6rem_1fr] gap-3">
                    {text('postalCode', 'PLZ')}
                    {text('city', 'Ort')}
                  </div>
                  <SelectField label="Land" value={d.values.countryCode || null} onChange={(v) => set({ values: { ...d.values, countryCode: v ?? '' } })} options={countries} error={fe('countryCode')} />
                  <TextField
                    label="Farbe"
                    value={d.color}
                    onChange={(color) => set({ color: color.trim() })}
                    error={fe('color')}
                    maxLength={7}
                    endContent={<input type="color" aria-label="Farbe wählen" title="Farbe wählen" value={/^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#000000'} onChange={(e) => set({ color: e.target.value })} className="size-7 cursor-pointer rounded-md border-0 bg-transparent p-0" data-testid="card-color-pick" />}
                    data-testid="card-color"
                  />
                </FormGrid>
              </div>
            </div>
          </SectionCard>
          <SectionCard title="Soziale Netze" icon={Share2} onAdd={d.links.length < CARD_MAX_LINKS ? () => set({ links: [...d.links, { kind: 'linkedin', url: '' }] }) : undefined} addLabel="Link hinzufügen">
            {d.links.length ? (
              <ul className="space-y-3">
                {d.links.map((l, i) => (
                  <li key={i} className="grid grid-cols-[1fr_auto] items-start gap-3 sm:grid-cols-[11rem_1fr_auto]" data-testid="card-link">
                    <SelectField<CardLinkKind> label="Netz" allowEmpty={false} value={l.kind} onChange={(v) => v && setLink(i, { kind: v })} options={(Object.keys(CARD_LINK_KINDS) as CardLinkKind[]).map((k) => ({ value: k, label: k === 'other' ? 'Anderer Link' : CARD_LINK_KINDS[k] }))} />
                    <div className="max-sm:order-3 max-sm:col-span-2">
                      <TextField label="Adresse" required value={l.url} onChange={(url) => setLink(i, { url })} error={fe(`links.${i}.url`)} placeholder={l.kind === 'whatsapp' ? '+41 79 …' : l.kind === 'threema' ? 'Threema-ID' : 'https://…'} maxLength={500} />
                    </div>
                    <div className="pt-6">
                      <IconButton icon={Trash2} label="Link entfernen" onPress={() => set({ links: d.links.filter((_, j) => j !== i) })} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </SectionCard>
        </div>
        <EditorAside>
          <Publish card={card} d={d} set={set} error={fe('slug')} />
          <QrCard card={card} d={d} set={set} logo={logo?.img ?? null} />
          <Preview html={(theme) => cardPageHtml(view, { photo: d.photo ? jpeg(d.photo) : '', logo: logo?.url ?? '', vcf: '#', theme })} />
          {session.user.role === 'admin' ? <Team /> : null}
        </EditorAside>
      </div>
    </div>
  );
}

function Photo({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = value ? 'Foto ändern' : 'Foto auswählen';
  const take = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return notify.error('Kein gültiges Bild', 'Das Foto muss PNG, JPEG oder WebP sein.');
    setBusy(true);
    try {
      onChange(await squarePhoto(f));
    } catch (e) {
      notify.error('Foto nicht übernommen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative size-32" data-testid="card-photo">
      <div className={cx('size-32 rounded-full bg-[var(--default)] grid place-items-center overflow-hidden text-[var(--muted)]', busy && 'opacity-60')}>{value ? <img src={jpeg(value)} alt="Foto der Visitenkarte" className="size-full object-cover" /> : <User size={56} aria-hidden />}</div>
      <input
        ref={pick}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-label="Foto der Visitenkarte"
        data-testid="card-photo-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void take(f);
        }}
      />
      <button type="button" className="absolute bottom-1 right-1 size-9 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] grid place-items-center shadow cursor-pointer hover:brightness-110" onClick={() => pick.current?.click()} disabled={busy} aria-label={label} title={label}>
        <Camera size={16} />
      </button>
      {value ? (
        <span className="absolute top-0 right-0">
          <IconButton icon={Trash2} size="sm" label="Foto entfernen" onPress={() => onChange(null)} />
        </span>
      ) : null}
    </div>
  );
}

type Part = { card: BusinessCard; d: BusinessCardInput; set: (p: Partial<BusinessCardInput>) => void };

function Publish({ card, d, set, error }: Part & { error?: string }) {
  const url = card.baseUrl + d.slug;
  const live = card.saved && card.enabled && card.slug === d.slug;
  const moved = card.saved && card.slug !== d.slug;
  return (
    <SectionCard title="Veröffentlichung" icon={Globe} actions={live ? <IconButton icon={ExternalLink} label="Karte öffnen" onPress={() => window.open(url, '_blank', 'noopener')} data-testid="card-open" /> : undefined}>
      <div className="space-y-3">
        <div data-testid="card-enabled">
          <SwitchField label="Öffentlich, ohne Anmeldung" checked={d.enabled} onChange={(enabled) => set({ enabled })} />
        </div>
        <div>
          <TextField
            label="Eigener Teil der Adresse"
            required
            value={d.slug}
            onChange={(v) => set({ slug: v.toLowerCase().replace(/\s+/g, '-') })}
            error={error ?? (CARD_SLUG_RE.test(d.slug) ? undefined : '3 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestrich.')}
            maxLength={40}
            autoCapitalize="none"
            spellCheck={false}
            endContent={<IconButton icon={RefreshCw} size="sm" label="Neue zufällige Adresse" onPress={() => set({ slug: randomCardSlug() })} data-testid="card-renew" />}
            data-testid="card-slug"
          />
        </div>
        <CopyField value={url} label="Link kopieren" testId="card-url" />
        {moved ? (
          <p className="text-sm text-[var(--warning-soft-foreground)]" data-testid="card-moved">
            Nach dem Speichern gelten der bisherige Link und schon gedruckte QR-Codes nicht mehr.
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}

function QrCard({ card, d, set, logo }: Part & { logo: HTMLImageElement | null }) {
  const [src, setSrc] = useState<string | null>(null);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const url = card.baseUrl + d.slug;
  useEffect(() => {
    let alive = true;
    if (!d.photo) return setPhoto(null);
    void loadImage(jpeg(d.photo)).then((i) => alive && setPhoto(i), () => alive && setPhoto(null));
    return () => {
      alive = false;
    };
  }, [d.photo]);
  const center = useMemo(() => ({ kind: d.center, img: d.center === 'photo' ? photo : d.center === 'logo' ? logo : null }), [d.center, photo, logo]);
  useEffect(() => {
    let alive = true;
    let u: string | null = null;
    void qrPng(url, center, 600).then((b) => {
      if (!alive) return;
      u = URL.createObjectURL(b);
      setSrc(u);
    }, () => undefined);
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [url, center]);
  const file = `Visitenkarte ${cardName(d.values)}`.replace(/[\\/:*?"<>|]+/g, ' ').trim();
  const ready = card.saved && card.slug === d.slug;
  const get = async (make: () => Promise<Blob>, name: string) => {
    try {
      await hand(await make(), name);
    } catch (e) {
      notify.error('Bild nicht erstellt', errorMessage(e));
    }
  };
  return (
    <SectionCard
      title="QR-Code"
      icon={QrCode}
      actions={
        <>
          <IconButton icon={Smartphone} label="Bild fürs iPhone laden (Hochformat mit Karte)" isDisabled={!ready} onPress={() => void get(() => phoneImage(cardView(d, { photo: !!d.photo, logo: !!logo }), url, photo, center), `${file} iPhone.png`)} data-testid="card-phone-image" />
          <IconButton icon={Download} label="QR-Code laden (PNG)" isDisabled={!ready} onPress={() => void get(() => qrPng(url, center), `${file} QR-Code.png`)} data-testid="card-qr-download" />
        </>
      }
    >
      <div className="space-y-4">
        <div className="mx-auto w-full max-w-60 overflow-hidden rounded-xl bg-white">{src ? <img src={src} alt={`QR-Code zu ${url}`} className="block w-full" data-testid="card-qr" /> : <div className="aspect-square" />}</div>
        <RadioGroup label="In der Mitte" value={center.img ? d.center : 'none'} onChange={(v) => set({ center: v })} options={[...(photo ? [{ value: 'photo' as const, label: 'Foto' }] : []), ...(logo ? [{ value: 'logo' as const, label: 'Logo' }] : []), { value: 'none' as const, label: 'Nichts' }]} />
        {!ready ? <p className="text-sm text-[var(--muted)]">Zum Laden zuerst speichern.</p> : !card.enabled ? <p className="text-sm text-[var(--muted)]" data-testid="card-qr-off">Die Karte ist ausgeschaltet. Der QR-Code funktioniert, sobald sie öffentlich ist.</p> : null}
      </div>
    </SectionCard>
  );
}

function Preview({ html }: { html: (theme: 'light' | 'dark') => string }) {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [height, setHeight] = useState(560);
  return (
    <SectionCard title="Vorschau" icon={Eye} actions={<Tabs variant="pills" label="Vorschau" selected={theme} onChange={setTheme} tabs={[{ key: 'light', label: 'Hell' }, { key: 'dark', label: 'Dunkel' }]} />}>
      {/* ohne Skripte (sandbox); gleiche Herkunft nur, um die Höhe zu messen */}
      <iframe
        title="Vorschau der Visitenkarte"
        sandbox="allow-same-origin"
        srcDoc={html(theme)}
        tabIndex={-1}
        onLoad={(e) => setHeight(e.currentTarget.contentDocument?.querySelector('main')?.offsetHeight ?? 560)}
        style={{ height }}
        className="pointer-events-none block w-full rounded-2xl border border-[var(--border)]"
        data-testid="card-preview"
      />
    </SectionCard>
  );
}

/** Öffentliche Karten der anderen (nur Administration): ausschalten, z. B. nach einem Austritt */
function Team() {
  const { api } = useApp();
  const list = useLoad(() => api.businessCard.team(), [api]);
  const [ask, setAsk] = useState<TeamCard | null>(null);
  if (!list.value?.length) return null;
  return (
    <SectionCard title="Karten im Team" icon={Users}>
      <ul className="space-y-1" data-testid="card-team">
        {list.value.map((t) => (
          <li key={t.userId} className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate text-sm">{t.name}</span>
            <IconButton icon={ExternalLink} size="sm" label={`Karte von ${t.name} öffnen`} onPress={() => window.open(t.url, '_blank', 'noopener')} />
            <IconButton icon={CircleOff} size="sm" label={`Karte von ${t.name} ausschalten`} onPress={() => setAsk(t)} />
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!ask}
        title="Karte ausschalten?"
        message={`Die Visitenkarte von ${ask?.name ?? ''} ist danach nicht mehr öffentlich. ${ask?.name ?? ''} kann sie selbst wieder einschalten.`}
        onClose={() => setAsk(null)}
        onConfirm={async () => {
          const t = ask!;
          setAsk(null);
          try {
            await api.businessCard.disable(t.userId);
            notify.success('Karte ausgeschaltet');
            list.reload();
          } catch (e) {
            notify.error('Nicht ausgeschaltet', errorMessage(e));
          }
        }}
      />
    </SectionCard>
  );
}
