import { type InventoryItem } from '@cmx/contracts';
import { KpiTiles } from '../shared/ModuleOverview';
import { Button, QrCode, ErrorState, LoadingState, PageHeader, SectionCard, SelectField, StatusChip, TextField, UserCheck, Users } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp, useLookupLabel, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { openTile } from '../../app/tile-filters';
import { listAll } from '../projects/boards';
import { useContactOptions } from '../shared/fields';
import { LabelSheet, type InventoryLabel } from './InventoryLabels';
import { PART_STATUS, useMod, itemLabel } from './inventoryCommon';

/* ================================================================== Im Einsatz */

interface HolderGroup {
  key: string;
  kind: 'contact' | 'user';
  name: string;
  items: InventoryItem[];
}

/** Wer hat was: alle verliehenen und verkauften Geräte, gruppiert nach Kunde bzw. Mitarbeiter. */
export function InventoryUsagePage() {
  const { api } = useApp();
  const mod = useMod();
  const contacts = useContactOptions();
  const userName = useUserName();
  const [q, setQ] = useState('');
  const [who, setWho] = useState<'all' | 'contact' | 'user'>('all');
  const [labels, setLabels] = useState<InventoryLabel[] | null>(null);
  const { value: items, error, reload } = useLoad(() => listAll(api.inventory, {}), [api]);
  const { value: sets } = useLoad(() => listAll(api.devices, {}), [api]);
  const label = useLookupLabel();
  const groups = useMemo(() => {
    const out = new Map<string, HolderGroup>();
    for (const i of items ?? []) {
      if (i.archived || i.deletedAt) continue;
      if (i.contactId) {
        const g = out.get(`c:${i.contactId}`) ?? { key: `c:${i.contactId}`, kind: 'contact' as const, name: contacts.find((c) => c.value === i.contactId)?.label ?? 'Unbekannter Kontakt', items: [] };
        g.items.push(i);
        out.set(g.key, g);
      }
      if (i.assignedToUserId) {
        const g = out.get(`u:${i.assignedToUserId}`) ?? { key: `u:${i.assignedToUserId}`, kind: 'user' as const, name: userName(i.assignedToUserId), items: [] };
        g.items.push(i);
        out.set(g.key, g);
      }
    }
    const needle = q.trim().toLowerCase();
    return [...out.values()]
      .filter((g) => who === 'all' || g.kind === who)
      .map((g) => (needle && !g.name.toLowerCase().includes(needle) ? { ...g, items: g.items.filter((i) => `${i.inventoryNumber} ${i.name} ${i.serialNumber}`.toLowerCase().includes(needle)) } : g))
      .filter((g) => g.items.length)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [items, contacts, userName, q, who]);
  const all = items ?? [];
  // Kachel «Kunden» bzw. «Mitarbeiter»: die Liste darunter zeigt nur diese
  const toGroups = (kind: 'contact' | 'user') => {
    setQ('');
    setWho(kind);
    window.setTimeout(() => document.querySelector('[data-testid=usage-groups]')?.scrollIntoView({ block: 'start' }));
  };
  const setName = (id: string | null) => {
    const d = sets?.find((x) => x.id === id);
    return d ? `${d.setNumber} ${d.name}` : '';
  };
  return (
    <div data-testid="page-inventory-usage">
      <PageHeader
        title="Im Einsatz"
        subtitle="Welcher Kunde und welcher Mitarbeiter welches Gerät hat – verliehen, verkauft oder zugewiesen."
        icon={UserCheck}
        // Regel 54: Suche und Auswahl, die die ganze Seite filtern, stehen oben rechts links neben dem Schloss
        actions={
          <>
            <div className="w-72 max-md:w-full">
              <TextField aria-label="Suchen" value={q} onChange={setQ} placeholder="Kunde, Mitarbeiter, Gerät, Seriennummer" data-testid="usage-search" />
            </div>
            <SelectField aria-label="Empfänger" value={who} onChange={(v) => v && setWho(v)} allowEmpty={false} options={[{ value: 'all', label: 'Kunden und Mitarbeiter' }, { value: 'contact', label: 'Nur Kunden' }, { value: 'user', label: 'Nur Mitarbeiter' }]} data-testid="usage-who" />
            <OverviewLockButton />
          </>
        }
      />
      <KpiTiles
        scope="inventory-usage"
        label="Im Einsatz"
        items={[
          { key: 'lent', label: 'Verliehen', value: items ? all.filter((i) => i.partStatus === 'lent').length : '…', hint: 'Geräte', onPress: openTile('inventory', 'status:lent', mod) },
          { key: 'sold', label: 'Verkauft', value: items ? all.filter((i) => i.partStatus === 'sold').length : '…', hint: 'Geräte', onPress: openTile('inventory', 'status:sold', mod) },
          { key: 'customers', label: 'Kunden', value: items ? new Set(all.filter((i) => i.contactId).map((i) => i.contactId)).size : '…', hint: 'mit Geräten', onPress: () => toGroups('contact') },
          { key: 'staff', label: 'Mitarbeiter', value: items ? new Set(all.filter((i) => i.assignedToUserId).map((i) => i.assignedToUserId)).size : '…', hint: 'mit Geräten', onPress: () => toGroups('user') },
        ]}
      />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !items ? (
        <LoadingState rows={6} />
      ) : !groups.length ? (
        <p className="text-sm text-[var(--muted)]">Zurzeit ist kein Gerät ausgegeben oder verkauft.</p>
      ) : (
        <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(360px,1fr))] items-start" data-testid="usage-groups">
          {groups.map((g) => (
            <SectionCard
              key={g.key}
              title={g.name}
              icon={g.kind === 'contact' ? Users : UserCheck}
              href={g.kind === 'contact' ? href(`contacts/${g.key.slice(2)}`, 'start') : undefined}
              actions={
                <Button size="sm" variant="ghost" icon={QrCode} onPress={() => setLabels(g.items.map((i) => itemLabel(i, label)))} aria-label={`Etiketten für ${g.name}`}>
                  {g.items.length}
                </Button>
              }
            >
              <ul className="-mx-1" data-testid="usage-group">
                {g.items.map((i, n) => (
                  <li key={i.id} className={`flex items-center gap-3 px-1 py-1.5 text-sm ${n < g.items.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
                    <a className="flex-1 min-w-0 hover:text-[var(--accent)]" href={href(`inventory/${i.id}`, mod)}>
                      <div className="font-semibold truncate">{i.name}</div>
                      <div className="text-xs text-[var(--muted)] truncate">{[i.inventoryNumber, i.serialNumber && `SN ${i.serialNumber}`, setName(i.deviceId)].filter(Boolean).join(' · ')}</div>
                    </a>
                    <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ))}
        </div>
      )}
      <LabelSheet open={!!labels} labels={labels ?? []} onClose={() => setLabels(null)} />
    </div>
  );
}
