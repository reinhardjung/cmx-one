import {
  ADDRESS_KIND_LABEL,
  normalizeDeliveryFlag,
  ADDRESS_POINT_FIELDS,
  regionsFor,
  channelLabelLookup,
  CONTACT_STATUS,
  contactChannels,
  canPortal,
  contactListName,
  type Activity,
  type Address,
  type AddressKind,
  type ChannelType,
  type CommunicationChannel,
  type ContactInput,
  type ContactStatus,
  type ContactPerson,
  customerNumberFor } from '@cmx/contracts';
import { DateField,
  Building2,
  Button,
  Checkbox,
  ClipboardList,
  ArrowDown,
  ArrowUp,
  Download,
  GitMerge,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  cx,
  Plus,
  LoadingState,
  Mail,
  MapPin,
  namePaste,
  splitName,
  newId,
  notify,
  NumberField,
  SectionCard,
  SelectField,
  SubCard,
  TextField,
  todayIso,
  nowTime,
  Trash2,
  User,
  Users,
  Video,
  useFormat,
  Tags,
  FolderKanban,
  ChoiceMenu,
  IdCard,
  MessageSquare,
  Network,
  Phone,
  Send,
  Globe,
  DoorOpen,
  Share2,
  X,
  FileText,
} from '@cmx/core';
import { openMailCompose, pageInstalled } from '../../app/nav';
import { useMemo, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { NotesCard } from '../shared/NotesCard';
import { ActivityArticleSelect, useArticles, ContactField, CustomFieldsCard, DateWithToday, LookupField, LookupLabelField, TimeWithNow, UserField, useProjects, invalidateContactCache, useCountryOptions, announceContact } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { saveBlob } from '../files/FileContent';
import { EditorActions } from '../shared/EditorActions';
import { MailHistoryCard } from '../mail/MailHistory';
import { NewsletterCard } from '../newsletter/Newsletter';
import { BusinessCardCard, useBusinessCard } from './BusinessCardCard';
import { BusinessCardDialog } from './BusinessCardDialog';
import { ContactReportCard } from './ContactReportCard';
import { FleetCard } from './ContactFleet';
import { AddressMap, AddressStreetField, lookupCountries, useGeoInfo } from './AddressGeo';
import { ContactPhoto } from './ContactPhoto';
import { ContactMergeDialog } from './ContactMergeDialog';
import { useEditor } from '../shared/useEditor';
import { insertPositions, revealPosition } from '../receipts/PositionCard';
import { ContactPeopleCard } from './ContactPeople';
import { AiCard } from '../shared/AiCard';
import { VisitorsCard } from '../server/WebsiteStats';
import { EditorAside } from '../shared/EditorAside';
import { SmsDialog } from './Sms';
import { AddressBookCard, invalidateAddressBooks, SyncConflictBanner, useAddressBooks } from './AddressBooks';
import { MeetingInviteDialog } from '../misc/MeetingInviteDialog';

export { emptyContact } from './contactModel';
import { emptyContact } from './contactModel';
import { downloadContactVCard } from './vcardExport';
import { LightText, LightTextField } from '../shared/RichTextField';

const newPerson = (isDefault: boolean): ContactPerson => ({
  id: newId(),
  isDefault,
  salutationId: null,
  firstName: '',
  lastName: '',
  jobTitle: '',
  department: '',
  role: '',
  greeting: '',
  birthday: null,
  label: '',
  channels: [],
});
const newAddress = (countryCode = 'CH'): Address => ({
  id: newId(),
  kind: 'business',
  isDelivery: false,
  street: '',
  houseNumber: '',
  addition: '',
  poBox: '',
  postalCode: '',
  city: '',
  countryCode,
  region: '',
  label: '',
  latitude: null,
  longitude: null,
});
const newActivity = (): Activity => ({ id: newId(), service: '', product: '', durationHours: null, info: '', date: todayIso(), time: nowTime(), billable: true, billed: false, source: 'manual', articleId: null });
/** Eintrag in einer Liste verschieben (Altversion: Reihenfolge der Tätigkeiten per Ziehen/Pfeiltasten). */
const moveItem = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x!);
  return next;
};

const CHANNEL_TYPES: { value: ChannelType; label: string }[] = [
  { value: 'email', label: 'E-Mail' },
  { value: 'phone', label: 'Telefon' },
  { value: 'mobile', label: 'Mobil' },
  { value: 'fax', label: 'Fax' },
  { value: 'website', label: 'Webseite' },
  { value: 'messenger', label: 'Messenger' },
  { value: 'social', label: 'Soziales Netzwerk' },
  { value: 'other', label: 'Andere' },
];
/** Neue Kanäle wie in der Altversion: E-Mail/Telefon/Web „Geschäftlich“ vorbelegt, Dienste leer zur Auswahl. */
const newChannel = (type: ChannelType, channels: CommunicationChannel[]): CommunicationChannel => ({
  id: newId(),
  type,
  value: '',
  isDefault: !channels.some((c) => c.type === type),
  label: channelLabelLookup(type) === 'contact.channelPurpose' ? 'Geschäftlich' : '',
});
const CHANNEL_INPUT: Partial<Record<ChannelType, 'email' | 'url' | 'tel' | 'text'>> = { email: 'email', website: 'url', social: 'url', messenger: 'text', other: 'text' };
// Entscheid 07.12.2026: Kanäle nur als Symbole in einer Zeile (Beschriftung als Tooltip)
const ADD_CHANNEL: { type: ChannelType; label: string; icon: typeof Mail }[] = [
  { type: 'email', label: 'E-Mail', icon: Mail },
  { type: 'phone', label: 'Telefon', icon: Phone },
  { type: 'messenger', label: 'Messenger', icon: MessageSquare },
  { type: 'social', label: 'Soziales Netzwerk', icon: Share2 },
  { type: 'website', label: 'Webseite', icon: Globe },
];
/** Zeile der Kopfkarte: umbricht nach der Breite der Karte, nicht des Fensters */
const HEAD_ROW = 'grid gap-3 grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-4';
const ADDRESS_KINDS = (Object.keys(ADDRESS_KIND_LABEL) as AddressKind[]).map((value) => ({ value, label: ADDRESS_KIND_LABEL[value] }));

