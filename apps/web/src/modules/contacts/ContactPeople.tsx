import { contactListName, type Contact } from '@cmx/contracts';
import { ArrowDown, ArrowUp, Button, IconButton, notify, Plus, SectionCard, StatusChip, Users, X } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { ContactField, invalidateContactCache } from '../shared/fields';
import { ContactAvatar } from './ContactPhoto';

const firstOf = (c: Contact, types: string[]) => c.persons.flatMap((p) => p.channels).find((ch) => types.includes(ch.type) && ch.value.trim())?.value ?? '';

/**
 * Altversion „Ansprechpartner als verknüpfte Kontakte“: Personen bleiben eigenständige Kontakte mit eigenen Daten
 * und werden der Organisation in einer Reihenfolge zugeordnet; die erste Person ist der Hauptkontakt.
 * Lösen entfernt nur die Zuordnung – der Personenkontakt bleibt bestehen.
 */
export function ContactPeopleCard({ orgId, mod, ro }: { orgId: string; mod: string; ro: boolean }) {
  const { api } = useApp();
  const [people, setPeople] = useState<Contact[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setPeople(null);
    api.contacts.people(orgId).then(setPeople, (e) => setError(errorMessage(e)));
  }, [api, orgId]);

  const apply = async (ids: string[], ok: string) => {
    setBusy(true);
    try {
      setPeople(await api.contacts.setPeople(orgId, ids));
      invalidateContactCache();
      notify.success(ok);
    } catch (e) {
      notify.error('Ansprechpartner nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const ids = (people ?? []).map((p) => p.id);
  const move = (i: number, dir: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + dir]] = [next[i + dir]!, next[i]!];
    void apply(next, i + dir === 0 || i === 0 ? 'Hauptkontakt geändert' : 'Reihenfolge gespeichert');
  };

  return (
    <SectionCard title="Ansprechpartner" icon={Users}>
      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
      {!people ? (
        <p className="text-sm text-[var(--muted)]">Ansprechpartner werden geladen …</p>
      ) : !people.length ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Personen mit dieser Organisation verknüpft.</p>
      ) : (
        <ul className="divide-y divide-[var(--separator)] -mx-1" data-testid="org-people">
          {people.map((p, i) => {
            const mail = firstOf(p, ['email']);
            const phone = firstOf(p, ['mobile', 'phone']);
            const job = p.persons.find((x) => x.jobTitle)?.jobTitle ?? '';
            return (
              <li key={p.id} className="flex items-center gap-2.5 px-1 py-2" data-testid="org-person">
                {!ro ? (
                  <span className="inline-flex flex-col -my-1">
                    <IconButton icon={ArrowUp} label={`${contactListName(p)} nach oben`} size="sm" variant="ghost" isDisabled={busy || i === 0} onPress={() => move(i, -1)} tooltip={false} />
                    <IconButton icon={ArrowDown} label={`${contactListName(p)} nach unten`} size="sm" variant="ghost" isDisabled={busy || i === people.length - 1} onPress={() => move(i, 1)} tooltip={false} />
                  </span>
                ) : null}
                <ContactAvatar fileId={p.photoFileId} kind="person" size={36} />
                <span className="flex-1 min-w-0">
                  <a href={href(`contacts/${p.id}`, mod)} className="block text-sm font-semibold truncate hover:underline">
                    {contactListName(p)}
                  </a>
                  <span className="block text-xs text-[var(--muted)] truncate">{[job, mail, phone].filter(Boolean).join(' · ') || 'Keine Kontaktdaten'}</span>
                </span>
                {i === 0 ? <StatusChip tone="accent">Hauptkontakt</StatusChip> : null}
                {!ro ? <IconButton icon={X} size="sm" label={`${contactListName(p)} lösen (Kontakt bleibt erhalten)`} isDisabled={busy} onPress={() => void apply(ids.filter((x) => x !== p.id), `${contactListName(p)} gelöst`)} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      {!ro && people ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-56">
            <ContactField
              label="Bestehende Person verknüpfen"
              value={null}
              onChange={(v) => v && void apply([...ids, v], 'Person verknüpft')}
              filter={(c) => c.kind === 'person' && !ids.includes(c.id)}
              disabled={busy}
              noAdd
              testId="org-person-link"
            />
          </div>
          <Button icon={Plus} onPress={() => navigate(href('contacts/new', mod, { kind: 'person', org: orgId }))} data-testid="org-person-new">
            Neue Person
          </Button>
        </div>
      ) : null}
    </SectionCard>
  );
}
