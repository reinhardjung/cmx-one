import {
  parsePackages,
  countryTimeZone,
  homeCountry,
  REGION_COUNTRIES,
  regionTimeZone,
  setRegion,
  withHomeCountry,
  cleanLight,
  ApiError,
  DEFAULT_ADDRESS_BOOK_ID,
  can,
  checkCountrySelection,
  favoriteLinkIssue,
  TILE_SIZES,
  type TileSize,
  CUSTOM_FIELD_TYPE_LABEL,
  COUNTRY_MODULES,
  countryName,
  currenciesFor,
  type CountryModule,
  ENTITY_LABEL,
  HOURLY_RATE_RE, LOOKUP_DESCRIBED, LOOKUP_TYPES, isStatusLookup, STATUS_CATEGORY_TEXT, isKindLookup, LOOKUP_KIND_TEXT,
  normalizeLookupLabel,
  type ContactInput,
  type CustomFieldDefinition,
  type ExternalServiceStatus,
  type ListQuery,
  type LookupType,
  type Notification,
  type SearchHit,
  type SortDirection,
  type SystemSettings,
  type TrashEntry,
  trashPurgeAt,
  type UserPreferences,
  type ReceiptType,
  DEFAULT_RECEIPT_MAIL,
  DEFAULT_RECEIPT_PRINT,
  receiptMailIssues,
  sanitizeMailHtml,
  isValidPayrexxTerminalId,
  PAYREXX_INSTANCE_ERROR,
  payrexxInstance,
  LETTER_PROFILES,
  RECEIPT_TYPE_ORDER,
  LIST_VIEWS,
  type ListView,
  isNotifyEvent, MAX_DASHBOARD_TILES, MAX_VIP_MAILS, normalizeVip, NOTIFY_LEVELS, vipMailIssue, type NotifyLevel, type NotifyRule, type VipMail,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit, listAudit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { loadModuleCountries } from '../engine/countries';
import { cleanLabel, resolveImportedLookups, rowToLookup, upsertLookup } from '../engine/lookups';
import { accessSql, listExpressions, listRecords, q, requirePerm, restoreRecord, saveRecordTx, searchKeysOf, type SaveOpts } from '../engine/repo';
import type { EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { byEntity, byResource, contacts, ENTITIES } from '../entities';
import { advanceSequences } from '../db/sequences';
import { purgeRecord } from '../trash';
import { meetingTrash } from './meetings';
import { footerServiceList, visibleFor } from '../platform/footer-services';
import type { Router } from '../http/http';

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Feste Zeitzone aus der Umgebung des Servers, falls gesetzt; sonst gilt die des Landes */
function zoneOverride(): string | undefined {
  const zone = process.env.CMX_TIMEZONE;
  if (!zone) return undefined;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** Land der Installation im laufenden Server übernehmen: beim Start, nach dem Speichern und beim Abruf der Einstellungen */
export function applyRegion(s: Pick<SystemSettings, 'defaultCountry' | 'timeZone'>): void {
  const before = regionTimeZone();
  setRegion(s.defaultCountry, s.timeZone);
  // Datumsfunktionen ohne eigene Zeitzone richten sich nach TZ
  if (regionTimeZone() !== before) process.env.TZ = regionTimeZone();
}

export async function loadSettings(qx: Queryable): Promise<SystemSettings> {
  const kv = new Map((await qx.query('SELECT key, value FROM system_setting')).rows.map((r) => [r.key as string, r.value as string]));
  const countries = (await qx.query('SELECT code, name, currency FROM default_country ORDER BY sort_order, code')).rows.map((r) => ({ code: r.code, name: r.name, currency: r.currency }));
  const used = (await qx.query('SELECT coalesce(sum(size_bytes), 0)::bigint AS n FROM file WHERE deleted_at IS NULL')).rows[0].n as number;
  const moduleCountries = await loadModuleCountries(qx);
  const types = { ...DEFAULT_RECEIPT_PRINT.types };
  for (const r of (await qx.query('SELECT receipt_type, profile, footer FROM receipt_print_type')).rows) types[r.receipt_type as ReceiptType] = { profile: r.profile, footer: r.footer };
  const mailTypes = { ...DEFAULT_RECEIPT_MAIL.types };
  for (const r of (await qx.query('SELECT receipt_type, subject, body FROM receipt_mail_template')).rows) mailTypes[r.receipt_type as ReceiptType] = { subject: r.subject, body: r.body };
  const signature = ((await qx.query('SELECT signature FROM receipt_mail_settings WHERE id = 1')).rows[0]?.signature as string | undefined) ?? '';
  const defaultCurrency = kv.get('default_currency') ?? 'CHF';
  const defaultCountry = homeCountry(countries, defaultCurrency);
  return {
    dateFormat: (kv.get('date_format') ?? 'dd.MM.yyyy') as SystemSettings['dateFormat'],
    receiptPrint: {
      exemptNote: kv.get('receipt_exempt_note') ?? '',
      terms: kv.get('receipt_terms') ?? '',
      types,
      payrexxInstance: kv.get('receipt_payrexx_instance') ?? '',
      payrexxTerminalId: kv.get('receipt_payrexx_terminal_id') ?? '',
    },
    receiptMail: { types: mailTypes, signature },
    defaultCountry,
    timeZone: zoneOverride() ?? countryTimeZone(defaultCountry),
    defaultCurrency,
    defaultCountries: countries,
    moduleCountries,
    moduleCurrencies: { articles: kv.get('default_currency_articles') ?? defaultCurrency, receipts: kv.get('default_currency_receipts') ?? defaultCurrency },
    storageQuotaBytes: Number(kv.get('storage_quota_bytes') ?? 0),
    storageUsedBytes: Number(used),
    rustdeskApiServer: kv.get('rustdesk_api_server') ?? '',
    packages: parsePackages(process.env.CMX_PACKAGES),
  };
}

async function loadPreferences(qx: Queryable, userId: string): Promise<UserPreferences> {
  const theme = (await qx.query('SELECT theme FROM user_preference WHERE user_id = $1', [userId])).rows[0]?.theme ?? 'system';
  const hiddenModules = (await qx.query('SELECT module_key FROM user_hidden_module WHERE user_id = $1 ORDER BY module_key', [userId])).rows.map((r) => r.module_key);
  const hiddenTiles = (await qx.query('SELECT tile_key FROM user_hidden_tile WHERE user_id = $1 ORDER BY tile_key', [userId])).rows.map((r) => r.tile_key);
  const listColumns: UserPreferences['listColumns'] = {};
  for (const r of (await qx.query('SELECT list_key, column_key, visible, width_px FROM user_list_column WHERE user_id = $1 ORDER BY list_key, position', [userId])).rows) {
    (listColumns[r.list_key] ??= []).push({ key: r.column_key, visible: r.visible, width: r.width_px });
  }
  const listView: UserPreferences['listView'] = {};
  for (const r of (await qx.query('SELECT list_key, view FROM user_list_view WHERE user_id = $1', [userId])).rows) listView[r.list_key] = r.view;
  const tileSizes: Record<string, TileSize> = {};
  for (const r of (await qx.query('SELECT tile_key, size FROM user_tile_size WHERE user_id = $1', [userId])).rows) tileSizes[r.tile_key] = r.size;
  const dashboardTiles: Record<string, string[]> = {};
  for (const r of (await qx.query('SELECT board, tile_id FROM user_dashboard_tile WHERE user_id = $1 ORDER BY board, position', [userId])).rows) (dashboardTiles[r.board] ??= []).push(r.tile_id);
  const favoriteLinks = (await qx.query('SELECT id, title, url FROM user_favorite_link WHERE user_id = $1 ORDER BY position', [userId])).rows.map((r) => ({ id: r.id, title: r.title, url: r.url }));
  const vipMails: VipMail[] = (await qx.query('SELECT address, label FROM user_vip_mail WHERE user_id = $1 ORDER BY position, address', [userId])).rows.map((r) => ({ address: r.address, label: r.label }));
  const notify: Record<string, NotifyRule> = {};
  for (const r of (await qx.query('SELECT event, sound, popup FROM user_notify WHERE user_id = $1', [userId])).rows) notify[r.event] = { sound: r.sound, popup: r.popup };
  return { theme, hiddenModules, hiddenTiles, listColumns, listView, tileSizes, dashboardTiles, favoriteLinks, vipMails, notify };
}

const KEY_RE = /^[a-zA-Z0-9_.:-]{1,80}$/;

export function registerSystemRoutes(r: Router, { db, config }: AppDeps): void {
  /* ------------------------------------------------------------ Benutzer */
  r.get('/api/v1/users', async (req) => {
    actorOf(req);
    return (
      await db.query('SELECT u.id, u.display_name, s.contact_id FROM app_user u LEFT JOIN user_self_contact s ON s.user_id = u.id WHERE u.active ORDER BY u.display_name')
    ).rows.map((u) => ({ id: u.id, displayName: u.display_name, contactId: u.contact_id ?? null }));
  });

  /* ------------------------------------------------------------ Nachschlagewerte (R13) */
  r.get('/api/v1/lookups', async (req) => {
    actorOf(req);
    const type = req.query.get('type');
    if (type) {
      if (!(type in LOOKUP_TYPES)) throw new ApiError('validation', 'Unbekannter Nachschlagetyp.');
      return (await db.query('SELECT * FROM lookup_value WHERE type = $1 AND active ORDER BY sort_order, label COLLATE cmx_sort', [type])).rows.map(rowToLookup);
    }
    return (await db.query('SELECT * FROM lookup_value ORDER BY type, sort_order, label COLLATE cmx_sort')).rows.map(rowToLookup);
  });
  r.post('/api/v1/lookups', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'lookups.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.type !== 'string' || !(b.type in LOOKUP_TYPES) || typeof b.label !== 'string') throw new ApiError('validation', 'Typ und Bezeichnung sind erforderlich.');
    if (!cleanLabel(b.label)) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
    if (b.type === 'time.hourlyRate' && !HOURLY_RATE_RE.test(cleanLabel(b.label).replace(',', '.'))) throw new ApiError('validation', 'Stundensatz als Zahl eingeben, z. B. 150 oder 162.50.');
    const category = statusCategory(b.type, b.category);
    return withTx(db, async (tx) => {
      const { value, created, revived } = await upsertLookup(tx, actor, b.type as LookupType, b.label as string, category);
      if (!created && !revived) throw new ApiError('duplicate', `„${value.label}“ existiert bereits.`);
      return value;
    });
  });
  /** Status-Tabellen: Grundbedeutung Pflicht und gültig; andere Tabellen: keine. */
  function statusCategory(type: string, category: unknown): string | null {
    if (isKindLookup(type)) {
      // Artikelkategorie: Art (Produkt/Dienstleistung) oder ohne Zuordnung für beide
      if (category === undefined || category === null || category === '') return null;
      if (typeof category !== 'string' || !(category in LOOKUP_KIND_TEXT[type])) throw new ApiError('validation', 'Bitte Produkt oder Dienstleistung wählen.');
      return category;
    }
    if (!isStatusLookup(type)) {
      if (category !== undefined && category !== null) throw new ApiError('validation', 'Eine Grundbedeutung gibt es nur bei Status-Tabellen.');
      return null;
    }
    if (typeof category !== 'string' || !(category in STATUS_CATEGORY_TEXT[type])) throw new ApiError('validation', 'Bitte eine gültige Grundbedeutung wählen.');
    return category;
  }
  /* Altversion „verwendet in“: alle Fremdschlüssel auf lookup_value zählen (ohne gelöschte Datensätze) */
  r.get('/api/v1/lookups/usage', async (req) => {
    requirePerm(actorOf(req), 'lookups.write');
    const fks = (
      await db.query(
        `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col,
                EXISTS (SELECT 1 FROM pg_attribute d WHERE d.attrelid = c.conrelid AND d.attname = 'deleted_at' AND NOT d.attisdropped) AS soft
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f' AND c.confrelid = 'lookup_value'::regclass AND array_length(c.conkey, 1) = 1`,
      )
    ).rows as { tbl: string; col: string; soft: boolean }[];
    if (!fks.length) return {};
    const q2 = (x: string) => `"${x.replace(/"/g, '')}"`;
    const union = fks.map((f) => `SELECT ${q2(f.col)} AS id FROM ${q2(f.tbl)} WHERE ${q2(f.col)} IS NOT NULL${f.soft ? ' AND deleted_at IS NULL' : ''}`).join(' UNION ALL ');
    const rows = (await db.query(`SELECT id::text, count(*)::int AS n FROM (${union}) u GROUP BY id`)).rows as { id: string; n: number }[];
    return Object.fromEntries(rows.map((r2) => [r2.id, r2.n]));
  });
  r.patch('/api/v1/lookups/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'lookups.write');
    const id = req.params.id!;
    const b = await req.body();
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
    if (!isRecord(b)) throw new ApiError('validation', 'Ungültige Änderung.');
    if (b.label !== undefined && (typeof b.label !== 'string' || !cleanLabel(b.label))) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
    if (b.active !== undefined && typeof b.active !== 'boolean') throw new ApiError('validation', 'Ungültiger Aktiv-Wert.');
    if (b.sortOrder !== undefined && (typeof b.sortOrder !== 'number' || !Number.isInteger(b.sortOrder) || b.sortOrder < 0 || b.sortOrder > 100000)) throw new ApiError('validation', 'Ungültige Reihenfolge.');
    if (b.description !== undefined && (typeof b.description !== 'string' || b.description.length > 4000)) throw new ApiError('validation', 'Beschreibung ist zu lang (höchstens 4000 Zeichen).');
    if (b.parentId !== undefined && b.parentId !== null && (typeof b.parentId !== 'string' || !UUID_RE.test(b.parentId))) throw new ApiError('validation', 'Ungültige Kategorie.');
    if (b.label === undefined && b.active === undefined && b.sortOrder === undefined && b.description === undefined && b.parentId === undefined && b.category === undefined) throw new ApiError('validation', 'Keine Änderung angegeben.');
    const label = typeof b.label === 'string' ? cleanLabel(b.label) : null;
    // Beschreibung aus dem einfachen Editor (Regel 102)
    const description = typeof b.description === 'string' ? cleanLight(b.description.trim()) : null;
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT * FROM lookup_value WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
      if (typeof b.description === 'string' && b.description.trim() && !LOOKUP_DESCRIBED.includes(cur.type)) throw new ApiError('validation', 'Diese Nachschlagetabelle hat keine Beschreibungen.');
      if (cur.type === 'time.hourlyRate' && label && !HOURLY_RATE_RE.test(label)) throw new ApiError('validation', 'Stundensatz als Zahl eingeben, z. B. 150 oder 162.50.');
      if (typeof b.parentId === 'string') {
        if (cur.type !== 'inventory.subcategory') throw new ApiError('validation', 'Nur Unterkategorien gehören zu einer Kategorie.');
        const p = (await tx.query('SELECT type FROM lookup_value WHERE id = $1', [b.parentId])).rows[0];
        if (p?.type !== 'inventory.category') throw new ApiError('validation', 'Kategorie nicht gefunden.');
        await tx.query('UPDATE lookup_value SET parent_id = $2 WHERE id = $1', [id, b.parentId]);
      } else if (b.parentId === null) await tx.query('UPDATE lookup_value SET parent_id = NULL WHERE id = $1', [id]);
      // Altversion: Grundbedeutung eines verwendeten Status nicht nachträglich ändern (Fortschritt/Wartezeit bestehender Einträge)
      if (b.category !== undefined && b.category !== cur.category) {
        const cat = statusCategory(cur.type, b.category);
        const used = await tx.query('SELECT 1 FROM project WHERE status_id = $1 UNION ALL SELECT 1 FROM task WHERE status_id = $1 UNION ALL SELECT 1 FROM ticket WHERE status_id = $1 LIMIT 1', [id]);
        if (used.rowCount) throw new ApiError('conflict', 'Die Grundbedeutung eines verwendeten Status kann nicht geändert werden. Bitte einen neuen Status anlegen.');
        await tx.query('UPDATE lookup_value SET category = $2 WHERE id = $1', [id, cat]);
      }
      if (label !== null) {
        const dup = await tx.query('SELECT 1 FROM lookup_value WHERE type = $1 AND normalized = $2 AND id <> $3', [cur.type, normalizeLookupLabel(label), id]);
        if (dup.rowCount) throw new ApiError('duplicate', 'Gleichwertiger Auswahlwert existiert bereits.');
      }
      const res = await tx.query(
        'UPDATE lookup_value SET label = coalesce($2, label), normalized = coalesce($3, normalized), active = coalesce($4, active), sort_order = coalesce($5, sort_order), description = coalesce($6, description) WHERE id = $1 RETURNING *',
        [id, label, label !== null ? normalizeLookupLabel(label) : null, typeof b.active === 'boolean' ? b.active : null, typeof b.sortOrder === 'number' ? b.sortOrder : null, description],
      );
      const what = [label !== null && label !== cur.label ? `umbenannt in „${label}“` : '', typeof b.active === 'boolean' && b.active !== cur.active ? (b.active ? 'aktiviert' : 'deaktiviert') : '', typeof b.sortOrder === 'number' && b.sortOrder !== cur.sort_order ? 'Reihenfolge geändert' : '', description !== null && description !== cur.description ? 'Beschreibung geändert' : '', b.parentId !== undefined && b.parentId !== cur.parent_id ? 'Kategorie geändert' : '', b.category !== undefined && b.category !== cur.category ? 'Grundbedeutung geändert' : ''].filter(Boolean);
      if (what.length) await audit(tx, actor, 'lookup', id, 'update', `Auswahlwert „${res.rows[0].label}“ ${what.join(', ')}`);
      return rowToLookup(res.rows[0]);
    });
  });
  r.delete('/api/v1/lookups/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'lookups.delete');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
    await withTx(db, async (tx) => {
      const lv = (await tx.query('SELECT label FROM lookup_value WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!lv) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
      try {
        await tx.query('DELETE FROM lookup_value WHERE id = $1', [id]);
      } catch (e) {
        if ((e as { code?: string }).code === '23503') throw new ApiError('conflict', `„${lv.label}“ wird noch verwendet und kann nicht gelöscht werden.`);
        throw e;
      }
      await audit(tx, actor, 'lookup', id, 'delete', `Auswahlwert „${lv.label}“ gelöscht`);
    });
  });

  /* ------------------------------------------------------------ Zusatzfelder (EAV) */
  const cfRow = (x: Record<string, unknown>): CustomFieldDefinition => ({ id: x.id as string, module: x.module as CustomFieldDefinition['module'], label: x.label as string, type: x.type as CustomFieldDefinition['type'], sortOrder: x.sort_order as number });
  r.get('/api/v1/custom-fields', async (req) => {
    actorOf(req);
    const m = req.query.get('module');
    if (m !== 'contacts' && m !== 'articles') throw new ApiError('validation', 'Unbekanntes Modul.');
    return (await db.query('SELECT * FROM custom_field_definition WHERE module = $1 ORDER BY sort_order, label', [m])).rows.map(cfRow);
  });
  const saveCf = async (actorReq: Parameters<typeof actorOf>[0], id: string | null) => {
    const actor = actorOf(actorReq);
    requirePerm(actor, 'settings.manage');
    const b = await actorReq.body();
    if (!isRecord(b) || (b.module !== 'contacts' && b.module !== 'articles') || typeof b.label !== 'string' || !b.label.trim() || !(String(b.type) in CUSTOM_FIELD_TYPE_LABEL)) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
    const sortOrder = Number.isInteger(b.sortOrder) ? (b.sortOrder as number) : 0;
    return withTx(db, async (tx) => {
      const res = id
        ? await tx.query('UPDATE custom_field_definition SET module = $2, label = $3, type = $4, sort_order = $5 WHERE id = $1 RETURNING *', [id, b.module, (b.label as string).trim(), b.type, sortOrder])
        : await tx.query('INSERT INTO custom_field_definition (id, module, label, type, sort_order) VALUES ($1, $2, $3, $4, $5) RETURNING *', [randomUUID(), b.module, (b.label as string).trim(), b.type, sortOrder]);
      if (!res.rows[0]) throw new ApiError('not_found', 'Zusatzfeld nicht gefunden.');
      await audit(tx, actor, 'settings', res.rows[0].id, id ? 'update' : 'create', `Zusatzfeld „${res.rows[0].label}“ gespeichert`);
      return cfRow(res.rows[0]);
    });
  };
  r.post('/api/v1/custom-fields', (req) => saveCf(req, null));
  r.put('/api/v1/custom-fields/:id', (req) => {
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Zusatzfeld nicht gefunden.');
    return saveCf(req, req.params.id!);
  });
  r.delete('/api/v1/custom-fields/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Zusatzfeld nicht gefunden.');
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM custom_field_definition WHERE id = $1', [req.params.id]);
      await audit(tx, actor, 'settings', req.params.id!, 'delete', 'Zusatzfeld gelöscht');
    });
  });

  /* ------------------------------------------------------------ Einstellungen (R15), Präferenzen */
  r.get('/api/v1/settings', async (req) => {
    actorOf(req);
    const settings = await loadSettings(db);
    applyRegion(settings); // auch nach einem Datenimport gilt damit das richtige Land
    return settings;
  });
  r.patch('/api/v1/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Einstellungen erwartet.');
    const saved = await withTx(db, async (tx) => {
      if (b.dateFormat !== undefined) await tx.query("UPDATE system_setting SET value = $1 WHERE key = 'date_format'", [b.dateFormat]);
      if (b.defaultCountry !== undefined) {
        const code = b.defaultCountry;
        if (typeof code !== 'string' || !REGION_COUNTRIES.includes(code)) throw new ApiError('validation', 'Unbekanntes Land.', [{ field: 'defaultCountry', message: 'Bitte ein Land aus der Liste wählen.' }]);
        const before = await loadSettings(tx);
        if (code !== before.defaultCountry) {
          const next = withHomeCountry(code, before.defaultCountries, before.moduleCountries);
          await tx.query("INSERT INTO system_setting (key, value) VALUES ('default_currency', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [next.currency]);
          // eigene Vorgaben für Artikel und Belege gehörten zum bisherigen Land
          await tx.query("DELETE FROM system_setting WHERE key IN ('default_currency_articles', 'default_currency_receipts')");
          await tx.query('DELETE FROM default_country');
          for (const [i, c] of next.defaultCountries.entries()) await tx.query('INSERT INTO default_country (code, name, currency, sort_order) VALUES ($1, $2, $3, $4)', [c.code, c.name, c.currency, i]);
          await tx.query('DELETE FROM module_country');
          for (const [m, codes] of Object.entries(next.moduleCountries))
            for (const [i, c] of codes.entries()) await tx.query('INSERT INTO module_country (module, code, sort_order) VALUES ($1, $2, $3)', [m, c, i]);
          await audit(tx, actor, 'settings', 'system', 'update', `Land der Installation: ${countryName(before.defaultCountry)} → ${countryName(code)} (${next.currency})`);
        }
      }
      if (b.defaultCurrency !== undefined) await tx.query("UPDATE system_setting SET value = $1 WHERE key = 'default_currency'", [b.defaultCurrency]);
      if (b.rustdeskApiServer !== undefined) {
        const v = typeof b.rustdeskApiServer === 'string' ? b.rustdeskApiServer.trim() : null;
        if (v === null || (v && !/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/?$/.test(v))) throw new ApiError('validation', 'API-Server als Adresse eingeben, z. B. https://rustdesk.example.ch (leer = OSS).', [{ field: 'rustdeskApiServer', message: 'z. B. https://rustdesk.example.ch' }]);
        await tx.query("INSERT INTO system_setting (key, value) VALUES ('rustdesk_api_server', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [v]);
      }
      if (b.storageQuotaBytes !== undefined) {
        if (!Number.isInteger(b.storageQuotaBytes) || (b.storageQuotaBytes as number) <= 0) throw new ApiError('validation', 'Ungültiges Kontingent.');
        await tx.query("UPDATE system_setting SET value = $1 WHERE key = 'storage_quota_bytes'", [String(b.storageQuotaBytes)]);
      }
      if (b.receiptPrint !== undefined) {
        // G40: Druckvorlage – nur bekannte Belegarten/Profile, Textlängen begrenzt
        const rp = b.receiptPrint;
        if (!isRecord(rp)) throw new ApiError('validation', 'Ungültige Druckvorlage.');
        for (const [k, key] of [['exemptNote', 'receipt_exempt_note'], ['terms', 'receipt_terms']] as const) {
          if (rp[k] === undefined) continue;
          if (typeof rp[k] !== 'string' || (rp[k] as string).length > 20000) throw new ApiError('validation', 'Ungültiger Text in der Druckvorlage.', [{ field: `receiptPrint.${k}`, message: 'Text zu lang (max. 20 000 Zeichen).' }]);
          await tx.query('UPDATE system_setting SET value = $1 WHERE key = $2', [cleanLight(rp[k] as string), key]);
        }
        // 3.6 Payrexx: Instanzname oder https://<instanz>.payrexx.com (normalisiert), Terminal-ID als Text
        if (rp.payrexxInstance !== undefined) {
          const inst = typeof rp.payrexxInstance === 'string' ? payrexxInstance(rp.payrexxInstance) : null;
          if (inst === null) throw new ApiError('validation', PAYREXX_INSTANCE_ERROR, [{ field: 'receiptPrint.payrexxInstance', message: PAYREXX_INSTANCE_ERROR }]);
          await tx.query("UPDATE system_setting SET value = $1 WHERE key = 'receipt_payrexx_instance'", [inst]);
        }
        if (rp.payrexxTerminalId !== undefined) {
          if (typeof rp.payrexxTerminalId !== 'string' || !isValidPayrexxTerminalId(rp.payrexxTerminalId.trim()))
            throw new ApiError('validation', 'Ungültige Payrexx-Terminal-ID.', [{ field: 'receiptPrint.payrexxTerminalId', message: 'Höchstens 255 Zeichen ohne Steuerzeichen.' }]);
          await tx.query("UPDATE system_setting SET value = $1 WHERE key = 'receipt_payrexx_terminal_id'", [rp.payrexxTerminalId.trim()]);
        }
        if (rp.types !== undefined) {
          if (!isRecord(rp.types)) throw new ApiError('validation', 'Ungültige Druckvorlage.');
          for (const [type, t] of Object.entries(rp.types)) {
            if (!RECEIPT_TYPE_ORDER.includes(type as ReceiptType) || !isRecord(t) || !LETTER_PROFILES.some((p) => p.value === t.profile) || typeof t.footer !== 'string' || t.footer.length > 4000)
              throw new ApiError('validation', 'Ungültige Druckvorlage.', [{ field: `receiptPrint.types.${type}`, message: 'Belegart, Briefprofil oder Fusstext ungültig (Fusstext max. 4000 Zeichen).' }]);
            await tx.query('INSERT INTO receipt_print_type (receipt_type, profile, footer) VALUES ($1, $2, $3) ON CONFLICT (receipt_type) DO UPDATE SET profile = EXCLUDED.profile, footer = EXCLUDED.footer', [type, t.profile, cleanLight(t.footer)]);
          }
        }
      }
      if (b.receiptMail !== undefined) {
        // Regel 151: Vorlagen je Belegtyp und HTML-Signatur der Beleg-Mails
        const rm = b.receiptMail;
        if (!isRecord(rm)) throw new ApiError('validation', 'Ungültige E-Mail-Vorlage.');
        const issues = receiptMailIssues(rm);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        for (const [type, t] of Object.entries((rm.types ?? {}) as Record<string, { subject: string; body: string }>))
          await tx.query('INSERT INTO receipt_mail_template (receipt_type, subject, body) VALUES ($1, $2, $3) ON CONFLICT (receipt_type) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body', [type, t.subject.trim(), cleanLight(t.body)]);
        if (rm.signature !== undefined) await tx.query('INSERT INTO receipt_mail_settings (id, signature) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET signature = EXCLUDED.signature', [sanitizeMailHtml(rm.signature as string)]);
      }
      if (b.moduleCountries !== undefined) {
        if (!isRecord(b.moduleCountries)) throw new ApiError('validation', 'Ungültige Länderauswahl.');
        const before = await loadModuleCountries(tx);
        for (const [m, codes] of Object.entries(b.moduleCountries)) {
          if (!(m in COUNTRY_MODULES)) throw new ApiError('validation', 'Ungültiger Fachbereich für die Länderauswahl.');
          const msg = checkCountrySelection(codes);
          if (msg) throw new ApiError('validation', msg, [{ field: `moduleCountries.${m}`, message: msg }]);
          const list = codes as string[];
          if (list.join() === before[m as CountryModule].join()) continue; // exakte Wiederholung ohne Protokolleintrag
          await tx.query('DELETE FROM module_country WHERE module = $1', [m]);
          for (const [i, code] of list.entries()) await tx.query('INSERT INTO module_country (module, code, sort_order) VALUES ($1, $2, $3)', [m, code, i]);
          const added = list.filter((c) => !before[m as CountryModule].includes(c)).map(countryName);
          const removed = before[m as CountryModule].filter((c) => !list.includes(c)).map(countryName);
          const what = [added.length ? `hinzugefügt: ${added.join(', ')}` : '', removed.length ? `entfernt: ${removed.join(', ')}` : '', !added.length && !removed.length ? 'Reihenfolge geändert' : ''].filter(Boolean).join('; ');
          await audit(tx, actor, 'settings', 'system', 'update', `Länderauswahl ${COUNTRY_MODULES[m as CountryModule]}: ${what}`);
        }
      }
      if (b.moduleCurrencies !== undefined) {
        if (!isRecord(b.moduleCurrencies)) throw new ApiError('validation', 'Ungültige Standardwährung.');
        const sel = await loadModuleCountries(tx);
        for (const [m, cur] of Object.entries(b.moduleCurrencies)) {
          if (m !== 'articles' && m !== 'receipts') throw new ApiError('validation', 'Ungültiger Fachbereich für die Standardwährung.');
          if (typeof cur !== 'string' || !currenciesFor(sel[m]).includes(cur))
            throw new ApiError('validation', 'Die Standardwährung muss zu einem Land der Länderauswahl gehören.', [{ field: `moduleCurrencies.${m}`, message: 'Währung nicht in der Länderauswahl.' }]);
          await tx.query('INSERT INTO system_setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [`default_currency_${m}`, cur]);
          await audit(tx, actor, 'settings', 'system', 'update', `Standardwährung ${COUNTRY_MODULES[m]}: ${cur}`);
        }
      }
      if (b.defaultCountries !== undefined) {
        if (!Array.isArray(b.defaultCountries) || b.defaultCountries.length > 300) throw new ApiError('validation', 'Ungültige Länderliste.');
        await tx.query('DELETE FROM default_country');
        for (const [i, c] of (b.defaultCountries as unknown[]).entries()) {
          if (!isRecord(c) || typeof c.code !== 'string' || typeof c.name !== 'string' || typeof c.currency !== 'string') throw new ApiError('validation', 'Ungültige Länderliste.');
          await tx.query('INSERT INTO default_country (code, name, currency, sort_order) VALUES ($1, $2, $3, $4)', [c.code, c.name, c.currency, i]);
        }
      }
      await audit(tx, actor, 'settings', 'system', 'update', 'Systemeinstellungen geändert');
      return loadSettings(tx);
    });
    applyRegion(saved);
    return saved;
  });

  r.get('/api/v1/me/preferences', async (req) => loadPreferences(db, actorOf(req).user.id));
  r.patch('/api/v1/me/preferences', async (req) => {
    const uid = actorOf(req).user.id;
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Präferenzen erwartet.');
    return withTx(db, async (tx) => {
      if (b.theme !== undefined) {
        if (!['light', 'dark', 'system'].includes(String(b.theme))) throw new ApiError('validation', 'Ungültiges Farbschema.');
        await tx.query('INSERT INTO user_preference (user_id, theme) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET theme = EXCLUDED.theme', [uid, b.theme]);
      }
      // Kacheln: hierarchische Schlüssel des Dashboard-Baums (Original CMX One: ~280 feste Einträge plus Datensatz-Karten)
      const keyList = (v: unknown, max = 200) => {
        if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !KEY_RE.test(x))) throw new ApiError('validation', 'Ungültige Liste.');
        return [...new Set(v as string[])];
      };
      if (b.hiddenModules !== undefined) {
        const keys = keyList(b.hiddenModules);
        await tx.query('DELETE FROM user_hidden_module WHERE user_id = $1', [uid]);
        for (const k of keys) await tx.query('INSERT INTO user_hidden_module (user_id, module_key) VALUES ($1, $2)', [uid, k]);
      }
      if (b.hiddenTiles !== undefined) {
        const keys = keyList(b.hiddenTiles, 2000);
        await tx.query('DELETE FROM user_hidden_tile WHERE user_id = $1', [uid]);
        for (const k of keys) await tx.query('INSERT INTO user_hidden_tile (user_id, tile_key) VALUES ($1, $2)', [uid, k]);
      }
      if (b.listColumns !== undefined) {
        if (!isRecord(b.listColumns)) throw new ApiError('validation', 'Ungültige Spaltenkonfiguration.');
        await tx.query('DELETE FROM user_list_column WHERE user_id = $1', [uid]);
        for (const [listKey, cols] of Object.entries(b.listColumns)) {
          if (!KEY_RE.test(listKey) || !Array.isArray(cols) || cols.length > 100) throw new ApiError('validation', 'Ungültige Spaltenkonfiguration.');
          for (const [i, c] of cols.entries()) {
            if (!isRecord(c) || typeof c.key !== 'string' || !KEY_RE.test(c.key) || typeof c.visible !== 'boolean' || typeof c.width !== 'number') throw new ApiError('validation', 'Ungültige Spaltenkonfiguration.');
            await tx.query('INSERT INTO user_list_column (user_id, list_key, column_key, position, visible, width_px) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [uid, listKey, c.key, i, c.visible, Math.min(800, Math.max(30, Math.round(c.width)))]);
          }
        }
      }
      if (b.tileSizes !== undefined) {
        if (!isRecord(b.tileSizes) || Object.keys(b.tileSizes).length > 50) throw new ApiError('validation', 'Ungültige Kachelgrössen.');
        await tx.query('DELETE FROM user_tile_size WHERE user_id = $1', [uid]);
        for (const [k, v] of Object.entries(b.tileSizes)) {
          if (!KEY_RE.test(k) || !TILE_SIZES.includes(v as TileSize)) throw new ApiError('validation', 'Ungültige Kachelgrösse.');
          await tx.query('INSERT INTO user_tile_size (user_id, tile_key, size) VALUES ($1, $2, $3)', [uid, k, v]);
        }
      }
      if (b.dashboardTiles !== undefined) {
        if (!isRecord(b.dashboardTiles) || Object.keys(b.dashboardTiles).length > 100) throw new ApiError('validation', 'Ungültige Kachelauswahl.');
        await tx.query('DELETE FROM user_dashboard_tile WHERE user_id = $1', [uid]);
        for (const [board, ids] of Object.entries(b.dashboardTiles)) {
          if (!KEY_RE.test(board) || !Array.isArray(ids) || ids.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) throw new ApiError('validation', 'Ungültige Kachelauswahl.');
          if (ids.length > MAX_DASHBOARD_TILES) throw new ApiError('validation', `Höchstens ${MAX_DASHBOARD_TILES} Kacheln je Dashboard.`);
          // inzwischen gelöschte Kacheln fallen weg; ob die Person eine Kachel sehen darf, prüft jeder Abruf der Werte
          await tx.query(
            'INSERT INTO user_dashboard_tile (user_id, board, tile_id, position) SELECT $1, $2, t.id, min(x.ord) FROM unnest($3::uuid[]) WITH ORDINALITY AS x(id, ord) JOIN display_tile t ON t.id = x.id GROUP BY t.id',
            [uid, board, ids],
          );
        }
      }
      if (b.favoriteLinks !== undefined) {
        if (!Array.isArray(b.favoriteLinks) || b.favoriteLinks.length > 50) throw new ApiError('validation', 'Höchstens 50 Lieblinks.');
        await tx.query('DELETE FROM user_favorite_link WHERE user_id = $1', [uid]);
        for (const [i, l] of (b.favoriteLinks as unknown[]).entries()) {
          if (!isRecord(l)) throw new ApiError('validation', 'Ungültiger Lieblink.');
          const issue = favoriteLinkIssue({ title: l.title, url: l.url });
          if (issue) throw new ApiError('validation', issue, [{ field: `favoriteLinks.${i}`, message: issue }]);
          const id = typeof l.id === 'string' && UUID_RE.test(l.id) ? l.id : randomUUID();
          await tx.query('INSERT INTO user_favorite_link (id, user_id, position, title, url) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING', [id, uid, i, (l.title as string).trim(), l.url]);
        }
      }
      // Mail-Dashboard: VIP-Absender (je eine Kachel) und Signale je Ereignis (15.12.2026)
      if (b.vipMails !== undefined) {
        if (!Array.isArray(b.vipMails) || b.vipMails.length > MAX_VIP_MAILS) throw new ApiError('validation', `Höchstens ${MAX_VIP_MAILS} VIP-Absender.`);
        const seen = new Set<string>();
        const list: VipMail[] = [];
        for (const [i, v] of (b.vipMails as unknown[]).entries()) {
          if (!isRecord(v)) throw new ApiError('validation', 'Ungültiger VIP-Absender.');
          const issue = vipMailIssue({ address: v.address, label: v.label ?? '' });
          if (issue) throw new ApiError('validation', issue, [{ field: `vipMails.${i}`, message: issue }]);
          const n = normalizeVip({ address: v.address as string, label: (v.label as string | undefined) ?? '' });
          if (!seen.has(n.address)) (seen.add(n.address), list.push(n));
        }
        await tx.query('DELETE FROM user_vip_mail WHERE user_id = $1', [uid]);
        for (const [i, v] of list.entries()) await tx.query('INSERT INTO user_vip_mail (user_id, address, label, position) VALUES ($1, $2, $3, $4)', [uid, v.address, v.label, i]);
      }
      if (b.notify !== undefined) {
        if (!isRecord(b.notify)) throw new ApiError('validation', 'Ungültige Signale.');
        const out: [string, NotifyRule][] = [];
        for (const [k, v] of Object.entries(b.notify)) {
          if (!isNotifyEvent(k) || !isRecord(v) || !NOTIFY_LEVELS.includes(v.sound as NotifyLevel) || typeof v.popup !== 'boolean') throw new ApiError('validation', 'Ungültiges Signal.');
          out.push([k, { sound: v.sound as NotifyLevel, popup: v.popup }]);
        }
        await tx.query('DELETE FROM user_notify WHERE user_id = $1', [uid]);
        for (const [k, v] of out) await tx.query('INSERT INTO user_notify (user_id, event, sound, popup) VALUES ($1, $2, $3, $4)', [uid, k, v.sound, v.popup]);
      }
      if (b.listView !== undefined) {
        if (!isRecord(b.listView)) throw new ApiError('validation', 'Ungültige Ansicht.');
        await tx.query('DELETE FROM user_list_view WHERE user_id = $1', [uid]);
        for (const [k, v] of Object.entries(b.listView)) {
          if (!KEY_RE.test(k) || !LIST_VIEWS.includes(v as ListView)) throw new ApiError('validation', 'Ungültige Ansicht.');
          await tx.query('INSERT INTO user_list_view (user_id, list_key, view) VALUES ($1, $2, $3)', [uid, k, v]);
        }
      }
      return loadPreferences(tx, uid);
    });
  });

  /* ------------------------------------------------------------ Benachrichtigungen */
  r.get('/api/v1/me/notifications', async (req): Promise<Notification[]> => {
    const uid = actorOf(req).user.id;
    // ältere Mitteilungen ohne Ziel: Ticketnummer im Titel („Systemalarm T-000001“) führt zum Ticket (15.12.2026)
    const rows = (
      await db.query(
        `SELECT n.*, (SELECT t.id FROM ticket t WHERE n.href IS NULL AND t.number = substring(n.title from 'T-[0-9]+') AND t.deleted_at IS NULL LIMIT 1) AS ticket_id
           FROM notification n WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 100`,
        [uid],
      )
    ).rows;
    return rows.map((n) => ({ id: n.id, at: n.created_at, title: n.title, body: n.body, read: n.read_at !== null, href: n.href ?? (n.ticket_id ? `#/tickets/${n.ticket_id}?module=tickets` : /^Systemalarm/.test(n.title) ? '#/monitoring?module=monitoring' : null) }));
  });
  r.post('/api/v1/me/notifications/:id/read', async (req) => {
    const uid = actorOf(req).user.id;
    const id = req.params.id!;
    if (id === 'all') await db.query('UPDATE notification SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [uid]);
    else if (UUID_RE.test(id)) await db.query('UPDATE notification SET read_at = now() WHERE user_id = $1 AND id = $2 AND read_at IS NULL', [uid, id]);
    else throw new ApiError('not_found', 'Benachrichtigung nicht gefunden.');
  });

  /* ------------------------------------------------------------ Globale Suche (rechtegefiltert) */
  const SEARCHABLE = ['contact', 'article', 'receipt', 'project', 'task', 'ticket', 'file', 'server', 'instance', 'inventory', 'snippet', 'sshkey', 'credential'];
  r.get('/api/v1/search', async (req): Promise<SearchHit[]> => {
    const actor = actorOf(req);
    const term = (req.query.get('q') ?? '').trim().slice(0, 100);
    if (term.length < 2) return [];
    // „nur hier suchen“ (16.12.2026): optional ein Modul; unbekannte Werte → keine Treffer
    const only = req.query.get('entity');
    if (only && !SEARCHABLE.includes(only)) return [];
    const like = `%${term.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const hits: SearchHit[] = [];
    for (const name of only ? [only] : SEARCHABLE) {
      const def = byEntity.get(name)!;
      if (!can(actor.user, `${def.module}.read` as never)) continue;
      const exprs = listExpressions(def as never);
      const cond = searchKeysOf(def as never).map((k) => `coalesce(${exprs[k]}, '') ILIKE $1 ESCAPE '\\'`).join(' OR ');
      const params: unknown[] = [like, 30 - hits.length];
      const acc = accessSql(def as never, actor, 'read', params);
      const res = await db.query(`SELECT t.id, ${def.titleExpr} AS title FROM ${q(def.table)} t WHERE t.deleted_at IS NULL AND (${cond})${acc ? ` AND ${acc}` : ''} ORDER BY ${def.titleExpr} COLLATE cmx_sort LIMIT $2`, params);
      // Globale Suche: nur Titel und Art des Treffers, kein Textausschnitt (Entscheid 14.12.2026)
      for (const row of res.rows) {
        hits.push({ entity: def.entity as SearchHit['entity'], id: row.id, title: row.title, subtitle: ENTITY_LABEL[def.entity] ?? def.entity, href: def.href(row.id) });
      }
      if (hits.length >= 30) break;
    }
    return hits;
  });

  /* ------------------------------------------------------------ Audit */
  r.get('/api/v1/audit', async (req) => {
    const actor = actorOf(req);
    const entity = req.query.get('entity') ?? undefined;
    const id = req.query.get('id') ?? undefined;
    // Nur Verlauf von Modulen, die der Benutzer lesen darf; Gesamtprotokoll nur mit settings.manage
    if (entity) {
      const def = byEntity.get(entity);
      if (def) requirePerm(actor, `${def.module}.read`);
      else if (!can(actor.user, 'settings.manage')) throw new ApiError('forbidden', 'Für diese Aktion fehlt die Berechtigung.');
    } else requirePerm(actor, 'settings.manage');
    return listAudit(db, entity, id);
  });

  /* ------------------------------------------------------------ Papierkorb */
  r.get('/api/v1/trash', async (req): Promise<TrashEntry[]> => {
    const actor = actorOf(req);
    const out: TrashEntry[] = [];
    for (const def of ENTITIES as EntityDef[]) {
      if (!can(actor.user, `${def.module}.read` as never)) continue;
      const params: unknown[] = [];
      const acc = accessSql(def as never, actor, 'read', params);
      const res = await db.query(`SELECT t.id, ${def.titleExpr} AS title, t.deleted_at FROM ${q(def.table)} t WHERE t.deleted_at IS NOT NULL${acc ? ` AND ${acc}` : ''} ORDER BY t.deleted_at DESC LIMIT 500`, params);
      for (const row of res.rows) {
        const deletedAt = new Date(row.deleted_at).toISOString();
        out.push({ entity: def.entity, id: row.id, title: row.title, deletedAt, purgeAt: trashPurgeAt(deletedAt) });
      }
    }
    // Meetings (eigene Tabelle, nur eigene; 15.12.2026)
    if (can(actor.user, 'contacts.read' as never))
      for (const m of await meetingTrash.list(db, actor.user.id)) out.push({ entity: meetingTrash.entity, id: m.id, title: m.title, deletedAt: m.deletedAt, purgeAt: trashPurgeAt(m.deletedAt) });
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  });
  r.post('/api/v1/trash/:entity/:id/restore', async (req) => {
    if (req.params.entity === meetingTrash.entity) {
      if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Nicht gefunden.');
      return meetingTrash.restore(db, actorOf(req), req.params.id!);
    }
    const def = byEntity.get(req.params.entity!);
    if (!def) throw new ApiError('not_found', 'Unbekannter Typ.');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Nicht gefunden.');
    await restoreRecord(db, def as never, req.params.id!, actorOf(req));
  });
  r.delete('/api/v1/trash/:entity/:id', async (req) => {
    const actor = actorOf(req);
    if (req.params.entity === meetingTrash.entity) {
      if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Nicht gefunden.');
      return meetingTrash.purge(db, actor, req.params.id!);
    }
    const def = byEntity.get(req.params.entity!);
    if (!def) throw new ApiError('not_found', 'Unbekannter Typ.');
    requirePerm(actor, `${def.module}.delete`);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Nicht gefunden.');
    await purgeOne(def as EntityDef, id, actor);
  });
  /* Papierkorb leeren: jeden Eintrag einzeln (eigene Transaktion); noch verwendete bleiben liegen */
  r.delete('/api/v1/trash', async (req) => {
    const actor = actorOf(req);
    // G33: „Papierkorb leeren“ nur für Admins
    requirePerm(actor, 'settings.manage');
    let purged = 0;
    let skipped = 0;
    for (const def of ENTITIES as EntityDef[]) {
      if (!can(actor.user, `${def.module}.delete` as never)) continue;
      const params: unknown[] = [];
      const acc = accessSql(def as never, actor, 'write', params);
      const ids = (await db.query(`SELECT t.id FROM ${q(def.table)} t WHERE t.deleted_at IS NOT NULL${acc ? ` AND ${acc}` : ''} LIMIT 5000`, params)).rows.map((x) => x.id as string);
      for (const id of ids) {
        try {
          await purgeOne(def, id, actor);
          purged++;
        } catch (e) {
          if (e instanceof ApiError && (e.code === 'conflict' || e.code === 'not_found')) skipped++;
          else throw e;
        }
      }
    }
    // eigene Meetings im Papierkorb
    if (can(actor.user, 'contacts.delete' as never))
      for (const m of await meetingTrash.list(db, actor.user.id)) {
        await meetingTrash.purge(db, actor, m.id);
        purged++;
      }
    await audit(db, actor, 'trash', actor.user.id, 'delete', `Papierkorb geleert: ${purged} endgültig gelöscht${skipped ? `, ${skipped} noch verwendet` : ''}`);
    return { purged, skipped };
  });
  /** Endgültig löschen (gemeinsam mit der 90-Tage-Frist, siehe trash.ts). */
  const purgeOne = (def: EntityDef, id: string, actor: ReturnType<typeof actorOf>) => purgeRecord(db, config.storageDir, def, id, actor);

  /* ------------------------------------------------------------ Datenportabilität (R17): CSV mit stabilen IDs */
  // G34: Umfang im Body – { ids } markierte, { query } gefilterte Liste, {} alle. POST wegen Länge der ID-Liste (CSRF-geschützt).
  r.post('/api/v1/export/:file', async (req) => {
    const actor = actorOf(req);
    const m = /^([a-z-]+)\.csv$/.exec(req.params.file!);
    const def = m ? byResource.get(m[1]!) : undefined;
    if (!def) throw new ApiError('not_found', 'Unbekannte Ressource.');
    if (def.entity === 'credential') throw new ApiError('validation', 'Zugangsdaten werden nicht exportiert.');
    requirePerm(actor, `${def.module}.export`);
    const b = await req.body();
    if (b != null && !isRecord(b)) throw new ApiError('validation', 'Ungültiger Exportumfang.');
    let ids: Set<string> | null = null;
    let base: ListQuery = { page: 1, pageSize: 1000, includeArchived: true };
    let what = 'alle';
    if (b && 'ids' in b) {
      if (!Array.isArray(b.ids) || b.ids.length === 0 || b.ids.length > 10_000 || !b.ids.every((x) => typeof x === 'string' && UUID_RE.test(x))) throw new ApiError('validation', 'Ungültige Auswahl für den Export.');
      ids = new Set(b.ids as string[]);
      what = 'markierte';
    } else if (b && 'query' in b) {
      if (!isRecord(b.query)) throw new ApiError('validation', 'Ungültiger Exportumfang.');
      const q = b.query;
      const filters: Record<string, string> = {};
      if (q.filters !== undefined) {
        if (!isRecord(q.filters)) throw new ApiError('validation', 'Ungültige Filter.');
        for (const [k, v] of Object.entries(q.filters)) if (typeof v === 'string' && v.trim()) filters[k] = v.slice(0, 200);
      }
      const sort = isRecord(q.sort) && typeof q.sort.field === 'string' ? { field: q.sort.field, direction: (q.sort.direction === 'desc' ? 'desc' : 'asc') as SortDirection } : undefined;
      base = { page: 1, pageSize: 1000, filters, sort, search: typeof q.search === 'string' ? q.search.slice(0, 200) : undefined, includeArchived: q.includeArchived === true, archivedOnly: q.archivedOnly === true };
      what = 'gefilterte';
    }
    let rows: Record<string, unknown>[] = [];
    for (let page = 1; ; page++) {
      const res = await listRecords(db, def as never, { ...base, page }, actor);
      rows.push(...(res.items as unknown as Record<string, unknown>[]));
      if (rows.length >= res.total || !res.items.length) break;
    }
    // Rechte gelten weiter: markierte IDs ohne Leserecht fallen heraus, statt einen Fehler zu verraten
    if (ids) rows = rows.filter((x) => ids!.has(String(x.id)));
    const keys = Array.from(new Set(rows.flatMap((x) => Object.keys(x)))).filter((k) => {
      const v = rows.find((x) => x[k] != null)?.[k];
      return v == null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => typeof x !== 'object'));
    });
    const esc = (v: unknown) => {
      let s = Array.isArray(v) ? v.join('|') : v == null ? '' : String(v);
      // Schutz vor Formel-Injektion in Tabellenkalkulationen
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const content = [keys.join(';'), ...rows.map((x) => keys.map((k) => esc(x[k])).join(';'))].join('\n');
    await audit(db, actor, def.entity, 'export', 'export', `${rows.length} Datensätze als CSV exportiert (${what})`);
    return { fileName: `cmx-${def.resource}-${new Date().toISOString().slice(0, 10)}.csv`, content, count: rows.length };
  });

  /* ------------------------------------------------------------ G37: Datensicherung (ZIP wird im Browser gepackt) */
  const portDef = (res: string) => {
    const def = byResource.get(res);
    if (!def || def.resource === 'files') throw new ApiError('not_found', 'Unbekannte Ressource.');
    if (def.entity === 'credential') throw new ApiError('validation', 'Zugangsdaten werden nicht exportiert oder importiert.');
    return def;
  };
  const idList = (v: unknown): string[] => {
    if (!Array.isArray(v) || v.length > 10_000 || !v.every((x) => typeof x === 'string' && UUID_RE.test(x))) throw new ApiError('validation', 'Ungültige ID-Liste.');
    return (v as string[]).map((x) => x.toLowerCase());
  };

  /** Vom Server vergebene Nummer und Archivstand der Sicherung übernehmen – die Nummer nur, solange sie frei ist */
  const importedValues = async (def: ReturnType<typeof portDef>, rec: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = typeof rec.archived === 'boolean' ? { archived: rec.archived } : {};
    const col = def.cols.find((c) => c.readOnly && ['number', 'inventoryNumber', 'setNumber'].includes(c.f));
    const no = col ? rec[col.f] : null;
    if (col && typeof no === 'string' && /^[A-Z]{1,5}-[0-9A-Z-]{1,30}$/.test(no) && !(await db.query(`SELECT 1 FROM ${q(def.table)} WHERE ${q(col.c)} = $1`, [no])).rowCount) out[col.c] = no;
    return out;
  };

  /** Belegliste: verrechnete Leistungen stehen nicht in der Datei; bestehende Verbindungen bleiben, fremde entfallen. */
  const keepServiceSources = async (id: string | null, data: Record<string, unknown>) => {
    if (!Array.isArray(data.positions)) return;
    const rows = id ? (await db.query('SELECT id::text, time_entry_id, work_item_id, fixed_project_id FROM receipt_position WHERE receipt_id = $1', [id])).rows : [];
    const by = new Map(rows.map((x) => [x.id as string, x]));
    data.positions = data.positions.map((p: unknown) => {
      if (!isRecord(p)) return p;
      const x = by.get(String(p.id));
      return { ...p, timeEntryId: x?.time_entry_id ?? null, workItemId: x?.work_item_id ?? null, fixedProjectId: x?.fixed_project_id ?? null };
    });
  };

  r.post('/api/v1/portability/:res/existing', async (req) => {
    const actor = actorOf(req);
    const def = portDef(req.params.res!);
    requirePerm(actor, `${def.module}.import`);
    const b = await req.body();
    const ids = idList(isRecord(b) ? b.ids : null);
    if (!ids.length) return [];
    const params: unknown[] = [ids];
    const acc = accessSql(def as never, actor, 'read', params);
    const rows = (await db.query(`SELECT t.id, ${def.titleExpr} AS title, t.deleted_at IS NOT NULL AS deleted FROM ${q(def.table)} t WHERE t.id = ANY($1::uuid[])${acc ? ` AND ${acc}` : ''}`, params)).rows;
    return rows.map((x) => ({ id: x.id as string, title: String(x.title ?? ''), deleted: !!x.deleted }));
  });

  r.post('/api/v1/portability/:res/import', async (req) => {
    const actor = actorOf(req);
    const def = portDef(req.params.res!);
    requirePerm(actor, `${def.module}.import`);
    requirePerm(actor, `${def.module}.write`);
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.records) || (b.mode !== 'overwrite' && b.mode !== 'skip')) throw new ApiError('validation', 'Erwartet { records, mode }.');
    if (b.records.length > 10_000) throw new ApiError('validation', 'Höchstens 10 000 Datensätze je Import.');
    // Auswahlwerte der Herkunft (andere Installation = andere IDs); ältere Dateien haben keine
    const lookups = new Map((Array.isArray(b.lookups) ? b.lookups : []).filter(isRecord).map((l) => [String(l.id).toLowerCase(), l]));
    const META = ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived', 'isMe'];
    const res = { created: 0, updated: 0, skipped: 0, errors: [] as string[] };
    // Zuordnung und Datensatz in einer Transaktion: scheitert der Datensatz, bleibt kein neuer Auswahlwert zurück
    const save = (data: Record<string, unknown>, cmd: { id?: string }, opts: SaveOpts) =>
      withTx(db, async (tx) => saveRecordTx(tx, def as never, { ...cmd, data: await resolveImportedLookups(tx, actor, data, lookups), pendingLookups: [] } as never, actor, opts));
    let pending = (b.records as unknown[]).filter(isRecord);
    // Durchgänge, solange etwas gelingt: Bezüge innerhalb derselben Sicherung (z. B. Person → Organisation, verschachtelte Stücklisten) lösen sich auf
    while (pending.length) {
      const failed: { rec: Record<string, unknown>; msg: string }[] = [];
      for (const rec of pending) {
        const id = typeof rec.id === 'string' && UUID_RE.test(rec.id) ? rec.id.toLowerCase() : null;
        const data: Record<string, unknown> = Object.fromEntries(Object.entries(rec).filter(([k]) => !META.includes(k)));
        try {
          // „Das bin ich“ ist benutzergebunden: aktuelle Zuordnung des Importierenden bleibt, wird nie aus der Sicherung übernommen
          if (def.entity === 'contact') data.isMe = !!id && !!(await db.query('SELECT 1 FROM user_self_contact WHERE user_id = $1 AND contact_id = $2', [actor.user.id, id])).rowCount;
          if (def.entity === 'receipt') await keepServiceSources(id, data);
          const ex = id ? (await db.query(`SELECT deleted_at IS NOT NULL AS deleted FROM ${q(def.table)} WHERE id = $1`, [id])).rows[0] : undefined;
          if (ex && b.mode === 'skip') {
            res.skipped++;
            continue;
          }
          if (ex) {
            if (ex.deleted) await restoreRecord(db, def as never, id!, actor);
            await save(data, { id: id! }, { takeover: true });
            res.updated++;
          } else {
            await save(data, {}, { createId: id ?? undefined, createValues: await importedValues(def, rec), takeover: true });
            res.created++;
          }
        } catch (e) {
          const fe = e instanceof ApiError && e.fieldErrors.length ? ` (${e.fieldErrors.map((f) => `${f.field}: ${f.message}`).join('; ')})` : '';
          failed.push({ rec, msg: `${String(rec.id ?? '?')}: ${e instanceof Error ? e.message : String(e)}${fe}` });
        }
      }
      if (failed.length === pending.length) {
        res.errors.push(...failed.map((f) => f.msg));
        break;
      }
      pending = failed.map((f) => f.rec);
    }
    if (res.created) await advanceSequences(db, [def.table]);
    await audit(db, actor, def.entity, 'import', 'import', `Datensicherung importiert: ${res.created} neu, ${res.updated} überschrieben, ${res.skipped} übersprungen, ${res.errors.length} Fehler`);
    return res;
  });

  r.post('/api/v1/import/:file', async (req) => {
    const actor = actorOf(req);
    if (req.params.file !== 'contacts.csv') throw new ApiError('validation', 'CSV-Import ist derzeit nur für Kontakte umgesetzt.');
    requirePerm(actor, 'contacts.import');
    requirePerm(actor, 'contacts.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.content !== 'string') throw new ApiError('validation', 'CSV-Inhalt fehlt.');
    const lines = b.content.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) throw new ApiError('validation', 'Datei ist leer.');
    if (lines.length > 10_001) throw new ApiError('validation', 'Höchstens 10 000 Zeilen je Import.');
    const sep = lines[0]!.includes(';') ? ';' : ',';
    const head = lines[0]!.split(sep).map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
    const idx = (n: string[]) => head.findIndex((h) => n.includes(h));
    const iFirst = idx(['firstname', 'vorname']);
    const iLast = idx(['lastname', 'nachname']);
    const iCompany = idx(['companyname', 'firma', 'organisation']);
    const iEmail = idx(['email', 'e-mail']);
    const iPhone = idx(['phone', 'telefon']);
    if (iFirst < 0 && iLast < 0 && iCompany < 0) throw new ApiError('validation', 'Spalten „Vorname“, „Nachname“ oder „Firma“ fehlen.');
    return withTx(db, async (tx) => {
      let created = 0;
      let skipped = 0;
      const errors: string[] = [];
      for (const [n, line] of lines.slice(1).entries()) {
        const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
        const cell = (i: number) => (i >= 0 ? (cols[i] ?? '').slice(0, 500) : '');
        const first = cell(iFirst);
        const last = cell(iLast);
        const company = cell(iCompany);
        const email = cell(iEmail);
        const phone = cell(iPhone);
        if (!first && !last && !company) {
          skipped++;
          continue;
        }
        if (email && !emailRe.test(email)) {
          errors.push(`Zeile ${n + 2}: ungültige E-Mail „${email}“`);
          continue;
        }
        const isPerson = !!(first || last);
        const chans = () => [...(email ? [{ id: randomUUID(), type: 'email' as const, value: email, isDefault: true }] : []), ...(phone ? [{ id: randomUUID(), type: 'phone' as const, value: phone, isDefault: true }] : [])];
        const data: ContactInput = {
          kind: isPerson ? 'person' : 'organization',
          displayName: isPerson ? `${first} ${last}`.trim() : company,
          firstName: first,
          lastName: last,
          companyName: isPerson ? '' : company,
          legalFormId: null,
          website: '',
          foundedOn: null,
          customerSince: null,
          customerNumber: '',
          hrId: '',
          status: 'active',
          isMe: false,
          isOwnCompany: false,
          vatNumber: '',
          logoFileId: null,
          photoFileId: null,
          organizationId: null,
          // G11: bei Organisationen allgemeine Kontaktdaten, bei Personen Kanäle des Ansprechpartners
          channels: isPerson ? [] : chans(),
          persons: isPerson ? [{ id: randomUUID(), isDefault: true, salutationId: null, firstName: first, lastName: last, jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: chans() }] : [],
          addresses: [],
          relations: [],
          categoryIds: [],
          levelId: null,
          projectIds: [],
          activities: [],
          notes: [],
          fileIds: [],
          customFields: [],
          responsibleUserId: actor.user.id,
          addressBookId: DEFAULT_ADDRESS_BOOK_ID,
        };
        await saveRecordTx(tx, contacts, { data }, actor);
        created++;
      }
      await audit(tx, actor, 'contact', 'import', 'import', `${created} Kontakte importiert`);
      return { created, skipped, errors };
    });
  });

  /* ------------------------------------------------------------ Footer: eingerichtete Dienste mit Adresse und Erreichbarkeit */
  r.get('/api/v1/integrations/status', async (req): Promise<ExternalServiceStatus[]> => {
    const { user } = actorOf(req);
    const items = await footerServiceList(config);
    if (user.role === 'admin') return items;
    const groups = ((await db.query('SELECT oidc_groups FROM app_user WHERE id = $1', [user.id])).rows[0]?.oidc_groups ?? []) as string[];
    return visibleFor(items, user.role, groups);
  });

}
