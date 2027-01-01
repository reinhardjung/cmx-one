import { countryDetails, countryName, REGION_COUNTRIES, COUNTRY_MODULES, CUSTOM_FIELD_TYPE_LABEL, currenciesFor, currencyLabel, moduleDefaultCurrency, selectedCountries, DEFAULT_RECEIPT_PRINT, LETTER_PROFILES, RECEIPT_TYPE_ORDER, type CustomFieldDefinition, type CustomFieldType, type DateFormat, type LetterProfile, type ReceiptPrintSettings, payrexxInstance, PAYREXX_INSTANCE_ERROR } from '@cmx/contracts';
import { SpamSettingsPanel } from '../modules/mail/SpamSettingsPanel';
import { EmployeeSettingsPanel } from '../modules/employee/EmployeeSettingsPanel';
import { ApiKeysPanel } from './ApiKeysPanel';
import { ClaudeSettingsPanel } from './ClaudeSettingsPanel';
import { RECEIPT_TYPE_LABEL } from '../modules/receipts/receiptPdf';
import { BankAccountsPanel } from '../modules/payments/BankAccounts';
import { SigningSettings } from '../modules/receipts/Signing';
import { SmsSettingsPanel } from '../modules/contacts/Sms';
import { AlarmSettingsPanel } from '../modules/contacts/Alarms';
import { MailSettingsPanel } from '../modules/receipts/Delivery';
import { AccountingSettingsPanel } from '../modules/payments/AccountingSettings';
import { SendersPanel } from '../modules/senders/SendersPanel';
import { ReceiptInboxesPanel } from '../modules/receipts/ReceiptInboxesPanel';
import { TicketInboxesPanel } from '../modules/projects/TicketMail';
import { SlaCalendarPanel } from '../modules/projects/SlaCalendar';
import { CalendarSyncPanel } from '../modules/projects/CalendarSync';
import { BookingSettingsPanel, BookingSurchargePanel } from '../modules/projects/BookingSettings';
import { AddressBooksPanel } from '../modules/contacts/AddressBooks';
import { MailboxPanel, WeatherSettingsPanel } from './DashboardInfoSettings';
import { SignalSettingsPanel } from './Signals';
import { MapSettingsPanel } from './MapSettingsPanel';
import { BackupSettingsPanel } from '../modules/misc/Backup';
import { ShopSettingsPanel } from '../modules/articles/ShopSettings';
import { PayrexxSettingsPanel } from '../modules/receipts/Payrexx';
import { ReceiptMailEditor } from '../modules/receipts/ReceiptMailEditor';
import { WpTemplatePanel } from '../modules/server/WpTemplate';
import { Button, Dialog, IconButton, notify, SelectField, TextField, Trash2, useTheme, Tabs, useFormat, ForbiddenState, Settings } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../app/context';
import { MODULES, moduleOfRoute, settingsInstalled } from '../app/nav';
import { useRoute } from '../app/router';
import { errorMessage } from '../app/hooks';
import { LightTextField } from '../modules/shared/RichTextField';

const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: 'dd.MM.yyyy', label: 'TT.MM.JJJJ (26.11.2026)' },
  { value: 'dd.MM.yy', label: 'TT.MM.JJ (26.11.26)' },
  { value: 'yyyy-MM-dd', label: 'JJJJ-MM-TT (2026-11-26)' },
];

export type SettingsTab = 'general' | 'addressBooks' | 'calendar' | 'contacts' | 'articles' | 'banks' | 'receipts' | 'accounting' | 'tickets' | 'shop' | 'senders' | 'sms' | 'mailbox' | 'spam' | 'signals' | 'ai' | 'employee' | 'wordpress' | 'backup';

