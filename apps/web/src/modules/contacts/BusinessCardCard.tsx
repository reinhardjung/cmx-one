/**
 * Visitenkarte am eigenen Kontakt (22.12.2026, Reiny, Regel 116): erscheint nur beim Kontakt eines Benutzers („Das bin
 * ich“), für die Person selbst und die Administration. Angaben kommen aus dem Kontakt, hier wird nur gewählt, was
 * sichtbar ist; sofort gespeichert wie die Newsletter-Karte. Die Vorschau zeichnet dieselbe Funktion wie die
 * öffentliche Seite. Link und QR-Code führen zu /user/<Anzeigename> (27.12.2026); das Fenster dazu ist BusinessCardDialog.
 */
import { cardName, cardPageHtml, CARD_SLUG_HINT, CARD_SLUG_RE, cardView, randomCardSlug, type BusinessCard, type BusinessCardInput } from '@cmx/contracts';
import { Check, Checkbox, ConfirmDialog, Download, ExternalLink, IconButton, IdCard, notify, RadioGroup, RefreshCw, SectionCard, Smartphone, SwitchField, Tabs, TextField, useTheme } from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { CopyField } from '../shared/CopyField';
import { loadImage, logoColor, phoneImage, qrPng, squarePhoto } from './business-card-images';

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

interface Loaded {
  contactId: string;
  card: BusinessCard;
  /** Kontaktbild, zugeschnitten */
  photo: string | null;
  photoImg: HTMLImageElement | null;
  logo: { url: string; img: HTMLImageElement } | null;
}
const input = ({ card, photo, logo }: Loaded): BusinessCardInput => ({ enabled: card.enabled, slug: card.slug, shown: card.shown, color: (logo && logoColor(logo.img)) ?? card.color, center: card.center, photo });

/**
 * Eine Karte für Kachel und Fenster; null, wenn der Kontakt keine hat oder sie noch lädt.
 * version: Stand des Kontakts; nach dem Speichern des Kontakts wird neu geladen.
 */
