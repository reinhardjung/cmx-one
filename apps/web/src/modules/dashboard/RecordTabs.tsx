import { lightPreview, contactChannels, contactListName, TICKET_STATUS_TEXT, type Article, type Contact, type FileRecord } from '@cmx/contracts';
import {
  Clock,
  Database,
  FileText,
  Files,
  formatBytes,
  formatMoney,
  HardDrive,
  Layers,
  Mail,
  Package,
  Paperclip,
  Phone,
  Receipt,
  Ticket as TicketIcon,
  todayIso,
  Users,
  useFormat,
  type LucideIcon,
} from '@cmx/core';
import { type ReactNode } from 'react';
import { useLookupLabel } from '../../app/context';
import { DashTile } from '../../app/dashboard-config';
import { openMailCompose } from '../../app/nav';
import { href, navigate } from '../../app/router';
import { contactEvents } from '../contacts/ContactDashboard';
import { Badge, IconBox, NameLink, Metric, Panel, EmptyBox, RecordTime } from './DashboardParts';
import { type StartData } from './startData';

/* ------------------------------------------------------------------------------- Kontakte, Artikel, Dateien, Tickets */
function ContactDetails({ c }: { c: Contact | null; fallback?: string }) {
  if (!c) return <span className="text-[10px] text-[var(--muted)]">Keine Kontaktdaten hinterlegt</span>;
  const ch = contactChannels(c);
  const email = ch.find((x) => x.type === 'email')?.value;
  const phone = ch.find((x) => x.type === 'phone' || x.type === 'mobile')?.value;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[var(--muted)] min-w-0">
      {email ? (
        <a className="inline-flex items-center gap-1 hover:text-[var(--accent)] truncate" href={`mailto:${email}`} onClick={(e) => (e.preventDefault(), openMailCompose(email))}>
          <Mail size={12} aria-hidden />
          {email}
        </a>
      ) : null}
      {phone ? (
        <a className="inline-flex items-center gap-1 hover:text-[var(--accent)]" href={`tel:${phone.replace(/[^\d+*#,;]/g, '')}`}>
          <Phone size={12} aria-hidden />
          {phone}
        </a>
      ) : null}
      {!email && !phone ? <span>Keine Kontaktdaten hinterlegt</span> : null}
    </div>
  );
}