const TAB_LABEL: Record<SettingsTab, string> = {
  general: 'Allgemein',
  addressBooks: 'Adressbücher',
  calendar: 'Kalender',
  contacts: 'Zusatzfelder Kontakte',
  articles: 'Artikel',
  banks: 'Banken',
  receipts: 'Belege',
  accounting: 'Buchhaltung',
  tickets: 'Tickets',
  shop: 'Online-Shop',
  senders: 'E-Mail-Absender',
  sms: 'SMS und Alarmierung',
  mailbox: 'Postfach',
  spam: 'MailScan',
  signals: 'Töne und Hinweise',
  ai: 'KI-Zugang',
  employee: 'KI-Mitarbeiter',
  wordpress: 'WordPress-Vorlage',
  backup: 'Sicherung',
};
const ALL_TABS = Object.keys(TAB_LABEL) as SettingsTab[];
/** Original CMX One: „Einstellungen · Modul“ – je Modul die passenden Bereiche; Start (gemeinsamer Einstieg) enthält alle. */
const MODULE_TABS: Record<string, SettingsTab[]> = {
  start: ALL_TABS,
  business: ['addressBooks', 'contacts', 'articles', 'banks', 'receipts', 'accounting', 'senders', 'sms'],
  projects: ['calendar'],
  meeting: ['calendar', 'mailbox', 'spam', 'signals'],
  tickets: ['tickets', 'signals'],
  server: ['senders', 'sms', 'ai', 'wordpress'],
  assistant: ['employee'],
  system: ['backup'],
  shop: ['articles', 'shop', 'senders'],
};
/** Beschreibung je Modul (Original: AreaPanels) */
const MODULE_TEXT: Record<string, string> = {
  start: 'Der gemeinsame Einstieg mit Deiner Übersicht über die CMX-Arbeitsbereiche.',
  business: 'Der Bereich für Kontakte, Artikel und Belege sowie die verbundenen Dateien, Projekte, Server und Instanzen.',
  projects: 'Dein Projektbereich mit Zuständigkeiten, Fortschritt und Terminen.',
  tickets: 'Der eigene Arbeitsbereich für Tickets.',
  files: 'Deine gemeinsame Bibliothek für Dateien, Bilder und Videos.',
  server: 'Dein Bereich für Server, Instanzen und wiederverwendbare Snippets.',
  meeting: 'Der Arbeitsbereich für Besprechungen.',
  system: 'Systemverwaltung: Daten und Sicherungen (Backup). Die Einrichtung der Sicherung gehört hierher.',
  shop: 'Dein Shop mit den zugehörigen Websites.',
};

const HOME_COUNTRIES = REGION_COUNTRIES.map((c) => ({ value: c, label: `${c} – ${countryName(c)}` }));

