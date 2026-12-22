/**
 * Leistungen abrechnen (22.12.2026): Beim Speichern eines Belegs gehören ihm genau die Zeiteinträge, Artikel und
 * Festpreis-Anteile, die seine Positionen nennen. Alles andere wird wieder offen. Die Prüfung läuft in der Transaktion
 * des Belegs mit gesperrten Leistungen – zwei gleichzeitige Entwürfe können dieselbe Leistung nicht beide verrechnen.
 */
import { ApiError, billsServices, can, claimIssue, fixedShareOf, type FieldError, type Id, type Receipt, type ReceiptPosition } from '@cmx/contracts';
import { audit } from './audit';
import type { Tx } from './db/pool';
import { accessSql } from './engine/repo';
import type { Actor, EntityDef } from './engine/types';
import { contactIdsSql, fixedBilledSql, projects, SERVICE_CONTACTS, SERVICE_COVERED, timeEntries, workItems } from './entities';

type Source = 'timeEntryId' | 'workItemId';
const idsOf = (positions: ReceiptPosition[] | undefined, f: Source | 'fixedProjectId'): Id[] => (positions ?? []).map((p) => p[f]).filter((x): x is Id => !!x);

async function claimable(tx: Tx, def: EntityDef<never, never>, ids: Id[], actor: Actor): Promise<Set<Id>> {
  if (!ids.length || !can(actor.user, `${def.module}.read` as never)) return new Set();
  const params: unknown[] = [ids];
  const acc = accessSql(def, actor, 'read', params);
  return new Set((await tx.query(`SELECT t.id::text FROM ${def.table} t WHERE t.id = ANY($1::uuid[])${acc ? ` AND ${acc}` : ''}`, params)).rows.map((x) => x.id as string));
}

