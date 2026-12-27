import { CONTACT_REPORT_DEFAULT_SECTIONS, CONTACT_REPORT_SECTION_TEXT, CONTACT_REPORT_SECTIONS, type ContactReportSection, type ContactReportSettings } from '@cmx/contracts';
import { Button, Checkbox, FileText, notify, SectionCard } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { notifyMailError } from '../shared/Mailbox';

/**
 * Kundenbericht am Kontakt (Reiny 20.12.2026, Regel 80): einschalten (Lauf am 25.) und Abschnitte wählen, sofort
 * gespeichert wie die Newsletter-Karte. Nur Administration.
 */
export function ContactReportCard({ contactId, ro }: { contactId: string; ro: boolean }) {
  const { api, session } = useApp();
  const admin = session.user.role === 'admin';
  const { value, setValue, status } = useLoad<ContactReportSettings | null>(() => (admin ? api.contacts.reportSettings(contactId) : Promise.resolve(null)), [api, contactId, admin]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  if (!admin || status !== 'ready' || !value) return null;
  const save = async (enabled: boolean, sections: ContactReportSection[]) => {
    setBusy(true);
    try {
      setValue(await api.contacts.setReportSettings(contactId, { enabled, sections }));
    } catch (e) {
      notify.error('Kundenbericht nicht geändert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const sendNow = async () => {
    setSending(true);
    try {
      const r = await api.contacts.sendReport(contactId);
      notify.success('Kundenbericht gesendet', `An ${r.sentTo}; liegt auch in Dateien → Kundenberichte. Der Bericht am 25. kommt trotzdem.`);
    } catch (e) {
      notifyMailError('Kundenbericht nicht gesendet', e, true);
    } finally {
      setSending(false);
    }
  };
  const toggle = (x: ContactReportSection, v: boolean) => void save(value.enabled, CONTACT_REPORT_SECTIONS.filter((s) => (s === x ? v : value.sections.includes(s))));
  return (
    <SectionCard title="Kundenbericht" icon={FileText}>
      <div data-testid="contact-report-card">
        <Checkbox label="Monatlich am 25. erstellen" checked={value.enabled} onChange={(v) => void save(v, value.sections.length ? value.sections : [...CONTACT_REPORT_DEFAULT_SECTIONS])} isDisabled={ro || busy} data-testid="contact-report-enabled" />
        {value.enabled ? (
          <>
            <ul className="mt-2 ml-6 space-y-1.5">
              {CONTACT_REPORT_SECTIONS.map((x) => (
                <li key={x} data-testid={`contact-report-section-${x}`}>
                  <Checkbox label={CONTACT_REPORT_SECTION_TEXT[x]} checked={value.sections.includes(x)} onChange={(v) => toggle(x, v)} isDisabled={ro || busy || (value.sections.length === 1 && value.sections.includes(x))} />
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-[var(--muted)]" data-testid="contact-report-recipient">
              {value.email ? `Geht an ${value.email}, liegt auch in Dateien → Kundenberichte.` : 'Ohne E-Mail-Adresse nur in Dateien → Kundenberichte.'}
            </p>
          </>
        ) : null}
        {/* Test (22.12.2026): jederzeit sofort an die eingetragene Adresse, vom letzten 25. bis heute */}
        {value.email ? (
          <Button size="sm" className="mt-3" onPress={() => void sendNow()} isPending={sending} isDisabled={ro || busy || sending} data-testid="contact-report-send">
            Jetzt senden
          </Button>
        ) : null}
      </div>
    </SectionCard>
  );
}