export function SettingsDialog({ open, onClose, initialTab }: { open: boolean; onClose: () => void; initialTab?: SettingsTab }) {
  const route = useRoute();
  const mod = moduleOfRoute(route.segments.join('/'), route.params.get('module'));
  const [showAll, setShowAll] = useState(false);
  const own = MODULE_TABS[mod.key] ?? [];
  const { settings, updateSettings, session } = useApp();
  const visibleTabs = ALL_TABS.filter((t) => settingsInstalled(t, settings.packages) && (showAll || own.includes(t) || t === initialTab));
  const can = useCan();
  const fmt = useFormat();
  const { mode, setMode } = useTheme();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [dateFormat, setDateFormat] = useState<DateFormat>(settings.dateFormat);
  const [country, setCountry] = useState(settings.defaultCountry);
  const [saving, setSaving] = useState(false);
  const manage = can('settings.manage');
  useEffect(() => {
    if (!open) return;
    setShowAll(false);
    const first = initialTab ?? ALL_TABS.find((t) => settingsInstalled(t, settings.packages) && (MODULE_TABS[mod.key] ?? []).includes(t));
    if (first) setTab(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);
  // Link in einem Bereich der offenen Einstellungen (z. B. zum Postfach): dorthin wechseln, auch beim zweiten Mal
  useEffect(() => {
    const go = (e: Event) => {
      const t = (e as CustomEvent<SettingsTab | undefined>).detail;
      if (t) setTab(t);
    };
    window.addEventListener('cmx:open-settings', go);
    return () => window.removeEventListener('cmx:open-settings', go);
  }, []);
  const active = visibleTabs.includes(tab) ? tab : visibleTabs[0];
  useEffect(() => {
    if (open) {
      setDateFormat(settings.dateFormat);
      setCountry(settings.defaultCountry);
    }
  }, [open, settings]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Einstellungen · ${showAll ? MODULES[0]!.label : mod.label}`}
      size="half"
      testId="settings-dialog"
      footer={
        active === 'general' ? (
          <>
            <Button onPress={onClose}>Schliessen</Button>
            <Button
              variant="primary"
              isDisabled={!manage}
              isPending={saving}
              data-testid="settings-save"
              onPress={async () => {
                setSaving(true);
                try {
                  await updateSettings({ dateFormat, defaultCountry: country });
                  notify.success('Einstellungen gespeichert');
                  onClose();
                } catch (e) {
                  notify.error('Speichern fehlgeschlagen', errorMessage(e));
                } finally {
                  setSaving(false);
                }
              }}
            >
              Speichern
            </Button>
          </>
        ) : (
          <Button onPress={onClose}>Schliessen</Button>
        )
      }
    >
      <p className="text-[13px] text-[var(--muted)] mb-3" data-testid="settings-context">
        {MODULE_TEXT[showAll ? 'start' : mod.key] ?? `Der Arbeitsbereich ${mod.label}.`}
      </p>
      {visibleTabs.length ? (
        <Tabs label="Einstellungsbereiche" selected={active!} onChange={setTab} tabs={visibleTabs.map((k) => ({ key: k, label: TAB_LABEL[k] }))} />
      ) : (
        <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center" data-testid="settings-placeholder">
          <Settings size={24} strokeWidth={1.5} className="mx-auto text-[var(--muted)]" aria-hidden />
          <h3 className="mt-3 font-semibold">Einstellungen für {mod.label} sind noch nicht festgelegt.</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">Welche Einstellungen Du hier benötigst, legen wir gemeinsam fest. Allgemeine Einstellungen findest Du unter Start.</p>
          <Button className="mt-4" variant="outline" onPress={() => (setShowAll(true), setTab('general'))} data-testid="settings-show-all">
            Einstellungen von Start öffnen
          </Button>
        </div>
      )}
      <div className="mt-4">
        {active === 'general' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Datumsformat (systemweit)" value={dateFormat} onChange={(v) => v && setDateFormat(v)} options={DATE_FORMATS} required isDisabled={!manage} data-testid="date-format" />
            <div>
              <SelectField label="Land" value={country} onChange={(v) => v && setCountry(v)} options={HOME_COUNTRIES} required isDisabled={!manage} data-testid="home-country" />
              <p className="mt-1 text-xs text-[var(--muted)]" data-testid="home-country-details">
                {countryDetails(country, country === settings.defaultCountry ? settings.timeZone : undefined)}
              </p>
            </div>
            <SelectField
              label="Darstellung (persönlich)"
              value={mode}
              onChange={(v) => v && setMode(v)}
              required
              options={[
                { value: 'system', label: 'Wie System' },
                { value: 'light', label: 'Hell' },
                { value: 'dark', label: 'Dunkel' },
              ]}
            />
            <div className="text-sm text-[var(--muted)] self-end pb-2">Vorschau: {fmt.date('2026-11-26')}</div>
            {!manage ? <p className="sm:col-span-2 text-sm text-[var(--muted)]">Systemeinstellungen kann nur ein Admin ändern.</p> : null}
            <div className="sm:col-span-2 border-t border-[var(--border)] pt-4">
              <WeatherSettingsPanel manage={manage} />
            </div>
            <div className="sm:col-span-2 border-t border-[var(--border)] pt-4">
              <MapSettingsPanel manage={manage} />
            </div>
          </div>
        ) : active === 'backup' ? (
          <BackupSettingsPanel />
        ) : active === 'ai' ? (
          <div className="space-y-5">
            <ApiKeysPanel />
            {session.user.role === 'admin' ? <ClaudeSettingsPanel /> : null}
          </div>
        ) : active === 'employee' ? (
          manage ? <EmployeeSettingsPanel /> : <ForbiddenState what="die Einstellungen des KI-Mitarbeiters" />
        ) : active === 'wordpress' ? (
          <WpTemplatePanel manage={manage} />
        ) : active === 'mailbox' ? (
          <MailboxPanel />
        ) : active === 'spam' ? (
          <SpamSettingsPanel manage={manage} onLeave={onClose} />
        ) : active === 'signals' ? (
          <SignalSettingsPanel />
        ) : active === 'addressBooks' ? (
          <AddressBooksPanel onLeave={onClose} />
        ) : active === 'calendar' ? (
          <div className="space-y-6">
            <CalendarSyncPanel />
            <div className="border-t border-[var(--border)] pt-4">
              <BookingSettingsPanel />
            </div>
            <BookingSurchargePanel />
          </div>
        ) : active === 'banks' ? (
          <BankAccountsPanel onLeave={onClose} />
        ) : active === 'receipts' ? (
          <div className="space-y-5">
            <ModuleCurrencyEditor module="receipts" manage={manage} />
            <ReceiptPrintEditor manage={manage} />
            <ReceiptMailEditor manage={manage} />
            <PayrexxSettingsPanel manage={manage} />
            <SigningSettings manage={manage} />
            <MailSettingsPanel />
            {manage ? <ReceiptInboxesPanel onLeave={onClose} /> : null}
          </div>
        ) : active === 'accounting' ? (
          session.user.role === 'admin' ? <AccountingSettingsPanel /> : <ForbiddenState what="die Einstellungen der Buchhaltung" />
        ) : active === 'senders' ? (
          manage ? <SendersPanel onLeave={onClose} /> : <ForbiddenState what="die E-Mail-Absender" />
        ) : active === 'sms' ? (
          manage ? (
            <div className="space-y-6">
              <SmsSettingsPanel />
              <div className="border-t border-[var(--border)] pt-4">
                <AlarmSettingsPanel />
              </div>
            </div>
          ) : (
            <ForbiddenState what="die SMS- und Alarm-Einstellungen" />
          )
        ) : active === 'shop' ? (
          manage ? <ShopSettingsPanel /> : <ForbiddenState what="die Einstellungen des Online-Shops" />
        ) : active === 'tickets' ? (
          <div className="space-y-6">
            <SlaCalendarPanel manage={manage} />
            {manage ? <TicketInboxesPanel onLeave={onClose} /> : <ForbiddenState what="die Verwaltung der E-Mail-Eingänge" />}
          </div>
        ) : active === 'articles' ? (
          <div className="space-y-5">
            <ModuleCurrencyEditor module="articles" manage={manage} />
            {manage ? <CustomFieldsEditor module="articles" key="articles" /> : <ForbiddenState what="die Verwaltung der Zusatzfelder" />}
          </div>
        ) : !active ? null : manage ? (
          <CustomFieldsEditor module="contacts" key="contacts" />
        ) : (
          <ForbiddenState what="die Verwaltung der Zusatzfelder" />
        )}
      </div>
    </Dialog>
  );
}

function CustomFieldsEditor({ module }: { module: CustomFieldDefinition['module'] }) {
  const { api } = useApp();
  const [defs, setDefs] = useState<CustomFieldDefinition[]>([]);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CustomFieldType>('text');
  const load = () => api.customFields.list(module).then(setDefs, (e) => notify.error('Laden fehlgeschlagen', errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);
  return (
    <div className="space-y-3" data-testid="custom-fields">
      <p className="text-sm text-[var(--muted)]">Zusatzfelder erscheinen im Editor unter „Zusatzfelder“. Werte werden relational gespeichert (keine JSON-Felder).</p>
      <ul className="space-y-2">
        {defs.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-xl border border-[var(--border)] px-3 py-2">
            <span className="flex-1 text-sm font-medium">{d.label}</span>
            <span className="text-xs text-[var(--muted)]">{CUSTOM_FIELD_TYPE_LABEL[d.type]}</span>
            <IconButton icon={Trash2} label={`${d.label} löschen`} size="sm" onPress={() => void api.customFields.remove(d.id).then(load)} />
          </li>
        ))}
        {defs.length === 0 ? <li className="text-sm text-[var(--muted)]">Noch keine Zusatzfelder.</li> : null}
      </ul>
      <div className="grid gap-2 sm:grid-cols-[1fr_180px_auto] items-end">
        <TextField label="Neues Feld" value={label} onChange={setLabel} placeholder="z. B. Lieblingsfarbe" data-testid="cf-label" />
        <SelectField
          label="Typ"
          value={type}
          required
          onChange={(v) => v && setType(v)}
          options={(Object.keys(CUSTOM_FIELD_TYPE_LABEL) as CustomFieldType[]).map((t) => ({ value: t, label: CUSTOM_FIELD_TYPE_LABEL[t] }))}
          data-testid="cf-type"
        />
        <Button
          variant="primary"
          isDisabled={!label.trim()}
          data-testid="cf-add"
          onPress={async () => {
            try {
              await api.customFields.save({ module, label: label.trim(), type, sortOrder: defs.length });
              setLabel('');
              await load();
            } catch (e) {
              notify.error('Feld konnte nicht angelegt werden', errorMessage(e));
            }
          }}
        >
          Hinzufügen
        </Button>
      </div>
    </div>
  );
}

/** G40: Druckvorlage der Belege – Briefprofil und Fusstext je Belegart, MWST-befreit-Hinweis, AGB. */
function ReceiptPrintEditor({ manage }: { manage: boolean }) {
  const { settings, updateSettings } = useApp();
  const [d, setD] = useState<ReceiptPrintSettings>(() => ({ ...structuredClone(DEFAULT_RECEIPT_PRINT), ...structuredClone(settings.receiptPrint ?? {}) }));
  const [saving, setSaving] = useState(false);
  const setType = (t: keyof ReceiptPrintSettings['types'], patch: Partial<ReceiptPrintSettings['types'][typeof t]>) => setD({ ...d, types: { ...d.types, [t]: { ...d.types[t], ...patch } } });
  return (
    <div className="space-y-4" data-testid="receipt-print-settings">
      <p className="text-sm text-[var(--muted)]">
        Briefprofil = Fensterkuvert und Fensterseite der Empfängeradresse. Belege über fünf Seiten werden automatisch als C4 gedruckt. Zeilen in <code>**…**</code> erscheinen fett; ein leerer Fusstext übernimmt den der Rechnung.
      </p>
      {RECEIPT_TYPE_ORDER.map((t) => (
        <div key={t} className="grid gap-3 sm:grid-cols-[180px_1fr] items-start" data-testid={`print-type-${t}`}>
          <SelectField label={RECEIPT_TYPE_LABEL[t]} value={d.types[t].profile} onChange={(v) => v && setType(t, { profile: v as LetterProfile })} options={LETTER_PROFILES} required isDisabled={!manage} data-testid={`print-profile-${t}`} />
          <LightTextField label="Fusstext" rows={2} value={d.types[t].footer} onChange={(v) => setType(t, { footer: v })} disabled={!manage} placeholder={t === 'invoice' ? '' : 'leer = wie Rechnung'} data-testid={`print-footer-${t}`} />
        </div>
      ))}
      <LightTextField label="Hinweis bei nicht MWST-pflichtigen Belegen" rows={2} value={d.exemptNote} onChange={(v) => setD({ ...d, exemptNote: v })} disabled={!manage} hint="Erscheint statt der MWST-Nummer, wenn ein Beleg keine Mehrwertsteuer enthält." data-testid="print-exempt" />
      <LightTextField label="AGB / Hinweis am Belegende" rows={3} value={d.terms} onChange={(v) => setD({ ...d, terms: v })} disabled={!manage} data-testid="print-terms" />
      <div className="grid gap-3 sm:grid-cols-2" data-testid="print-payrexx">
        <TextField
          label="Payrexx-Instanz"
          value={d.payrexxInstance}
          onChange={(v) => setD({ ...d, payrexxInstance: v })}
          disabled={!manage}
          placeholder="meinefirma oder https://meinefirma.payrexx.com"
          error={payrexxInstance(d.payrexxInstance) === null ? PAYREXX_INSTANCE_ERROR : undefined}
          data-testid="print-payrexx-instance"
        />
        <TextField label="Payrexx-Terminal-ID" value={d.payrexxTerminalId} onChange={(v) => setD({ ...d, payrexxTerminalId: v })} disabled={!manage} maxLength={255} data-testid="print-payrexx-terminal" />
      </div>
      <p className="-mt-2 text-xs text-[var(--muted)]">Bei eingerichteter Payrexx-Instanz zeigen offene ausgehende Rechnungen „Online bezahlen“ und darüber einen QR-Code für den offenen Betrag (Kreditkarte, TWINT etc.). Das PDF löst keine Zahlung aus.</p>
      <div className="flex justify-end gap-2">
        <Button onPress={() => setD({ ...structuredClone(DEFAULT_RECEIPT_PRINT), payrexxInstance: d.payrexxInstance, payrexxTerminalId: d.payrexxTerminalId })} isDisabled={!manage}>
          Standardtexte
        </Button>
        <Button
          variant="primary"
          isDisabled={!manage || payrexxInstance(d.payrexxInstance) === null}
          isPending={saving}
          data-testid="print-save"
          onPress={async () => {
            setSaving(true);
            try {
              await updateSettings({ receiptPrint: d });
              setD((x) => ({ ...x, payrexxInstance: payrexxInstance(x.payrexxInstance) ?? x.payrexxInstance, payrexxTerminalId: x.payrexxTerminalId.trim() }));
              notify.success('Druckvorlage gespeichert');
            } catch (e) {
              notify.error('Speichern fehlgeschlagen', errorMessage(e));
            } finally {
              setSaving(false);
            }
          }}
        >
          Speichern
        </Button>
      </div>
      {!manage ? <p className="text-sm text-[var(--muted)]">Die Druckvorlage kann nur ein Admin ändern.</p> : null}
    </div>
  );
}

/** Altversion „Einstellungen · Artikel/Belege → Standardwährung“: Auswahl aus den Währungen der Länderauswahl. */
function ModuleCurrencyEditor({ module, manage }: { module: 'articles' | 'receipts'; manage: boolean }) {
  const { settings, updateSettings } = useApp();
  const current = moduleDefaultCurrency(settings, module);
  const options = currenciesFor(selectedCountries(settings.moduleCountries, module)).map((c) => ({ value: c, label: currencyLabel(c) }));
  return (
    <section aria-label={`Standardwährung ${COUNTRY_MODULES[module]}`} className="max-w-sm">
      <SelectField
        label={`Standardwährung für neue ${module === 'articles' ? 'Artikel' : 'Belege'}`}
        value={current}
        required
        options={options}
        isDisabled={!manage}
        data-testid={`default-currency-${module}`}
        onChange={async (v) => {
          if (!v || v === current) return;
          try {
            await updateSettings({ moduleCurrencies: { ...settings.moduleCurrencies, [module]: v } });
            notify.success(`Standardwährung ${v} gespeichert`);
          } catch (e) {
            notify.error('Speichern fehlgeschlagen', errorMessage(e));
          }
        }}
      />
      <p className="mt-1 text-xs text-[var(--muted)]">Zur Auswahl stehen die Währungen der Länder unter Nachschlagetabellen → {COUNTRY_MODULES[module]} → Länder.</p>
    </section>
  );
}