/** Name aus der Auswahl in die Felder der gewählten Kontaktart */
const typedName = (name: string, kind: ContactInput['kind']): Partial<ContactInput> => {
  if (!name) return {};
  if (kind === 'organization') return { companyName: name };
  const parts = splitName(name);
  return { firstName: parts?.first ?? name, lastName: parts?.last ?? '' };
};
const changedName = (d: ContactInput, name: string) => Object.entries(typedName(name, d.kind)).some(([k, v]) => d[k as keyof ContactInput] !== v);

export function ContactEditor({ id }: { id: string }) {
  const { api, session, lookups, settings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  // Tätigkeit: Artikel-Bezug aus der gewählten Dienstleistung (sonst Produkt) – 17.12.2026
  const articles = useArticles();
  const articleIdOf = (kind: 'service' | 'product', title: string) => (title ? articles.find((x) => x.kind === kind && x.title === title)?.id ?? null : null);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'start';
  const catParam = route.params.get('cat')?.trim().toLocaleLowerCase('de-CH') || '';
  const catId = catParam ? lookups.find((l) => l.type === 'contact.category' && l.active && l.label.toLocaleLowerCase('de-CH') === catParam)?.id : undefined;
  const kindRaw = route.params.get('kind');
  // Lieferanten sind meist Firmen: ohne Angabe als Organisation anlegen
  const kindParam = kindRaw === 'organization' || (!kindRaw && catParam === 'lieferant') ? 'organization' : 'person';
  // „Neue Person“ aus den Ansprechpartnern einer Organisation: Organisation vorbelegen
  const orgParam = route.params.get('org');
  // Klick auf das eigene Bild ohne eigenen Kontakt (Regel 116): „Das bin ich“ mit Name und E-Mail vorbelegt
  const me = (): Partial<ContactInput> => {
    const names = session.user.displayName.trim().split(/\s+/);
    const lastName = names.length > 1 ? names.pop()! : '';
    const firstName = names.join(' ');
    return { isMe: true, firstName, lastName, persons: [{ ...newPerson(true), firstName, lastName, channels: session.user.email ? [{ ...newChannel('email', []), value: session.user.email }] : [] }] };
  };
  // „Kontakt hinzufügen“ aus einer Auswahl (Regel 170): eingetippter Name; `pick` meldet den neuen Kontakt an das Feld zurück
  const nameParam = id === 'new' ? (route.params.get('name')?.trim() ?? '') : '';
  const pick = id === 'new' ? route.params.get('pick') : null;
  const service = useMemo(
    () => ({
      get: api.contacts.get.bind(api.contacts),
      save: async (input: Parameters<typeof api.contacts.save>[0]) => {
        const saved = await api.contacts.save(input);
        if (pick && !input.id) announceContact(pick, saved.id);
        return saved;
      },
    }),
    [api, pick],
  );
  const ed = useEditor(service, id, () => ({ ...emptyContact(session.user.id, kindParam), ...typedName(nameParam, kindParam), ...(route.params.get('me') ? me() : {}), organizationId: kindParam === 'person' && orgParam ? orgParam : null, ...(catId ? { categoryIds: [catId] } : {}), customerNumber: customerNumberFor() }));
  const projects = useProjects();
  const { books } = useAddressBooks();
  const [mergeOpen, setMergeOpen] = useState(false);
  const [smsOpen, setSmsOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const netscanInput = useRef<HTMLInputElement>(null);
  const [netscanBusy, setNetscanBusy] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  // Tätigkeit „SMS“ erst nach dem Schliessen des Dialogs nachladen (Neuladen würde den Dialog neu aufbauen)
  const smsSent = useRef(false);
  const d = ed.draft;
  // Regel 116: nur beim Kontakt eines Benutzers, für ihn selbst und die Administration
  const businessCard = useBusinessCard(ed.record?.kind === 'person' ? ed.record.id : undefined, ed.record?.version);
  // Altversion: Länderauswahl der Kontakte; gespeicherte Länder ausserhalb der Auswahl bleiben erhalten
  const countryOptions = useCountryOptions('contacts', (ed.record?.addresses ?? []).map((a) => a.countryCode));
  const levelText = d.levelId ? lookups.find((l) => l.id === d.levelId)?.description ?? '' : '';
  // Original: „Geschäftlicher Kontakt“ bzw. „Privater Kontakt“ (privates Adressbuch)
  const book = books?.find((b) => b.id === d.addressBookId);
  const privateBook = book?.kind === 'private';
  // 17.12.2026: Hinweis auf den Abgleich, wenn das Adressbuch mit dem Mailserver (Stalwart) abgeglichen wird
  const syncedBook = !!book?.sync?.enabled;
  const ro = !can('contacts.write');
  const back = () => navigate(href('contacts', mod));
  const err = (f: string) => ed.fieldErrors[f];
  const set = ed.update;
  const geo = useGeoInfo();

  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Kontakt" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;

  const title = ed.isNew ? (d.kind === 'organization' ? 'Neue Organisation' : 'Neuer Kontakt') : contactListName({ ...d, displayName: d.displayName });
  const setPersons = (persons: ContactPerson[]) => set({ persons });
  const statusField = (
    <SelectField
      label="Status"
      required
      value={d.status}
      onChange={(v) => v && set({ status: v as ContactStatus })}
      isDisabled={ro}
      options={(Object.keys(CONTACT_STATUS) as ContactStatus[]).map((k) => ({ value: k, label: CONTACT_STATUS[k].label }))}
      data-testid="contact-status"
    />
  );
  const customerSinceField = <DateField label="Kunde seit" value={d.customerSince ?? ''} onChange={(v) => set({ customerSince: v || null })} disabled={ro} data-testid="field-customer-since" />;
  const customerNumberField = <TextField label="KundenNr." value={d.customerNumber} onChange={(v) => set({ customerNumber: v })} disabled={ro} />;
  /** Kanalzeilen (E-Mail, Telefon, Messenger …) – für Ansprechpartner und die allgemeinen Kontaktdaten der Organisation (G11). */
  const channelEditor = (channels: CommunicationChannel[], onChange: (next: CommunicationChannel[]) => void, errAt: (j: number) => string | undefined, testScope?: string) => {
    // Regel 152: Kundenportal je E-Mail-Adresse; die übrigen Zeilen lassen den Platz frei, damit alle Felder gleich breit bleiben
    const portalAt = (ch: CommunicationChannel) => canPortal(ch) && (!ro || !!ch.portal);
    const portalColumn = pageInstalled('receipts', settings.packages) && !d.isOwnCompany && channels.some(portalAt);
    return (
    <div className="space-y-2 @container" data-testid={testScope}>
      {channels.map((ch, j) => {
        const upCh = (patch: Partial<CommunicationChannel>) => onChange(channels.map((c) => (c.id === ch.id ? { ...c, ...patch } : c)));
        const labelType = channelLabelLookup(ch.type);
        return (
          <div key={ch.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @md:grid-cols-[120px_130px_minmax(0,1fr)_auto] gap-2 items-start" data-testid="channel-row">
            <SelectField
              aria-label="Kanal"
              value={ch.type}
              required
              onChange={(v) => v && upCh({ type: v, portal: false, label: channelLabelLookup(v) === channelLabelLookup(ch.type) ? ch.label : channelLabelLookup(v) === 'contact.channelPurpose' ? 'Geschäftlich' : '' })}
              options={CHANNEL_TYPES}
              isDisabled={ro}
            />
            {labelType ? (
              <LookupLabelField
                type={labelType}
                aria-label={ch.type === 'messenger' || ch.type === 'social' ? 'Dienst' : 'Art'}
                placeholder={ch.type === 'messenger' || ch.type === 'social' ? 'Dienst' : 'Art'}
                value={ch.label ?? ''}
                onChange={(v) => upCh({ label: v })}
                disabled={ro}
                testId="channel-label"
              />
            ) : (
              <span />
            )}
            <div className="order-last col-span-3 @md:order-none @md:col-span-1">
              <TextField
                aria-label={CHANNEL_TYPES.find((t) => t.value === ch.type)?.label}
                type={CHANNEL_INPUT[ch.type] ?? 'tel'}
                placeholder={ch.type === 'messenger' ? 'Nummer oder Benutzername' : ch.type === 'social' ? 'Profil-Adresse' : undefined}
                value={ch.value}
                onChange={(v) => upCh({ value: v })}
                error={errAt(j)}
                disabled={ro}
                data-testid={`channel-${ch.type}`}
                endContent={ch.type === 'email' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ch.value) ? <IconButton icon={Send} label={`Mail an ${ch.value} schreiben`} size="sm" variant="ghost" onPress={() => openMailCompose(ch.value)} data-testid="channel-mail" /> : undefined}
              />
            </div>
            <div className="flex items-center gap-1">
              {portalColumn && portalAt(ch) ? (
                <IconButton
                  icon={DoorOpen}
                  size="sm"
                  label={ch.portal ? 'Kundenportal ist freigeschaltet' : 'Kundenportal freischalten'}
                  aria-pressed={!!ch.portal}
                  onPress={() => upCh({ portal: !ch.portal })}
                  isDisabled={ro}
                  className={cx('border border-[var(--accent)]', ch.portal ? 'bg-[var(--accent)] text-[var(--accent-foreground)]' : 'text-[var(--accent)]')}
                  data-testid="channel-portal"
                />
              ) : portalColumn ? (
                <span className="w-9 md:w-8" aria-hidden />
              ) : null}
              {!ro ? <IconButton icon={Trash2} label="Kanal entfernen" size="sm" onPress={() => onChange(channels.filter((c) => c.id !== ch.id))} tooltip={false} /> : null}
            </div>
          </div>
        );
      })}
      {!ro ? (
        <div className="flex flex-nowrap items-center gap-1" data-testid="add-channel-row">
          {ADD_CHANNEL.map((a) => (
            <IconButton key={a.type} icon={a.icon} size="sm" variant="ghost" label={`${a.label} hinzufügen`} onPress={() => onChange([...channels, newChannel(a.type, channels)])} data-testid={`add-${a.type}`} />
          ))}
        </div>
      ) : null}
    </div>
    );
  };
  const setAddresses = (addresses: Address[]) => set({ addresses: normalizeDeliveryFlag(addresses) });
  /** „+“ oben fügt am Schluss an, „+“ neben einer Adresse direkt darunter (Regel 141) */
  const addAddress = (afterId?: string) => {
    const added = newAddress(countryOptions[0]?.value);
    setAddresses(insertPositions(d.addresses, [added], afterId));
    if (afterId) revealPosition(added.id);
  };

  /** Altversion: „Diesen Kontakt als vCard herunterladen“ – gespeicherter Stand inkl. Kontaktbild. */
  /** Netzwerkdokumentation aus cmx-netscan: ZIP hochladen, PDF erzeugen, herunterladen, in Dateien ablegen */
  const createNetscanDoc = async (file: File | undefined) => {
    if (!file || !ed.record) return;
    setNetscanBusy(true);
    try {
      const r = await api.contacts.netscan(ed.record.id, file);
      saveBlob(await api.files.content(r.fileId), r.name);
      notify.success('Netzwerkdokumentation erstellt', `${r.devices} Geräte, ${r.findings} Hinweise. Sie liegt auch in Dateien → Netzwerkdokumentationen.`);
      ed.reload();
    } catch (e) {
      notify.error('Netzwerkdokumentation nicht erstellt', errorMessage(e));
    } finally {
      setNetscanBusy(false);
      if (netscanInput.current) netscanInput.current.value = '';
    }
  };
  const exportVCard = async () => {
    const c = ed.record;
    if (!c) return;
    try {
      await downloadContactVCard(api, c, lookups);
    } catch (e) {
      notify.error('vCard-Export fehlgeschlagen', errorMessage(e));
    }
  };
  /** Kundenbericht (20.12.2026): letzter 25. bis heute als PDF, liegt danach auch in Dateien → Kundenberichte */
  const downloadReport = async () => {
    const c = ed.record;
    if (!c) return;
    setReportBusy(true);
    try {
      const { fileId, name } = await api.contacts.report(c.id);
      saveBlob(await api.files.content(fileId), name);
      notify.success('Kundenbericht erstellt', 'Er liegt auch in Dateien → Kundenberichte.');
    } catch (e) {
      notify.error('Kundenbericht nicht erstellt', errorMessage(e));
    } finally {
      setReportBusy(false);
    }
  };
  const save = async () => {
    const saved = await ed.save();
    if (saved) {
      invalidateContactCache();
      invalidateAddressBooks(); // Anzahl Kontakte je Buch
    }
    if (saved && ed.isNew) navigate(href(`contacts/${saved.id}`, mod), { replace: true });
  };

  /** 1.13 wie Altversion: Videochat aus dem Kontakt jetzt starten oder planen */


  return (
    <div className="pb-6" data-testid="contact-editor">
      <EditorHeader
        title={title || 'Kontakt'}
        subtitle={`${privateBook ? 'Privater Kontakt' : 'Geschäftlicher Kontakt'}${syncedBook ? ' · wird mit dem Mailserver (inkl. iPhone) synchronisiert' : ''}`}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('contacts/new', mod), { force: true })}
        addLabel="Kontakt: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : save}
        saving={ed.saving}
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Kontakt"
            readOnly={ro}
            canDelete={can('contacts.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {ed.isNew ? (
                  <IconButton icon={Video} label="Meeting" isDisabled data-testid="start-video" />
                ) : (
                  <IconButton
                    icon={Video}
                    label="Meeting starten oder planen, Link per E-Mail, SMS oder WhatsApp"
                    isDisabled={ro}
                    onPress={() => (ed.dirty ? notify.warning('Ungespeicherte Änderungen', 'Bitte zuerst speichern, damit nach dem Meeting nichts verloren geht.') : setMeetingOpen(true))}
                    data-testid="start-video"
                  />
                )}
                <IconButton icon={MessageSquare} label="SMS oder WhatsApp senden" isDisabled={ed.isNew || ro} onPress={() => setSmsOpen(true)} data-testid="send-sms" />
                {businessCard ? <IconButton icon={IdCard} label="Visitenkarte zeigen und senden" onPress={() => setCardOpen(true)} data-testid="show-card" /> : null}
                <IconButton
                  icon={Network}
                  label={netscanBusy ? 'Netzwerkdokumentation wird erstellt …' : 'Netzwerkdokumentation aus cmx-netscan (ZIP) erstellen'}
                  isDisabled={ed.isNew || ro || ed.dirty || netscanBusy || !can('files.write')}
                  onPress={() => netscanInput.current?.click()}
                  data-testid="netscan-doc"
                />
                <input ref={netscanInput} type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={(e) => void createNetscanDoc(e.target.files?.[0])} data-testid="netscan-file" />
              </>
            }
            afterDuplicate={<IconButton icon={GitMerge} label="Mit anderem Kontakt zusammenführen" isDisabled={ed.isNew || ro || ed.dirty || !can('contacts.delete')} onPress={() => setMergeOpen(true)} data-testid="open-merge" />}
            exports={
              <>
                {session.user.role === 'admin' ? <IconButton icon={FileText} label="Kundenbericht als PDF" isDisabled={ed.isNew || ed.dirty || reportBusy} onPress={() => void downloadReport()} data-testid="contact-report" /> : null}
                <IconButton icon={Download} label="Kontakt als vCard exportieren" isDisabled={ed.isNew || ed.dirty} onPress={() => void exportVCard()} data-testid="export-vcard" />
              </>
            }
            onDuplicate={(rid) => api.contacts.duplicate(rid)}
            onArchive={(rid, a) => api.contacts.setArchived(rid, a)}
            onRemove={(rid, v) => api.contacts.remove(rid, v).then(() => invalidateContactCache())}
            onDuplicated={(nid) => navigate(href(`contacts/${nid}`, mod))}
            onDone={back}
            archiveHint="Archivierte Kontakte erscheinen nicht mehr in der Standardliste."
            testIdPrefix="contact"
          />
        }
      />
      {ed.conflict ? (
        <div role="alert" className="mb-4 rounded-xl border border-[var(--warning)] bg-[var(--warning-soft)] p-3 text-sm flex items-center justify-between gap-3" data-testid="conflict-banner">
          Dieser Kontakt wurde zwischenzeitlich geändert. Lade den aktuellen Stand und übernimm Deine Änderungen erneut.
          <Button size="sm" onPress={ed.reload}>
            Neu laden
          </Button>
        </div>
      ) : null}
      {ed.record?.sync?.conflict ? (
        <SyncConflictBanner
          contact={ed.record}
          onResolved={(c) => {
            invalidateContactCache();
            if (c) ed.reload();
            else back();
          }}
        />
      ) : null}

      {/* Stammdaten */}
      <section className="cmx-card p-4 md:p-6 mb-4" aria-label="Stammdaten">
        <div className="flex flex-col md:flex-row gap-6">
          <ContactPhoto fileId={d.photoFileId} kind={d.kind} onChange={(id) => set({ photoFileId: id })} disabled={ro} />
          <div className="@container flex-1 min-w-0 space-y-3">
            <div className={cx(HEAD_ROW, d.kind === 'person' ? '@min-[53rem]:grid-cols-[240px_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]' : '@min-[53rem]:grid-cols-[240px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_144px]')}>
              <SelectField
                label="Kontaktart"
                required
                value={d.kind}
                isDisabled={ro}
                onChange={(v) => v && set({ kind: v, ...(ed.isNew && nameParam && !changedName(d, nameParam) ? { companyName: '', firstName: '', lastName: '', ...typedName(nameParam, v) } : {}), isMe: v === 'person' ? d.isMe : false, isOwnCompany: v === 'organization' ? d.isOwnCompany : false })}
                options={[
                  { value: 'person', label: 'Person' },
                  { value: 'organization', label: 'Organisation' },
                ]}
                data-testid="field-kind"
              />
              <TextField
                label="Anzeigename"
                required
                className={d.kind === 'organization' ? '@2xl:col-span-2 @min-[53rem]:col-span-1' : undefined}
                value={d.displayName}
                onChange={(v) => set({ displayName: v })}
                placeholder={contactListName({ ...d, displayName: '' }) || undefined}
                error={err('displayName')}
                disabled={ro}
                data-testid="field-displayName"
              />
              {d.kind === 'person' ? (
                <>
                  <TextField label="Vorname" value={d.firstName} onChange={(v) => set({ firstName: v })} disabled={ro} {...namePaste('first')} data-testid="field-firstName" />
                  <TextField label="Nachname" value={d.lastName} onChange={(v) => set({ lastName: v })} disabled={ro} {...namePaste('last')} data-testid="field-lastName" />
                </>
              ) : (
                <>
                  <TextField label="Firma" value={d.companyName} onChange={(v) => set({ companyName: v })} disabled={ro} data-testid="field-companyName" />
                  <TextField label="Website" type="url" value={d.website} onChange={(v) => set({ website: v })} disabled={ro} className="@2xl:col-span-3 @min-[53rem]:col-span-1" />
                  <LookupField label="Gesellschaftsform" type="contact.legalForm" value={d.legalFormId} onChange={(v) => set({ legalFormId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="field-legalForm" />
                </>
              )}
            </div>
            {/* Reiny 27.12.2026: zwei Zeilen, Kennzeichen zuerst, kurze Felder schmal; Status und „Kunde seit“ bei beiden Arten gleich breit */}
            {d.kind === 'person' ? (
              <div className={cx(HEAD_ROW, '@min-[53rem]:grid-cols-[240px_minmax(0,2fr)_136px_minmax(0,1fr)_144px]')}>
                <div className="@md:col-span-2 @2xl:col-span-4 @min-[53rem]:col-span-1 self-end @min-[53rem]:pb-2.5">
                  <Checkbox label="Das bin ich" checked={d.isMe} onChange={(v) => set({ isMe: v })} isDisabled={ro} data-testid="flag-isMe" />
                  {err('isMe') ? <p role="alert" className="text-xs text-[var(--danger)] mt-1">{err('isMe')}</p> : null}
                </div>
                <ContactField label="Organisation" value={d.organizationId} onChange={(v) => set({ organizationId: v })} filter={(c) => c.kind === 'organization'} disabled={ro} testId="field-organization" />
                {customerSinceField}
                {customerNumberField}
                {statusField}
              </div>
            ) : (
              <div className={cx(HEAD_ROW, '@min-[72rem]:grid-cols-[240px_136px_136px_minmax(156px,1fr)_minmax(192px,1fr)_minmax(72px,1fr)_144px]')}>
                <div className="@md:col-span-2 @min-[72rem]:col-span-1 self-end @md:pb-2.5">
                  <Checkbox label="Unsere Firma / Belegaussteller" checked={d.isOwnCompany} onChange={(v) => set({ isOwnCompany: v })} isDisabled={ro} data-testid="flag-isOwnCompany" />
                  {err('isOwnCompany') ? <p role="alert" className="text-xs text-[var(--danger)] mt-1 max-w-md">{err('isOwnCompany')}</p> : null}
                </div>
                <DateField label="Firmengründung" value={d.foundedOn ?? ''} onChange={(v) => set({ foundedOn: v || null })} disabled={ro} />
                {customerSinceField}
                {customerNumberField}
                <TextField label="MWST-Nr." value={d.vatNumber} onChange={(v) => set({ vatNumber: v })} placeholder="CHE-123.456.789 MWST" disabled={ro} data-testid="field-vatNumber" />
                <TextField label="HR-ID" value={d.hrId} onChange={(v) => set({ hrId: v })} disabled={ro} />
                {statusField}
              </div>
            )}
          </div>
        </div>
      </section>

      {/*
        Ein Raster: Kommunikation | Adressen | Seitenspalte (über beide Zeilen), darunter Tätigkeiten/Notizen
        direkt anschliessend – keine Lücke, wenn die Seitenspalte länger ist (zweite Zeile 1fr nimmt den Rest).
        DOM-Reihenfolge = Reihenfolge auf schmalen Bildschirmen (R19).
      */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 xl:grid-rows-[auto_1fr] items-start" data-testid="contact-layout">
        {/* G10: Kommunikation, Ansprechpartner und Adressen untereinander über zwei Spalten – keine Leerflächen zwischen Karten */}
        {/* Original CMX One: Kommunikation und Adressen nebeneinander */}
        <div className="grid gap-4 lg:grid-cols-2 items-start xl:col-span-2 min-w-0" data-testid="contact-primary">
        {/* Kommunikation */}
        <SectionCard title="Kommunikation" icon={Mail} onAdd={ro ? undefined : () => setPersons([...d.persons, newPerson(d.persons.length === 0)])} addLabel="Ansprechpartner hinzufügen">
          {d.kind === 'organization' && (d.channels ?? []).length > 0 ? (
            /* G11: allgemeine Kontaktdaten der Organisation – Entscheid 07.12.2026: Kontaktdaten gehören zu den Ansprechpartnern,
               „Allgemein“ erscheint nur noch für bereits erfasste Daten (lassen sich bearbeiten und entfernen) */
            <div className="mb-4" data-testid="org-channels">
              <h4 className="text-sm font-semibold mb-2 inline-flex items-center gap-1.5">
                <Building2 size={15} aria-hidden /> Allgemein
              </h4>
              {channelEditor(d.channels ?? [], (channels) => set({ channels }), (j) => err(`channels.${j}`), 'org-channel-list')}
            </div>
          ) : null}
          {d.persons.length === 0 && !(d.kind === 'organization' && (d.channels ?? []).length > 0) ? <p className="text-sm text-[var(--muted)]">Noch keine Kontaktdaten.</p> : null}
          <div className="space-y-3">
            {d.persons.map((p, i) => {
              const up = (patch: Partial<ContactPerson>) => setPersons(d.persons.map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
              return (
                <SubCard
                  key={p.id}
                  testId="person-card"
                  title={[p.firstName, p.lastName].map((x) => x.trim()).filter(Boolean).join(' ') || `Ansprechpartner ${i + 1}`}
                  icon={User}
                  isDefault={p.isDefault}
                  onRemove={ro ? undefined : () => setPersons(d.persons.filter((x) => x.id !== p.id))}
                  actions={!p.isDefault && !ro ? <button type="button" className="shrink-0 whitespace-nowrap text-xs text-[var(--accent)] font-normal" onClick={() => setPersons(d.persons.map((x) => ({ ...x, isDefault: x.id === p.id })))}>als Standard</button> : null}
                >
                  <FormGrid cols={3}>
                    <LookupField label="Anrede" type="contact.salutation" value={p.salutationId} onChange={(v) => up({ salutationId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
                    <TextField label="Vorname" value={p.firstName} onChange={(v) => up({ firstName: v })} disabled={ro} {...namePaste('first')} />
                    <TextField label="Nachname" value={p.lastName} onChange={(v) => up({ lastName: v })} disabled={ro} {...namePaste('last')} />
                    <TextField label="Berufsbezeichnung" value={p.jobTitle} onChange={(v) => up({ jobTitle: v })} disabled={ro} />
                    <TextField label="Abteilung" value={p.department} onChange={(v) => up({ department: v })} disabled={ro} />
                    <TextField label="Funktion" value={p.role} onChange={(v) => up({ role: v })} disabled={ro} />
                  </FormGrid>
                  <FormGrid cols={2} className="mt-3">
                    <TextField label="Ansprache" value={p.greeting} onChange={(v) => up({ greeting: v })} disabled={ro} />
                    <DateField label="Geburtsdatum" value={p.birthday ?? ''} onChange={(v) => up({ birthday: v || null })} disabled={ro} />
                  </FormGrid>
                  <TextField label="Kurzinfo" className="mt-3" value={p.label} onChange={(v) => up({ label: v })} disabled={ro} data-testid="person-info" />
                  <div className="mt-3">{channelEditor(p.channels, (channels) => up({ channels }), (j) => err(`persons.${i}.channels.${j}`))}</div>
                </SubCard>
              );
            })}
          </div>
        </SectionCard>

        {/* Adressen (R19: nicht im Kommunikationsmenü) */}
        <SectionCard title="Adressen" icon={MapPin} onAdd={ro ? undefined : () => addAddress()} addLabel="Adresse hinzufügen">
          {d.addresses.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Adressen.</p> : null}
          {/* Entscheid 07.12.2026: Adressen neben der Kommunikation – Adresskarten untereinander */}
          <div className="grid gap-3">
            {d.addresses.map((a, i) => {
              // 1.4: Kartenpunkt gilt nur für die ausgewählte Verzeichnisadresse – Änderung von Strasse/Nummer/PLZ/Ort/Land verwirft ihn
              const up = (patch: Partial<Address>) =>
                setAddresses(
                  d.addresses.map((x) =>
                    x.id !== a.id ? x : { ...x, ...patch, ...(!('latitude' in patch) && ADDRESS_POINT_FIELDS.some((k) => k in patch && patch[k] !== x[k]) ? { latitude: null, longitude: null } : {}) },
                  ),
                );
              return (
                <div key={a.id} data-position-id={a.id}>
                <SubCard testId="address-card" title={<ChoiceMenu label="Adressart" value={a.kind} options={ADDRESS_KINDS} onChange={(v) => up({ kind: v })} isDisabled={ro} testId="addr-kind" />} icon={Building2} actions={ro ? null : <IconButton icon={Plus} label={`Adresse unter Adresse ${i + 1} hinzufügen`} onPress={() => addAddress(a.id)} variant="outline" size="sm" data-testid="add-address-below" />} onRemove={ro ? undefined : () => setAddresses(d.addresses.filter((x) => x.id !== a.id))}>
                  <div className="grid gap-3 grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <AddressStreetField
                      address={a}
                      ro={ro}
                      lookup={lookupCountries(geo).includes(a.countryCode)}
                      onChange={(v) => up({ street: v })}
                      onSelect={(s) => up({ street: s.street, houseNumber: s.houseNumber, postalCode: s.postalCode, city: s.city, region: s.region, countryCode: s.countryCode, latitude: s.latitude, longitude: s.longitude })}
                    />
                    <TextField label="Nr." value={a.houseNumber} onChange={(v) => up({ houseNumber: v })} disabled={ro} data-testid="addr-no" />
                  </div>
                  <div className="grid gap-3 grid-cols-2 mt-3">
                    <TextField label="Adresszusatz" value={a.addition} onChange={(v) => up({ addition: v })} disabled={ro} />
                    <TextField label="Postfach" value={a.poBox} onChange={(v) => up({ poBox: v })} disabled={ro} />
                  </div>
                  <div className="grid gap-3 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] mt-3">
                    <TextField label="PLZ" value={a.postalCode} onChange={(v) => up({ postalCode: v })} disabled={ro} data-testid="addr-zip" />
                    <TextField label="Ort" value={a.city} onChange={(v) => up({ city: v })} disabled={ro} data-testid="addr-city" />
                  </div>
                  <div className="grid gap-3 grid-cols-2 mt-3">
                    <SelectField label="Land" required value={a.countryCode} onChange={(v) => v && up({ countryCode: v, region: regionsFor(v).includes(a.region) ? a.region : v === a.countryCode ? a.region : '' })} options={countryOptions} isDisabled={ro} error={err(`addresses.${i}.countryCode`)} />
                    {regionsFor(a.countryCode).length ? (
                      <SelectField
                        label={a.countryCode === 'CH' ? 'Kanton' : a.countryCode === 'LI' ? 'Gemeinde' : a.countryCode === 'DE' || a.countryCode === 'AT' ? 'Bundesland' : 'Region'}
                        placeholder="Bitte wählen"
                        value={a.region || null}
                        onChange={(v) => up({ region: v ?? '' })}
                        options={[...regionsFor(a.countryCode), ...(a.region && !regionsFor(a.countryCode).includes(a.region) ? [a.region] : [])].map((r) => ({ value: r, label: r }))}
                        isDisabled={ro}
                        data-testid="addr-region"
                      />
                    ) : (
                      <TextField label="Region" value={a.region} onChange={(v) => up({ region: v })} disabled={ro} data-testid="addr-region" />
                    )}
                  </div>
                  {/* Adressart wird über den Kartentitel gewählt (feste Werte, keine Nachschlagetabelle) */}
                  <TextField label="Kurzinfo" className="mt-3" value={a.label} onChange={(v) => up({ label: v })} disabled={ro} data-testid="addr-info" />
                  <AddressMap address={a} label={a.label || `Adresse ${i + 1}`} info={geo} />
                  {/* Regel 141: nur wählbar, solange es keine andere Lieferadresse gibt */}
                  {a.kind !== 'delivery' ? (
                    <Checkbox label="Auch Lieferadresse" className="mt-3" checked={a.isDelivery} onChange={(v) => up({ isDelivery: v })} isDisabled={ro || d.addresses.some((x) => x.id !== a.id && (x.kind === 'delivery' || x.isDelivery))} data-testid="addr-delivery" />
                  ) : null}
                </SubCard>
                </div>
              );
            })}
          </div>
        </SectionCard>
        </div>

        <EditorAside className="xl:col-start-3 xl:row-start-1 xl:row-span-2" data-testid="contact-side">
          {/* rechte Spalte einheitlich (15.12.2026): zuerst Zuständig, darunter Dateien */}
          <SectionCard title="Zuständig" icon={Users}>
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `contact:${ed.record.id}` : undefined} disabled={ro} />
          {businessCard ? <BusinessCardCard value={businessCard} /> : null}
          {/* Entscheid 07.12.2026: verknüpfte Ansprechpartner in der rechten Spalte, Adressen neben der Kommunikation */}
          {d.kind === 'organization' && ed.record ? <ContactPeopleCard orgId={ed.record.id} mod={mod} ro={ro} /> : null}
          {/* Entscheid 14.12.2026: Kategorien und Stufe oberhalb des Adressbuchs */}
          <div className="grid gap-4 grid-cols-2">
            <SectionCard title="Kategorien" icon={Tags} warm>
              <LookupField label={undefined} type="contact.category" multiple value={d.categoryIds} onChange={(v) => set({ categoryIds: (v as string[]) ?? [] })} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="field-categories" />
            </SectionCard>
            <SectionCard title="Stufe" icon={Tags} warm>
              <LookupField label={undefined} type="contact.level" value={d.levelId} onChange={(v) => set({ levelId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
              {levelText ? (
                <div className="mt-2 text-[var(--muted)]" data-testid="level-description">
                  <LightText value={levelText} className="text-xs" />
                </div>
              ) : null}
            </SectionCard>
          </div>
          {/* Newsletter (Listmonk, 16.12.2026): Listen am Kontakt, sofort gespeichert */}
          {ed.record ? <NewsletterCard contactId={ed.record.id} ro={ro} /> : null}
          {/* Kundenbericht (20.12.2026, Regel 80): aktiv für den Lauf am 25. und Abschnitte, nur Administration */}
          {ed.record ? <ContactReportCard contactId={ed.record.id} ro={ro} /> : null}
          {ed.record ? <FleetCard contactId={ed.record.id} /> : null}
          {/* Besucher aller Websites dieses Kunden (Regel 153) */}
          {ed.record && can('instances.read') ? <VisitorsCard scope={{ contactId: ed.record.id }} /> : null}
          {/* 1.12 Adressbuch (Sichtbarkeit) und Abgleichstatus; R19: Kontaktbeziehungen darunter, vor Projektzuweisungen */}
          <AddressBookCard value={d.addressBookId} onChange={(addressBookId) => set({ addressBookId })} disabled={ro} sync={ed.record?.sync} error={err('addressBookId')} />
          <SectionCard title="Kontaktbeziehungen" icon={Users} onAdd={ro ? undefined : () => set({ relations: [...d.relations, { id: newId(), relatedContactId: '', relationTypeId: null, note: '' }] })} addLabel="Beziehung hinzufügen">
            {d.relations.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Beziehungen.</p> : null}
            <div className="space-y-3">
              {d.relations.map((r) => {
                const up = (patch: Partial<typeof r>) => set({ relations: d.relations.map((x) => (x.id === r.id ? { ...x, ...patch } : x)) });
                return (
                  <SubCard key={r.id} title="Beziehung" icon={Users} onRemove={ro ? undefined : () => set({ relations: d.relations.filter((x) => x.id !== r.id) })}>
                    <div className="space-y-3">
                      <ContactField label="Kontakt" value={r.relatedContactId || null} onChange={(v) => up({ relatedContactId: v ?? '' })} filter={(c) => c.id !== ed.record?.id} disabled={ro} />
                      <LookupField label="Beziehungsart" type="contact.relationType" value={r.relationTypeId} onChange={(v) => up({ relationTypeId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
                    </div>
                  </SubCard>
                );
              })}
            </div>
          </SectionCard>
          {/* G10: nur verknüpfte Projekte, dazu „Projekt verknüpfen“ statt Häkchenliste aller Projekte */}
          <SectionCard title="Projektzuweisungen" icon={FolderKanban}>
            {d.projectIds.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Projekte verknüpft.</p> : null}
            {d.projectIds.length ? (
              <ul className="divide-y divide-[var(--separator)] -mx-1" data-testid="contact-projects">
                {d.projectIds.map((pid) => {
                  const p = projects.find((x) => x.id === pid);
                  return (
                    <li key={pid} className="flex items-center gap-2 px-1 py-1.5" data-testid="contact-project">
                      <FolderKanban size={15} className="text-[var(--muted)] shrink-0" aria-hidden />
                      <a href={href(`projects/${pid}`, 'projects')} className="flex-1 min-w-0 truncate text-sm hover:underline">
                        {p?.name ?? 'Projekt nicht sichtbar'}
                      </a>
                      {!ro ? <IconButton icon={X} size="sm" label={`${p?.name ?? 'Projekt'} lösen`} onPress={() => set({ projectIds: d.projectIds.filter((x) => x !== pid) })} tooltip={false} /> : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {!ro ? (
              <SelectField
                label="Projekt verknüpfen"
                className="mt-3"
                placeholder={projects.some((p) => !d.projectIds.includes(p.id)) ? 'Projekt wählen' : 'Alle Projekte verknüpft'}
                value={null}
                onChange={(v) => v && set({ projectIds: [...d.projectIds, v] })}
                options={projects.filter((p) => !d.projectIds.includes(p.id)).map((p) => ({ value: p.id, label: p.name }))}
                isDisabled={!projects.some((p) => !d.projectIds.includes(p.id))}
                data-testid="contact-project-link"
              />
            ) : null}
          </SectionCard>
          <CustomFieldsCard module="contacts" values={d.customFields} onChange={(customFields) => set({ customFields })} disabled={ro} />
          {ed.record ? <AiCard task="contact" targetId={ed.record.id} /> : null}
        </EditorAside>

        <div className="space-y-4 xl:col-start-1 xl:col-span-2 xl:row-start-2" data-testid="contact-main">
          {ed.record ? <MailHistoryCard addresses={contactChannels(d).filter((c) => c.type === 'email').map((c) => c.value)} /> : null}
          <SectionCard title="Tätigkeiten" icon={ClipboardList} onAdd={ro ? undefined : () => set({ activities: [newActivity(), ...d.activities] })} addLabel="Tätigkeit hinzufügen">
            {d.activities.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Tätigkeiten.</p> : null}
            <div className="space-y-3">
              {d.activities.map((a, i) => {
                const up = (patch: Partial<Activity>) => set({ activities: d.activities.map((x) => (x.id === a.id ? { ...x, ...patch } : x)) });
                return (
                  <SubCard
                    key={a.id}
                    testId="activity-card"
                    title={`Tätigkeit ${i + 1}${a.source === 'videoconference' ? ' · Meeting' : a.source === 'sms' ? ' · SMS' : ''}`}
                    icon={ClipboardList}
                    onRemove={ro ? undefined : () => set({ activities: d.activities.filter((x) => x.id !== a.id) })}
                    actions={
                      ro || d.activities.length < 2 ? null : (
                        <span className="inline-flex">
                          <IconButton icon={ArrowUp} size="sm" label="Tätigkeit nach oben" isDisabled={i === 0} onPress={() => set({ activities: moveItem(d.activities, i, i - 1) })} tooltip={false} data-testid="activity-up" />
                          <IconButton icon={ArrowDown} size="sm" label="Tätigkeit nach unten" isDisabled={i === d.activities.length - 1} onPress={() => set({ activities: moveItem(d.activities, i, i + 1) })} tooltip={false} data-testid="activity-down" />
                        </span>
                      )
                    }
                  >
                    {/* 17.12.2026: Dienstleistung und Produkt direkt aus den Artikeln wählen (kein eigenes Feld „Zugeordneter Artikel“ mehr) */}
                    <div className="grid gap-3 md:grid-cols-[1fr_1fr_200px]">
                      <ActivityArticleSelect label="Dienstleistung" kind="service" value={a.service} onChange={(title) => up({ service: title, articleId: articleIdOf('service', title) ?? articleIdOf('product', a.product) })} disabled={ro} testId="activity-service" />
                      <ActivityArticleSelect label="Produkt" kind="product" value={a.product} onChange={(title) => up({ product: title, articleId: articleIdOf('service', a.service) ?? articleIdOf('product', title) })} disabled={ro} testId="activity-product" />
                      <NumberField label="Dauer (h)" value={a.durationHours} onChange={(v) => up({ durationHours: v })} disabled={ro} />
                    </div>
                    <div className="grid gap-3 md:grid-cols-[1fr_200px] mt-3">
                      <LightTextField label="Info" rows={4} value={a.info} onChange={(v) => up({ info: v })} disabled={ro} data-testid="activity-info" />
                      <div className="space-y-3">
                        <DateWithToday label="Datum" value={a.date} onChange={(v) => up({ date: v ?? todayIso() })} disabled={ro} />
                        <TimeWithNow label="Uhrzeit" value={a.time} onChange={(v) => up({ time: v })} disabled={ro} />
                      </div>
                    </div>
                    <div className="mt-3 flex gap-4">
                      <Checkbox label="Verrechenbar" checked={a.billable} onChange={(v) => up({ billable: v })} isDisabled={ro} data-testid="activity-billable" />
                      <Checkbox label="Verrechnet" checked={a.billed} onChange={(v) => up({ billed: v })} isDisabled={ro} />
                    </div>
                  </SubCard>
                );
              })}
            </div>
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Kontakt „${title}“`} contactId={ed.record?.id ?? null} />
        </div>
      </div>
      <p className="mt-4 text-xs text-[var(--muted)]" data-testid="record-meta">
        Erstellt {ed.record ? fmt.dateTime(ed.record.createdAt) : '–'} · Geändert {ed.record ? fmt.dateTime(ed.record.updatedAt) : '–'}
      </p>
      {meetingOpen && ed.record ? <MeetingInviteDialog contact={ed.record} onClose={() => setMeetingOpen(false)} returnTo={{ path: `contacts/${ed.record.id}`, module: mod }} /> : null}
      {cardOpen && businessCard && ed.record ? <BusinessCardDialog contactId={ed.record.id} value={businessCard} onClose={() => setCardOpen(false)} /> : null}
      {smsOpen && ed.record ? <SmsDialog open contactId={ed.record.id} channels={contactChannels(d)} onClose={() => (setSmsOpen(false), smsSent.current && !ed.dirty && void ed.reload(), (smsSent.current = false))} onSent={() => (smsSent.current = true)} /> : null}
      {mergeOpen && ed.record ? <ContactMergeDialog open aId={ed.record.id} onClose={() => setMergeOpen(false)} onMerged={() => ed.reload()} /> : null}
    </div>
  );
}
