import type { Queryable } from './pool';

const qi = (t: string) => `"${t.replace(/"/g, '""')}"`;

/** Laufende Nummern (Sequenzen) hinter die höchste vergebene Nummer setzen – auch bei Textnummern wie „T-000012“ */
export async function advanceSequences(q: Queryable, tables: string[]): Promise<void> {
  const seqs = (
    await q.query(
      `SELECT DISTINCT s.relname AS seq, t.relname AS tbl, a.attname AS col
         FROM pg_class s JOIN pg_depend d ON d.refobjid = s.oid AND d.refclassid = 'pg_class'::regclass AND d.classid = 'pg_attrdef'::regclass
         JOIN pg_attrdef x ON x.oid = d.objid JOIN pg_class t ON t.oid = x.adrelid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = x.adnum
        WHERE s.relkind = 'S' AND s.relnamespace = 'public'::regnamespace`,
    )
  ).rows as { seq: string; tbl: string; col: string }[];
  for (const s of seqs) {
    if (!tables.includes(s.tbl)) continue;
    // Zahl am Ende; höchstens 9 Stellen, damit eine von Hand vergebene Nummer den Zähler nicht ausreizt
    await q.query(
      `SELECT setval($1::regclass, m.n) FROM (SELECT max(substring(${qi(s.col)}::text from '(?:^|[^0-9])([0-9]{1,9})$')::bigint) AS n FROM ${qi(s.tbl)}) m, ${qi(s.seq)} q
        WHERE m.n > 0 AND m.n >= q.last_value`,
      [qi(s.seq)],
    );
  }
}
