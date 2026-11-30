import { CONTACT_STATUS, contactListName, type Contact, type ContactInput, type ContactDuplicateGroup } from '@cmx/contracts';
import { Button, cx, Dialog, ErrorState, LoadingState, notify, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { ContactField, invalidateContactCache } from '../shared/fields';

type Pick3 = 'a' | 'b' | 'both';
type ScalarKey = Exclude<keyof ContactInput, ListKey | 'kind' | 'isMe' | 'isOwnCompany'>;
type ListKey = 'persons' | 'addresses' | 'relations' | 'categoryIds' | 'projectIds' | 'activities' | 'notes' | 'fileIds' | 'customFields';

const LIST_ROWS: { key: ListKey; label: string }[] = [
  { key: 'persons', label: 'Kommunikation / Ansprechpartner' },
  { key: 'addresses', label: 'Adressen' },
  { key: 'relations', label: 'Kontaktbeziehungen' },
  { key: 'categoryIds', label: 'Kategorien' },
  { key: 'projectIds', label: 'Projekte' },
  { key: 'activities', label: 'Tätigkeiten' },
  { key: 'notes', label: 'Notizen' },
  { key: 'fileIds', label: 'Dateien' },
  { key: 'customFields', label: 'Zusatzfelder' },
];

/**
 * Kontakte zusammenführen (Altversion „LocalContactMergeDialog“): Kontakt A bleibt bestehen; je Feld wird der Wert von
 * A oder B übernommen, bei Listen A, B oder beide. Verweise auf B (Belege, Projekte, Server …) zeigen danach auf A,
 * B liegt im Papierkorb.
 */
export function ContactMergeDialog({ open, onClose, aId, bId, onMerged }: { open: boolean; onClose: () => void; aId: string; bId?: string | null; onMerged: (c: Contact) => void }) {
  const { api, users } = useApp();
  const lookupLabel = useLookupLabel();
  const fmt = useFormat();
  const [ids, setIds] = useState<{ a: string; b: string | null }>({ a: aId, b: bId ?? null });
  const [recs, setRecs] = useState<{ a: Contact; b: Contact } | null>(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState<Record<string, Pick3>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setIds({ a: aId, b: bId ?? null });
  }, [open, aId, bId]);
  useEffect(() => {
    setRecs(null);
    setError('');
    setChoice({});
    if (!open || !ids.b) return;
    let alive = true;
    Promise.all([api.contacts.get(ids.a), api.contacts.get(ids.b)]).then(
      ([a, b]) => alive && setRecs({ a, b }),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, open, ids.a, ids.b]);

  const userName = (id: string | null) => users.find((u) => u.id === id)?.displayName ?? '';
  const scalarRows: { key: ScalarKey; label: string; show: (c: Contact) => string }[] = [
    { key: 'displayName', label: 'Anzeigename', show: (c) => c.displayName },
    { key: 'firstName', label: 'Vorname', show: (c) => c.firstName },
    { key: 'lastName', label: 'Nachname', show: (c) => c.lastName },
    { key: 'companyName', label: 'Firma', show: (c) => c.companyName },
    { key: 'legalFormId', label: 'Gesellschaftsform', show: (c) => lookupLabel(c.legalFormId) },
    { key: 'organizationId', label: 'Organisation', show: (c) => (c.organizationId ? (c.organizationId === recs?.a.id ? contactListName(recs.a) : c.organizationId === recs?.b.id ? contactListName(recs.b) : '(verknüpft)') : '') },
    { key: 'website', label: 'Webseite', show: (c) => c.website },
    { key: 'foundedOn', label: 'Firmengründung', show: (c) => fmt.date(c.foundedOn) },
    { key: 'customerSince', label: 'Kunde seit', show: (c) => fmt.date(c.customerSince) },
    { key: 'customerNumber', label: 'KundenNr.', show: (c) => c.customerNumber },
    { key: 'hrId', label: 'HR-ID', show: (c) => c.hrId },
    { key: 'status', label: 'Status', show: (c) => CONTACT_STATUS[c.status]?.label ?? c.status },
    { key: 'vatNumber', label: 'MWST-Nr.', show: (c) => c.vatNumber },
    { key: 'levelId', label: 'Stufe', show: (c) => lookupLabel(c.levelId) },
    { key: 'responsibleUserId', label: 'Verantwortlich', show: (c) => userName(c.responsibleUserId) },
    { key: 'photoFileId', label: 'Kontaktbild', show: (c) => (c.photoFileId ? 'vorhanden' : '') },
    { key: 'logoFileId', label: 'Logo', show: (c) => (c.logoFileId ? 'vorhanden' : '') },
  ];
  const listSummary = (c: Contact, k: ListKey): string => {
    switch (k) {
      case 'persons':
        return c.persons.map((p) => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.channels.map((ch) => ch.value).filter(Boolean).slice(0, 2).join(', ')).filter(Boolean).join(' · ');
      case 'addresses':
        return c.addresses.map((x) => [x.street, x.houseNumber, x.postalCode, x.city].filter(Boolean).join(' ')).join(' · ');
      case 'relations':
        return c.relations.length ? `${c.relations.length} Beziehung(en)` : '';
      case 'categoryIds':
        return c.categoryIds.map((id) => lookupLabel(id)).join(', ');
      case 'projectIds':
        return c.projectIds.length ? `${c.projectIds.length} Projekt(e)` : '';
      case 'activities':
        return c.activities.length ? `${c.activities.length} Tätigkeit(en)` : '';
      case 'notes':
        return c.notes.length ? `${c.notes.length} Notiz(en)` : '';
      case 'fileIds':
        return c.fileIds.length ? `${c.fileIds.length} Datei(en)` : '';
      case 'customFields':
        return c.customFields.length ? `${c.customFields.length} Zusatzfeld(er)` : '';
    }
  };
  // Vorgabe: Wert von A, ausser A ist leer und B nicht; Listen: beide, wenn beide etwas enthalten
  const pickOf = (key: string, a: string, b: string, list = false): Pick3 => choice[key] ?? (list ? (a && b ? 'both' : b && !a ? 'b' : 'a') : !a && b ? 'b' : 'a');

  function build(): ContactInput {
    const { a, b } = recs!;
    const { id: _i, version: _v, createdAt: _c, updatedAt: _u, archived: _ar, deletedAt: _d, ...base } = a as Contact & { deletedAt?: string | null };
    const out = { ...base } as unknown as Record<string, unknown>;
    for (const r of scalarRows) if (pickOf(r.key, r.show(a), r.show(b)) === 'b') out[r.key] = b[r.key as keyof Contact];
    for (const r of LIST_ROWS) {
      const p = pickOf(r.key, listSummary(a, r.key), listSummary(b, r.key), true);
      const av = a[r.key] as unknown[];
      const bv = b[r.key] as unknown[];
      if (p === 'b') out[r.key] = bv;
      else if (p === 'both') {
        if (r.key === 'categoryIds' || r.key === 'projectIds' || r.key === 'fileIds') out[r.key] = [...new Set([...(av as string[]), ...(bv as string[])])];
        else if (r.key === 'customFields') {
          const seen = new Set((av as { definitionId: string }[]).map((x) => x.definitionId));
          out[r.key] = [...av, ...(bv as { definitionId: string }[]).filter((x) => !seen.has(x.definitionId))];
        } else out[r.key] = [...av, ...bv];
      }
    }
    // Nur je ein Standard (Ansprechpartner, Adresse, Rechnungsadresse)
    const persons = out.persons as Contact['persons'];
    out.persons = persons.map((p, i) => ({ ...p, isDefault: i === Math.max(0, persons.findIndex((x) => x.isDefault)) }));
    const addrs = out.addresses as Contact['addresses'];
    const defIdx = Math.max(0, addrs.findIndex((x) => x.isDefault));
    const billIdx = addrs.findIndex((x) => x.isBilling);
    out.addresses = addrs.map((x, i) => ({ ...x, isDefault: i === defIdx, isBilling: i === billIdx }));
    out.relations = (out.relations as Contact['relations']).filter((x) => x.relatedContactId !== a.id && x.relatedContactId !== b.id);
    if (out.organizationId === a.id || out.organizationId === b.id) out.organizationId = null;
    return out as unknown as ContactInput;
  }

  async function run() {
    if (!recs) return;
    setBusy(true);
    try {
      const c = await api.contacts.merge({ keepId: recs.a.id, expectedVersion: recs.a.version, removeId: recs.b.id, data: build() });
      invalidateContactCache();
      notify.success('Kontakte zusammengeführt', `„${contactListName(recs.b)}“ liegt im Papierkorb.`);
      onMerged(c);
      onClose();
    } catch (e) {
      notify.error('Zusammenführen fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const Choice = ({ k, a, b, list }: { k: string; a: string; b: string; list?: boolean }) => {
    const cur = pickOf(k, a, b, list);
    const opts: { v: Pick3; label: string }[] = [{ v: 'a', label: 'A' }, { v: 'b', label: 'B' }, ...(list ? [{ v: 'both' as const, label: 'Beide' }] : [])];
    return (
      <span role="radiogroup" aria-label={`Wert für ${k}`} className="inline-flex rounded-lg border border-[var(--border)] overflow-hidden shrink-0">
        {opts.map((o) => (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={cur === o.v}
            onClick={() => setChoice((c) => ({ ...c, [k]: o.v }))}
            className={cx('px-2.5 py-1 text-xs font-semibold', cur === o.v ? 'bg-[var(--accent)] text-[var(--accent-foreground)]' : 'hover:bg-[var(--default)]')}
            data-testid={`merge-${k}-${o.v}`}
          >
            {o.label}
          </button>
        ))}
      </span>
    );
  };

  const Row = ({ label, k, a, b, list }: { label: string; k: string; a: string; b: string; list?: boolean }) => {
    if (!a && !b) return null;
    const cur = pickOf(k, a, b, list);
    return (
      <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-3 items-center px-3 py-2 border-t border-[var(--separator)] text-sm">
        <span className="font-medium text-[var(--muted)]">{label}</span>
        <span className={cx('truncate', cur !== 'b' ? 'font-semibold' : 'text-[var(--muted)] line-through decoration-[var(--muted)]/40')} title={a}>
          {a || '–'}
        </span>
        <span className={cx('truncate', cur !== 'a' ? 'font-semibold' : 'text-[var(--muted)] line-through decoration-[var(--muted)]/40')} title={b}>
          {b || '–'}
        </span>
        <Choice k={k} a={a} b={b} list={list} />
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Kontakte zusammenführen"
      size="lg"
      testId="merge-dialog"
      description="Kontakt A bleibt bestehen. Wähle je Feld den Wert von A oder B, bei Listen auch beide. Verweise auf B (Belege, Projekte, Server …) zeigen danach auf A, B liegt im Papierkorb."
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" onPress={() => void run()} isPending={busy} isDisabled={!recs} data-testid="merge-run">
            Zusammenführen
          </Button>
        </>
      }
    >
      {!ids.b ? (
        <ContactField label="Kontakt B (wird übernommen und in den Papierkorb gelegt)" value={null} onChange={(v) => v && setIds((x) => ({ ...x, b: v }))} filter={(c) => c.id !== ids.a} testId="merge-pick-b" />
      ) : error ? (
        <ErrorState message={error} />
      ) : !recs ? (
        <LoadingState label="Kontaktfelder werden geladen …" />
      ) : (
        <div className="rounded-xl border border-[var(--border)] overflow-hidden" data-testid="merge-table">
          <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-3 items-center px-3 py-2 bg-[var(--surface-secondary)] text-sm font-semibold">
            <span>Feld</span>
            <span className="truncate">
              <StatusChip tone="accent">A</StatusChip> {contactListName(recs.a)}
            </span>
            <span className="truncate">
              <StatusChip tone="neutral">B</StatusChip> {contactListName(recs.b)}
            </span>
            <Button size="sm" variant="ghost" onPress={() => setIds({ a: ids.b!, b: ids.a })} data-testid="merge-swap">
              A ⇄ B
            </Button>
          </div>
          {scalarRows.map((r) => (
            <Row key={r.key} label={r.label} k={r.key} a={r.show(recs.a)} b={r.show(recs.b)} />
          ))}
          {LIST_ROWS.map((r) => (
            <Row key={r.key} label={r.label} k={r.key} a={listSummary(recs.a, r.key)} b={listSummary(recs.b, r.key)} list />
          ))}
        </div>
      )}
    </Dialog>
  );
}

/** Altversion „Duplikate“: Gruppen möglicher Dubletten mit Zusammenführen. */
export function ContactDuplicatesDialog({ open, onClose, onMerged }: { open: boolean; onClose: () => void; onMerged: () => void }) {
  const { api } = useApp();
  const [groups, setGroups] = useState<ContactDuplicateGroup[] | null>(null);
  const [error, setError] = useState('');
  const [merge, setMerge] = useState<{ a: string; b: string } | null>(null);
  const load = () => {
    setGroups(null);
    setError('');
    api.contacts.duplicates().then(setGroups, (e) => setError(errorMessage(e)));
  };
  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const REASON = { email: 'Gleiche E-Mail', name: 'Gleicher Name', phone: 'Gleiche Telefonnummer' } as const;
  return (
    <>
      <Dialog open={open && !merge} onClose={onClose} title="Mögliche Dubletten" size="lg" testId="duplicates-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
        {error ? (
          <ErrorState message={error} />
        ) : !groups ? (
          <LoadingState label="Dubletten werden gesucht …" />
        ) : !groups.length ? (
          <p className="text-sm text-[var(--muted)] py-4">Keine Dubletten gefunden.</p>
        ) : (
          <ul className="space-y-2" data-testid="duplicate-groups">
            {groups.map((g) => (
              <li key={`${g.reason}|${g.value}`} className="rounded-xl border border-[var(--border)] p-3">
                <div className="flex items-center gap-2 text-sm mb-2">
                  <StatusChip tone="warning">{REASON[g.reason]}</StatusChip>
                  <span className="font-medium truncate">{g.value}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {g.contacts.map((c, i) => (
                    <span key={c.id} className="flex items-center gap-2">
                      <span className="text-sm">{c.name}</span>
                      {i > 0 ? (
                        <Button size="sm" onPress={() => setMerge({ a: g.contacts[0]!.id, b: c.id })} data-testid="duplicate-merge">
                          Mit „{g.contacts[0]!.name}“ zusammenführen
                        </Button>
                      ) : null}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      {merge ? (
        <ContactMergeDialog
          open
          aId={merge.a}
          bId={merge.b}
          onClose={() => setMerge(null)}
          onMerged={() => {
            onMerged();
            load();
          }}
        />
      ) : null}
    </>
  );
}
