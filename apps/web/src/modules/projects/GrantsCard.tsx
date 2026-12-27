import { GRANT_LEVEL_TEXT, GRANT_LEVELS, type GrantEntity, type GrantLevel, type RecordGrant } from '@cmx/contracts';
import { Button, IconButton, notify, SectionCard, SelectField, Shield, Trash2 } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useAddLookupInTab } from '../shared/fields';

const MODULE: Record<GrantEntity, 'projects' | 'tasks' | 'tickets'> = { project: 'projects', task: 'tasks', ticket: 'tickets' };

/**
 * Altversion CMX Projects „Berechtigungen je Eintrag“: Freigaben an Benutzer oder organisatorische Gruppen.
 * Ohne Freigaben (auch keine am Projekt) ist der Eintrag für alle mit Modulrecht sichtbar.
 * Ändern dürfen Administration, Verantwortliche und Freigaben mit der Stufe „Verwalten“.
 */
export function GrantsCard({ entity, id, myAccess, inherited }: { entity: GrantEntity; id: string; myAccess?: GrantLevel; inherited?: boolean }) {
  const { api, users, lookups } = useApp();
  const can = useCan();
  const [saved, setSaved] = useState<RecordGrant[] | null>(null);
  const [list, setList] = useState<RecordGrant[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const manage = myAccess === 'manage' && can(`${MODULE[entity]}.write` as never);
  useEffect(() => {
    let alive = true;
    api.grants.list(entity, id).then(
      (g) => alive && (setSaved(g), setList(g)),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, entity, id]);

  const addGroup = useAddLookupInTab('project.group', 'Gruppe');
  const groups = lookups.filter((l) => l.type === 'project.group').sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  const key = (g: Pick<RecordGrant, 'subjectType' | 'subjectId'>) => `${g.subjectType}:${g.subjectId}`;
  const name = (g: RecordGrant) => (g.subjectType === 'group' ? `Gruppe ${groups.find((x) => x.id === g.subjectId)?.label ?? '–'}` : users.find((u) => u.id === g.subjectId)?.displayName ?? '–');
  const free = [
    ...groups.map((g) => ({ value: `group:${g.id}`, label: `Gruppe ${g.label}` })),
    ...users.map((u) => ({ value: `user:${u.id}`, label: u.displayName })),
  ].filter((o) => !list.some((g) => key(g) === o.value));
  const dirty = JSON.stringify(saved) !== JSON.stringify(list);

  const save = async () => {
    setBusy(true);
    try {
      const g = await api.grants.set(entity, id, list);
      setSaved(g);
      setList(g);
      notify.success(g.length ? 'Freigaben gespeichert' : 'Freigaben entfernt – für alle sichtbar');
    } catch (e) {
      notify.error('Freigaben nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Freigaben" icon={Shield}>
      <div data-testid="grants-card">
        {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
        {saved && !list.length ? (
          <p className="text-sm text-[var(--muted)] mb-2" data-testid="grants-open">
            {inherited ? 'Keine eigenen Freigaben – es gelten die Freigaben des Projekts.' : 'Keine Freigaben – sichtbar für alle mit Zugriff auf das Modul.'}
          </p>
        ) : null}
        <ul className="space-y-2">
          {list.map((g) => (
            <li key={key(g)} className="grid grid-cols-[1fr_9.5rem_auto] gap-2 items-center" data-testid="grant-row">
              <span className="text-sm truncate">{name(g)}</span>
              <SelectField
                aria-label={`Stufe für ${name(g)}`}
                value={g.level}
                onChange={(v) => v && setList(list.map((x) => (key(x) === key(g) ? { ...x, level: v } : x)))}
                options={GRANT_LEVELS.map((l) => ({ value: l, label: GRANT_LEVEL_TEXT[l] }))}
                isDisabled={!manage}
                data-testid="grant-level"
              />
              {manage ? <IconButton icon={Trash2} size="sm" label={`Freigabe für ${name(g)} entfernen`} onPress={() => setList(list.filter((x) => key(x) !== key(g)))} /> : <span />}
            </li>
          ))}
        </ul>
        {manage ? (
          <div className="mt-2 space-y-2">
            <SelectField searchable
              label="Freigeben für"
              placeholder="Benutzer oder Gruppe wählen"
              value={null}
              onChange={(v) => {
                if (!v) return;
                const [t, sid] = v.split(':') as ['user' | 'group', string];
                setList([...list, { subjectType: t, subjectId: sid, level: 'read' }]);
              }}
              options={free}
              action={addGroup}
              data-testid="grant-add"
            />
            {dirty ? (
              <div className="flex gap-2">
                <Button size="sm" variant="primary" isPending={busy} onPress={() => void save()} data-testid="grants-save">
                  Freigaben speichern
                </Button>
                <Button size="sm" onPress={() => setList(saved ?? [])}>
                  Verwerfen
                </Button>
              </div>
            ) : null}
            <p className="text-xs text-[var(--muted)]">Lesen &lt; Kommentieren &lt; Bearbeiten &lt; Verwalten. Administration und Verantwortliche haben immer vollen Zugriff.</p>
          </div>
        ) : myAccess ? (
          <p className="text-xs text-[var(--muted)] mt-2" data-testid="grants-mine">
            Deine Stufe: {GRANT_LEVEL_TEXT[myAccess]}
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}