export function ContactsTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const fmt = useFormat();
  const today = todayIso();
  const contacts = d.contacts.filter((c) => !c.archived);
  const customers = contacts.filter((c) => c.categoryIds.some((id) => label(id).toLocaleLowerCase('de-CH') === 'kunde'));
  const birthdays = contactEvents(contacts, today).filter((e) => e.type === 'Geburtstag');
  const recent = [...contacts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const recentCustomers = [...customers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const days = (date: string) => Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const row = (c: Contact, extra: ReactNode) => {
    const name = contactListName(c);
    const initials = name
      .split(/\s+/)
      .map((p) => Array.from(p)[0])
      .slice(0, 2)
      .join('');
    return (
      <article key={c.id} className="flex gap-3 py-3 border-b border-[var(--border)] last:border-0 min-w-0" data-testid="dash-contact-row">
        <span className="size-8 shrink-0 rounded-lg grid place-items-center text-[11px] font-semibold text-[var(--accent)] bg-[var(--cmx-icon-tile)]" aria-hidden>
          {initials || <Users size={16} />}
        </span>
        <div className="min-w-0 flex flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold">
            <NameLink onPress={() => navigate(href(`contacts/${c.id}`, 'start'))}>{name}</NameLink>
          </h3>
          <ContactDetails c={c} />
          {extra}
        </div>
      </article>
    );
  };
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="contacts" label="Kontakte" value={contacts.length} detail="Menschen und Organisationen" icon={Users} onPress={() => navigate(href('contacts', 'start'))} />
        <Metric id="customers" label="Kunden" value={customers.length} detail="Kontakte mit der Kategorie Kunde" icon={Users} onPress={() => navigate(href('contacts', 'start'))} />
        <Metric id="birthdays" label="Geburtstage" value={birthdays.length} detail="Hinterlegte Geburtstage" icon={Clock} onPress={() => navigate(href('contacts', 'start'))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel id="birthdays" title="Nächste Geburtstage" description="Die nächsten sechs Geburtstage." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {birthdays.length ? (
            birthdays.slice(0, 6).map((e) =>
              row(
                contacts.find((c) => c.id === e.contactId)!,
                <span className="text-[10px] text-[var(--accent)]">
                  {fmt.date(e.date)} · <span className="text-[var(--muted)]">{days(e.date) === 0 ? 'Heute' : days(e.date) === 1 ? 'Morgen' : `in ${days(e.date)} Tagen`} · {e.years} Jahre</span>
                </span>,
              ),
            )
          ) : (
            <EmptyBox>Noch keine Geburtstage hinterlegt. Du kannst sie im Kontakt ergänzen.</EmptyBox>
          )}
        </Panel>
        <Panel id="recent" title="Zuletzt bearbeitete Kontakte" description="Deine sechs letzten Kontakte im Überblick." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {recent.length ? recent.map((c) => row(c, <RecordTime label="Bearbeitet" value={c.updatedAt} />)) : <EmptyBox>Noch keine Kontakte vorhanden.</EmptyBox>}
        </Panel>
        <Panel id="customers" title="Kunden" description="Die sechs zuletzt bearbeiteten Kundenkontakte." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {recentCustomers.length ? (
            recentCustomers.map((c) =>
              row(
                c,
                <span className="flex flex-wrap gap-1">
                  {c.categoryIds.map((id) => (
                    <span key={id} className="rounded-md bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                      {label(id)}
                    </span>
                  ))}
                </span>,
              ),
            )
          ) : (
            <EmptyBox>Noch keine Kundenkontakte mit Bearbeitungsdatum vorhanden.</EmptyBox>
          )}
        </Panel>
      </div>
    </>
  );
}

function RecordCard({ id, label, icon, tag, children, footer, testId }: { id: string; label: string; icon: LucideIcon; tag?: ReactNode; children: ReactNode; footer: ReactNode; testId: string }) {
  return (
    <DashTile id={id} label={label} transient>
      <article className="rounded-xl border border-[var(--border)] p-4 min-w-0 h-full flex flex-col" data-testid={testId}>
        <header className="flex items-center gap-2 mb-3 pr-8">
          <IconBox icon={icon} />
          {tag ? <span className="ml-auto">{tag}</span> : null}
        </header>
        <div className="flex-1 min-w-0">{children}</div>
        <footer className="mt-3">{footer}</footer>
      </article>
    </DashTile>
  );
}
const Dl = ({ items }: { items: [string, ReactNode, boolean?][] }) => (
  <dl className="mt-3 grid gap-2">
    {items.map(([k, v, big]) => (
      <div key={k}>
        <dt className="text-[10px] text-[var(--muted)]">{k}</dt>
        <dd className={big ? 'text-[15px] font-semibold' : 'text-xs'}>{v}</dd>
      </div>
    ))}
  </dl>
);
const Tag = ({ children }: { children: ReactNode }) => <span className="rounded-md bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">{children}</span>;

export function ArticlesTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const articles = d.articles.filter((a) => !a.archived);
  const price = (a: Article) => (a.variants.find((v) => v.isDefault) ?? a.variants[0])?.salesPrice ?? null;
  const recent = [...articles].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const go = () => navigate(href('articles', 'business'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="articles" label="Artikel" value={articles.length} detail="Artikel in Deinem Bestand" icon={Package} onPress={go} />
        <Metric id="categories" label="Kategorien" value={new Set(articles.flatMap((a) => a.categoryIds)).size} detail="Im Artikelstamm verwendet" icon={Layers} onPress={go} />
        <Metric id="priced" label="Mit Verkaufspreis" value={articles.filter((a) => price(a) != null).length} detail="Artikel mit hinterlegtem Preis" icon={Receipt} onPress={go} />
      </div>
      <Panel id="recent" title="Zuletzt bearbeitete Artikel" description="Die sechs zuletzt bearbeiteten Artikel." onTitlePress={go}>
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))]">
            {recent.map((a) => {
              const v = a.variants.find((x) => x.isDefault) ?? a.variants[0];
              return (
                <RecordCard key={a.id} id={`article-${a.id}`} label={a.title} icon={Package} tag={a.categoryIds[0] ? <Tag>{label(a.categoryIds[0])}</Tag> : null} footer={<RecordTime label="Bearbeitet" value={a.updatedAt} />} testId="dash-article-card">
                  <h3 className="text-[13px] font-semibold">
                    <NameLink onPress={() => navigate(href(`articles/${a.id}`, 'business'))}>{a.title}</NameLink>
                  </h3>
                  <Dl
                    items={[
                      ['Artikelnummer', v?.number || a.number || 'Nicht hinterlegt'],
                      ['Verkaufspreis', price(a) != null ? formatMoney(price(a), a.currency) : 'Nicht hinterlegt', true],
                    ]}
                  />
                </RecordCard>
              );
            })}
          </div>
        ) : (
          <EmptyBox>Noch keine Artikel mit Bearbeitungsdatum vorhanden.</EmptyBox>
        )}
      </Panel>
    </>
  );
}

