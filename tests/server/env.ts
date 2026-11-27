/** Lokale Test-Instanz (scripts/dev-db.sh). Überschreibbar mit CMX_TEST_PG_URL (ohne Datenbankname). */
export const PG_BASE = (process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '');
export const ADMIN_URL = `${PG_BASE}/postgres`;
export const TEMPLATE = 'cmx_test_template';
export const dbUrl = (name: string) => `${PG_BASE}/${name}`;