export function useBusinessCard(contactId: string | undefined, version: number | undefined) {
  const { api } = useApp();
  const [s, setS] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!contactId) return setS(null);
    let alive = true;
    let logoUrl: string | null = null;
    void (async () => {
      let card = await api.businessCard.get(contactId);
      if (!card) return void (alive && setS(null));
      const content = (id: string | null) => (id ? api.files.content(id).catch(() => null) : null);
      const [photoBlob, logoBlob] = await Promise.all([content(card.photoFileId), content(card.logoFileId)]);
      const photo = photoBlob ? await squarePhoto(photoBlob).catch(() => null) : null;
      const photoImg = photo ? await loadImage(jpeg(photo)).catch(() => null) : null;
      let logo: Loaded['logo'] = null;
      if (logoBlob && alive) {
        logoUrl = URL.createObjectURL(logoBlob);
        const url = logoUrl;
        logo = await loadImage(url).then((img) => ({ img, url }), () => null);
      }
      // Vorschlag für die erste Karte: Farbe aus dem Logo, in der Mitte das Foto, sonst das Logo
      if (!card.saved) card = { ...card, color: (logo && logoColor(logo.img)) ?? card.color, center: photo ? 'photo' : logo ? 'logo' : 'none' };
      // neues oder entferntes Kontaktbild in die Karte übernehmen
      else if (!card.photoCurrent && (photo || !card.photoFileId) && alive) card = await api.businessCard.save(contactId, input({ contactId, card, photo, photoImg, logo }), card.version).catch(() => card!);
      if (alive) setS({ contactId, card, photo, photoImg, logo });
    })().catch((e) => alive && notify.error('Visitenkarte nicht geladen', errorMessage(e)));
    return () => {
      alive = false;
      if (logoUrl) URL.revokeObjectURL(logoUrl);
    };
  }, [api, contactId, version]);

  const view = useMemo(() => {
    if (!s) return null;
    const v = cardView(s.card.data, s.card);
    return { ...v, photo: v.photo && !!s.photo, logo: v.logo && !!s.logo };
  }, [s]);
  if (!s || !view || !contactId || s.contactId !== contactId) return null;

  const { card } = s;
  const url = card.url;
  const center = { kind: card.center, img: card.center === 'photo' ? s.photoImg : card.center === 'logo' ? (s.logo?.img ?? null) : null };
  const save = async (patch: Partial<BusinessCardInput>) => {
    setBusy(true);
    try {
      const next = await api.businessCard.save(contactId, { ...input(s), ...patch }, card.version);
      setS({ ...s, card: next });
      return true;
    } catch (e) {
      notify.error('Visitenkarte nicht geändert', errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { card, photo: s.photo, photoImg: s.photoImg, logo: s.logo, view, url, center, busy, save };
}
export type LoadedCard = NonNullable<ReturnType<typeof useBusinessCard>>;

export function BusinessCardCard({ value }: { value: LoadedCard }) {
  const { card, view, url, center, busy, save } = value;
  const [tab, setTab] = useState<'card' | 'shown' | 'qr'>('card');
  const load = async (make: () => Promise<Blob>, what: string) => {
    try {
      await hand(await make(), `Visitenkarte ${cardName(view)} ${what}.png`.replace(/[\\/:*?"<>|]+/g, ' '));
    } catch (e) {
      notify.error('Bild nicht erstellt', errorMessage(e));
    }
  };
  return (
    <SectionCard
      title="Visitenkarte"
      icon={IdCard}
      actions={
        card.saved ? (
          <>
            {card.enabled ? <IconButton icon={ExternalLink} label="Karte öffnen" onPress={() => window.open(url, '_blank', 'noopener')} data-testid="card-open" /> : null}
            <IconButton icon={Smartphone} label="Bild fürs iPhone laden" onPress={() => void load(() => phoneImage(view, url, value.photoImg, center), 'iPhone')} data-testid="card-phone-image" />
            <IconButton icon={Download} label="QR-Code laden" onPress={() => void load(() => qrPng(url, center), 'QR-Code')} data-testid="card-qr-download" />
          </>
        ) : undefined
      }
    >
      <div className="space-y-4" data-testid="business-card" data-no-enter-save>
        <div data-testid="card-enabled">
          <SwitchField label="Öffentlich, ohne Anmeldung" checked={card.enabled} onChange={(enabled) => void save({ enabled })} isDisabled={busy} />
        </div>
        {card.saved ? <CopyField value={url} label="Link kopieren" testId="card-url" /> : null}
        <Tabs
          variant="pills"
          label="Visitenkarte"
          selected={tab}
          onChange={setTab}
          tabs={[{ key: 'card', label: 'Karte' }, { key: 'shown', label: 'Sichtbar' }, { key: 'qr', label: 'QR-Code' }]}
        />
        {tab === 'card' ? (
          <CardPreview value={value} />
        ) : tab === 'shown' ? (
          <ul className="space-y-2.5" data-testid="card-items">
            {card.data.items.map((i) => (
              <li key={i.key}>
                <Checkbox
                  label={
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {i.label}
                      {i.text ? <span className="text-[var(--muted)]"> · {i.text}</span> : null}
                    </span>
                  }
                  checked={card.shown.includes(i.key)}
                  onChange={(on) => void save({ shown: on ? [...card.shown, i.key] : card.shown.filter((k) => k !== i.key) })}
                  isDisabled={busy}
                />
              </li>
            ))}
          </ul>
        ) : card.saved ? (
          <>
            <CardQr url={url} center={center} />
            {!card.enabled ? (
              <p className="text-sm text-[var(--muted)]" data-testid="card-qr-off">
                Der QR-Code funktioniert, sobald die Karte öffentlich ist.
              </p>
            ) : null}
            <RadioGroup
              label="In der Mitte"
              value={center.img ? card.center : 'none'}
              onChange={(v) => void save({ center: v })}
              isDisabled={busy}
              options={[...(value.photoImg ? [{ value: 'photo' as const, label: 'Foto' }] : []), ...(value.logo ? [{ value: 'logo' as const, label: 'Logo' }] : []), { value: 'none' as const, label: 'Nichts' }]}
            />
            <Slug key={card.slug} current={card.slug} base={card.baseUrl.replace(/^https?:\/\//, '')} busy={busy} onSave={(slug) => save({ slug })} />
          </>
        ) : (
          <p className="text-sm text-[var(--muted)]">Link und QR-Code gibt es, sobald die Karte öffentlich ist.</p>
        )}
      </div>
    </SectionCard>
  );
}

export function CardPreview({ value: { view, photo, logo } }: { value: LoadedCard }) {
  const theme = useTheme().resolved;
  const html = cardPageHtml(view, { photo: photo ? jpeg(photo) : '', logo: logo?.url ?? '', vcf: '#', theme });
  const [height, setHeight] = useState(560);
  return (
    // ohne Skripte (sandbox); gleiche Herkunft nur, um die Höhe zu messen
    <iframe
      title="Vorschau der Visitenkarte"
      sandbox="allow-same-origin"
      srcDoc={html}
      tabIndex={-1}
      onLoad={(e) => setHeight(e.currentTarget.contentDocument?.querySelector('main')?.offsetHeight ?? 560)}
      style={{ height }}
      className="pointer-events-none block w-full rounded-2xl border border-[var(--border)]"
      data-testid="card-preview"
    />
  );
}

export function CardQr({ url, center: { kind, img } }: { url: string; center: Parameters<typeof qrPng>[1] }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let u: string | null = null;
    void qrPng(url, { kind, img }, 600).then(
      (b) => {
        if (!alive) return;
        u = URL.createObjectURL(b);
        setSrc(u);
      },
      () => undefined,
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [url, kind, img]);
  return <div className="mx-auto w-full max-w-56 overflow-hidden rounded-xl bg-white">{src ? <img src={src} alt={`QR-Code zu ${url}`} className="block w-full" data-testid="card-qr" /> : <div className="aspect-square" />}</div>;
}

/** Weitere Adresse unter karte.<Domain>; eine neue macht Links und gedruckte QR-Codes mit ihr ungültig: erst nach Rückfrage */
function Slug({ current, base, busy, onSave }: { current: string; base: string; busy: boolean; onSave: (slug: string) => Promise<boolean> }) {
  const [slug, setSlug] = useState(current);
  const [ask, setAsk] = useState<string | null>(null);
  const ok = CARD_SLUG_RE.test(slug);
  const apply = () => ok && slug !== current && !busy && setAsk(slug);
  return (
    <div onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && apply()}>
      <TextField
        label={`Zweite Adresse ${base}…`}
        value={slug}
        onChange={(v) => setSlug(v.toLowerCase().replace(/\s+/g, '-'))}
        error={ok ? undefined : CARD_SLUG_HINT}
        maxLength={40}
        autoCapitalize="none"
        spellCheck={false}
        endContent={
          slug !== current ? (
            <IconButton icon={Check} size="sm" label="Adresse übernehmen" isDisabled={!ok || busy} onPress={apply} data-testid="card-slug-apply" />
          ) : (
            <IconButton icon={RefreshCw} size="sm" label="Neue zufällige Adresse" isDisabled={busy} onPress={() => setAsk(randomCardSlug())} data-testid="card-renew" />
          )
        }
        data-testid="card-slug"
      />
      <ConfirmDialog
        open={!!ask}
        title="Adresse ändern?"
        message="Links und QR-Codes mit der bisherigen zweiten Adresse funktionieren danach nicht mehr. Der Link mit dem Anzeigenamen bleibt."
        confirmLabel="Adresse ändern"
        pending={busy}
        onClose={() => setAsk(null)}
        onConfirm={() => void onSave(ask!).then(() => setAsk(null))}
      />
    </div>
  );
}