export async function syncServiceClaims(tx: Tx, rec: Receipt, existing: Receipt | null, actor: Actor): Promise<void> {
  const active = billsServices(rec);
  const errs: FieldError[] = [];
  const fail = (f: Source | 'fixedProjectId', id: Id, message: string, nth = 0) => {
    const at = rec.positions.map((p, i) => (p[f] === id ? i : -1)).filter((i) => i >= 0);
    errs.push({ field: `positions.${at[nth] ?? at[0] ?? 0}.service`, message });
  };
  const newContact = rec.contactId !== (existing?.contactId ?? null);

  for (const [f, def, what] of [['timeEntryId', timeEntries, 'Arbeitszeit'], ['workItemId', workItems, 'Artikel']] as const) {
    const d = def as unknown as EntityDef<never, never>;
    const time = f === 'timeEntryId';
    const listed = idsOf(rec.positions, f);
    const before = idsOf(existing?.positions, f);
    const wanted = active ? [...new Set(listed)] : [];
    for (const id of new Set(listed)) if (listed.filter((x) => x === id).length > 1) fail(f, id, `${what} steht mehrfach auf diesem Beleg.`, 1);

    // Feste Reihenfolge der Sperren, damit sich zwei Belege nicht gegenseitig blockieren. NO KEY: die Position des anderen
    // Belegs hält über ihren Fremdschlüssel bereits eine Schlüsselsperre auf dieselbe Leistung.
    await tx.query(`SELECT 1 FROM ${d.table} WHERE id = ANY($1::uuid[]) OR receipt_id = $2 ORDER BY id FOR NO KEY UPDATE`, [wanted, rec.id]);
    if (wanted.length) {
      const rows = new Map(
        (
          await tx.query(
            `SELECT t.id::text, t.receipt_id::text AS receipt, t.deleted_at IS NOT NULL AS deleted, (SELECT coalesce(r.number, '') FROM receipt r WHERE r.id = t.receipt_id) AS number,
                    ${time ? 't.billable, t.running_since IS NOT NULL AS running, ' + SERVICE_COVERED + ' AS covered' : 'true AS billable, false AS running, false AS covered'}, ${SERVICE_CONTACTS} AS contacts
               FROM ${d.table} t WHERE t.id = ANY($1::uuid[])`,
            [wanted],
          )
        ).rows.map((x) => [x.id as string, x]),
      );
      // Leserecht nur für neu gewählte Leistungen: wer den Beleg bearbeiten darf, muss nicht jedes Ticket sehen
      const fresh = wanted.filter((id) => !before.includes(id));
      const visible = await claimable(tx, d, fresh, actor);
      const claim: Id[] = [];
      for (const id of wanted) {
        const x = rows.get(id);
        const own = x?.receipt === rec.id;
        if (own && !newContact) continue;
        const state = x && (!fresh.includes(id) || visible.has(id)) ? { what, deleted: !own && !!x.deleted, billedIn: own ? null : x.receipt ? (x.number as string) : null, billable: !!x.billable, running: !!x.running, covered: !own && !!x.covered, contactIds: x.contacts as string[] } : undefined;
        const issue = claimIssue(state, rec.contactId);
        if (issue) fail(f, id, issue);
        else if (!own) claim.push(id);
      }
      if (!errs.length && claim.length) {
        await tx.query(`UPDATE ${d.table} SET receipt_id = $1, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = ANY($3::uuid[])`, [rec.id, actor.user.id, claim]);
        for (const id of claim) await audit(tx, actor, d.entity, id, 'update', `In Beleg ${rec.number} übernommen`);
      }
    }
    // Entfernte Positionen geben ihre Leistung frei; ein stornierter oder gelöschter Beleg alle, auch ältere ohne Verbindung
    const released = await tx.query(
      `UPDATE ${d.table} SET receipt_id = NULL, version = version + 1, updated_at = now(), updated_by = $2
        WHERE receipt_id = $1 AND NOT (id = ANY($3::uuid[]))${active ? ' AND id = ANY($4::uuid[])' : ''} RETURNING id::text`,
      active ? [rec.id, actor.user.id, wanted, before] : [rec.id, actor.user.id, wanted],
    );
    for (const x of released.rows) await audit(tx, actor, d.entity, x.id as string, 'update', `Wieder offen (Beleg ${rec.number})`);
  }

  const fixed = active ? [...new Set(idsOf(rec.positions, 'fixedProjectId'))] : [];
  if (fixed.length) {
    await tx.query('SELECT 1 FROM project WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE', [fixed]);
    const fresh = fixed.filter((id) => !idsOf(existing?.positions, 'fixedProjectId').includes(id));
    const visible = await claimable(tx, projects as never, fresh, actor);
    for (const id of fixed) {
      const p = (await tx.query(`SELECT p.billing_mode, p.fixed_price, p.deleted_at IS NOT NULL AS deleted, ${fixedBilledSql('$2')} AS billed, ${contactIdsSql('p.contact_id')} AS contacts FROM project p WHERE p.id = $1`, [id, rec.id])).rows[0];
      if (!p || (fresh.includes(id) && !visible.has(id))) {
        fail('fixedProjectId', id, 'Das Projekt gibt es nicht mehr oder die Freigabe dafür fehlt.');
        continue;
      }
      const contacts = p.contacts as string[];
      if ((fresh.includes(id) || newContact) && rec.contactId && contacts.length && !contacts.includes(rec.contactId)) fail('fixedProjectId', id, 'Das Projekt gehört zu einem anderen Kontakt als der Beleg.');
      // Nur prüfen, wenn dieser Beleg neu oder mehr verrechnet: ein später gesenkter Festpreis sperrt alte Rechnungen nicht
      const own = fixedShareOf(rec.positions, id);
      const was = existing && billsServices(existing) ? fixedShareOf(existing.positions, id) : 0;
      if (own <= was + 0.004) continue;
      if (p.billing_mode !== 'fixed' || p.fixed_price === null) fail('fixedProjectId', id, 'Für dieses Projekt ist kein Festpreis vereinbart.');
      else if (own + Number(p.billed) > Number(p.fixed_price) + 0.004) fail('fixedProjectId', id, `Vom Festpreis sind noch CHF ${Math.max(0, Number(p.fixed_price) - Number(p.billed)).toFixed(2)} offen.`);
    }
  }
  if (errs.length) throw new ApiError('validation', [...new Set(errs.map((e) => e.message))].join(' '), errs);
}