export function FilesTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const files = d.files;
  const recent = files.slice(0, 6);
  const sum = (xs: FileRecord[]) => xs.reduce((s, f) => s + (f.sizeBytes || 0), 0);
  const go = () => navigate(href('files', 'business'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="files" label="Dateien" value={files.length} detail="Dateien in Deinen Ablagen" icon={Files} onPress={go} />
        <Metric id="recent-storage" label="Speicher der gezeigten Dateien" value={formatBytes(sum(recent))} detail={`${recent.length} ${recent.length === 1 ? 'Datei' : 'Dateien'} im Überblick`} icon={HardDrive} onPress={go} />
        <Metric id="storage" label="Gesamter Dateibestand" value={formatBytes(sum(files))} detail="Speicher aller erfassten Dateien" icon={Database} onPress={go} />
      </div>
      <Panel id="recent" title="Zuletzt geänderte Dateien" description="Die sechs zuletzt geänderten Dateien." onTitlePress={go} testId="tile-recentFiles">
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))]">
            {recent.map((f) => (
              <RecordCard key={f.id} id={`file-${f.id}`} label={f.name} icon={FileText} tag={<Tag>{f.mimeType.split('/')[1]?.toUpperCase() ?? f.mimeType}</Tag>} footer={<RecordTime label="Geändert" value={f.modifiedAt} />} testId="dash-file-card">
                {f.previewUrl && f.mimeType.startsWith('image/') ? <img className="mb-2 h-24 w-full rounded-lg object-cover bg-[var(--background)]" src={f.previewUrl} alt="" loading="lazy" /> : null}
                <h3 className="text-[13px] font-semibold break-words">
                  <NameLink onPress={go}>{f.name}</NameLink>
                </h3>
                <Dl items={[['Grösse', formatBytes(f.sizeBytes)]]} />
                {f.tagIds.length ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {f.tagIds.map((t) => (
                      <Tag key={t}>{label(t)}</Tag>
                    ))}
                  </div>
                ) : null}
              </RecordCard>
            ))}
          </div>
        ) : (
          <EmptyBox>Noch keine Dateien mit einem Zeitpunkt vorhanden.</EmptyBox>
        )}
      </Panel>
    </>
  );
}

export function TicketsTab({ d }: { d: StartData }) {
  const open = d.tickets.filter((t) => t.status !== 'closed');
  const recent = [...open].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const contact = (id: string | null) => (id ? d.contacts.find((c) => c.id === id) ?? null : null);
  const go = () => navigate(href('tickets', 'tickets'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="open" label="Offene Tickets" value={open.length} detail="Noch nicht abgeschlossene Vorgänge" icon={TicketIcon} onPress={go} />
        <Metric id="with-contact" label="Mit Kontakt" value={open.filter((t) => t.contactId).length} detail="Offene Tickets mit Kontaktdaten" icon={Users} onPress={go} />
        <Metric id="with-attachment" label="Mit Anhang" value={open.filter((t) => t.fileIds.length).length} detail="Offene Tickets mit einer Datei" icon={Paperclip} onPress={go} />
      </div>
      <Panel id="recent" title="Neueste offene Tickets" description="Die sechs zuletzt erstellten offenen Vorgänge." onTitlePress={go}>
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))]">
            {recent.map((t) => {
              const c = contact(t.contactId);
              return (
                <RecordCard key={t.id} id={`ticket-${t.id}`} label={t.subject} icon={TicketIcon} tag={<Badge label={TICKET_STATUS_TEXT[t.status]} t="neutral" />} footer={<RecordTime label="Erstellt" value={t.createdAt} />} testId="dash-ticket-card">
                  <h3 className="text-[13px] font-semibold break-words">
                    <NameLink onPress={() => navigate(href(`tickets/${t.id}`, 'tickets'))}>{t.subject}</NameLink>
                  </h3>
                  {t.description ? <p className="mt-2 text-[11px] text-[var(--muted)] line-clamp-3">{lightPreview(t.description)}</p> : null}
                  <div className="mt-3 pt-3 border-t border-[var(--border)] grid gap-1">
                    <span className="inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                      <Users size={13} aria-hidden />
                      Kontakt
                    </span>
                    {c ? (
                      <span className="text-xs font-semibold">
                        <NameLink onPress={() => navigate(href(`contacts/${c.id}`, 'start'))}>{contactListName(c)}</NameLink>
                      </span>
                    ) : (
                      <strong className="text-xs">Kein Kontakt zugeordnet</strong>
                    )}
                    <ContactDetails c={c} />
                  </div>
                  {t.fileIds.length ? (
                    <span className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                      <Paperclip size={13} aria-hidden />
                      {t.fileIds.length} {t.fileIds.length === 1 ? 'Anhang' : 'Anhänge'}
                    </span>
                  ) : null}
                </RecordCard>
              );
            })}
          </div>
        ) : (
          <EmptyBox>{open.length ? 'Offene Tickets haben noch kein gültiges Erstellungsdatum.' : 'Keine offenen Tickets. Alles erledigt.'}</EmptyBox>
        )}
      </Panel>
    </>
  );
}
