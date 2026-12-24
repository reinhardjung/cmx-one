/**
 * Eigene Kacheln und Vorlagen der Displays (Regel 113) in der Frontend Edition: gerechnet wird mit denselben Funktionen
 * wie im Server (`tileView`), nur die Datensätze kommen aus den Testdaten; Überwachung und Verlauf sind simuliert.
 */
import {
  agreementPeriodAmount,
  ApiError,
  canSeeTile,
  displayTemplateIssues,
  displayTileIssues,
  EMPTY_TEMPLATE,
  normalizeTile,
  OWN_TEMPLATES_SCREEN,
  PART_STATUS_TEXT,
  periodMonths,
  freeTemplateName,
  READY_TEMPLATES,
  readyTemplate,
  simulatedCameras,
  simulatedReachability,
  simulatedServerMonitoring,
  simulatedStill,
  TILE_FILE_AREAS,
  TILE_SOURCES,
  tilePreviews,
  tileView,
  type AuditEntry,
  type CmxApi,
  type DisplayDevice,
  type DisplayDeviceInput,
  type DisplayTemplate,
  type DisplayTemplateInput,
  type DisplayTile,
  type DisplayTileInput,
  type FieldError,
  type FleetHost,
  type ModuleKey,
  type Named,
  type Note,
  type SessionUser,
  type TileFacts,
} from '@cmx/contracts';
import { users } from '@cmx/fixtures';
import { MOCK_PLACES, simulatedForecast } from './dashboard-sim';
import type { DbState, MockDb } from './db';

interface Deps {
  db: MockDb;
  gate: (perm: `${ModuleKey}.${string}` | null, kind: 'read' | 'write') => Promise<void>;
  user: () => SessionUser;
  audit: (entity: string, entityId: string, action: AuditEntry['action'], summary: string) => void;
  stampNotes: (notes: Note[], before: Note[] | undefined) => Note[];
  displays: () => DisplayDevice[];
  fleetHosts: () => FleetHost[];
}
const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString();
/** gleichmässig wirkende, aber feste Zufallszahl 0 bis 1 */
const wave = (key: string, i: number) => {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return (Math.sin(h + i * 0.7) + Math.sin(h * 1.7 + i * 0.23) + 2) / 4;
};
const MONITORS: { name: string; up: boolean; response: number | null }[] = [
  { name: 'Webseite', up: true, response: 142 },
  { name: 'Shop', up: true, response: 412 },
  { name: 'Mail', up: true, response: 61 },
  { name: 'Anmeldung', up: true, response: 71 },
  { name: 'Telefonie', up: true, response: 34 },
  { name: 'VPN Filiale', up: false, response: null },
];

function facts(st: DbState, source: string, d: Deps, cameras: string[]): TileFacts {
  const c = st.collections;
  const live = <T extends { deletedAt: string | null; archived: boolean }>(xs: T[]) => xs.filter((x) => !x.deletedAt && !x.archived);
  const lookup = (type: string): Named[] => st.lookups.filter((l) => l.type === type).map((l) => ({ id: l.id, name: l.label }));
  const contacts = c.contacts.filter((x) => !x.deletedAt).map((x) => ({ id: x.id, name: x.displayName })).sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
  const contactNames = new Map(contacts.map((x) => [x.id, x.name]));
  const people: Named[] = users.map((u) => ({ id: u.id, name: u.displayName }));
  const history = (metric: string, rows: { id: string; v: number | null }[], steps = 30 * 24) =>
    rows.flatMap((r) => (r.v == null ? [] : Array.from({ length: steps }, (_, i) => ({ subject: r.id, metric, at: new Date(Date.now() - (steps - i) * 3600_000).toISOString(), value: Math.round(r.v! * (0.75 + 0.5 * wave(r.id + metric, i))) }))));
  switch (source) {
    case 'receipts':
      return { subjects: contacts, receipts: c.receipts, contactNames };
    case 'payments':
      return {
        subjects: live(c.bankAccounts).map((x) => ({ id: x.id, name: x.label })),
        payments: live(c.transactions).map((x) => ({ bankAccountId: x.bankAccountId, date: x.bookingDate, amount: x.amount, currency: x.currency, counterparty: x.counterparty, unassigned: x.amount > 0 && !x.reversalOfId && !(x.allocations ?? []).length, reversal: !!x.reversalOfId })),
      };
    case 'articles':
      return { subjects: live(c.articles).map((x) => ({ id: x.id, name: x.title })), articles: live(c.articles).map((x) => ({ id: x.id, name: x.title, kind: x.kind, createdAt: x.createdAt })), receipts: c.receipts };
    case 'contacts':
      return {
        subjects: (st.addressBooks ?? []).filter((b) => b.kind !== 'private').map((b) => ({ id: b.id, name: b.name })),
        contacts: c.contacts.filter((x) => !x.archived).map((x) => ({ id: x.id, name: x.displayName, kind: x.kind, bookId: x.addressBookId ?? null, createdAt: x.createdAt, deletedAt: x.deletedAt })),
        contactNames,
        contactBooks: new Map(c.contacts.map((x) => [x.id, x.addressBookId ?? ''])),
        receipts: c.receipts,
      };
    case 'agreements':
      return { subjects: contacts, contactNames, agreements: live(c.agreements).map((x) => ({ number: x.number, title: x.title, contactId: x.contactId, startDate: x.startDate, endDate: x.endDate, interval: x.interval, monthly: agreementPeriodAmount(x) / periodMonths(x.interval), currency: 'CHF' })) };
    case 'servers': {
      const rows = live(c.servers).map((x) => {
        const m = simulatedServerMonitoring(x);
        return { id: x.id, name: x.name, up: x.status === 'unknown' ? null : m.uptimeSeconds != null, cpu: m.cpuPercent, ram: m.ramPercent, disk: m.diskPercent, updates: Math.round(wave(x.id, 1) * 14), security: Math.round(wave(x.id, 2) * 3) };
      });
      return { subjects: rows, servers: rows, history: (['cpu', 'ram', 'disk', 'updates', 'security'] as const).flatMap((k) => history(k, rows.map((r) => ({ id: r.id, v: r[k] })))) };
    }
    case 'instances': {
      const rows = live(c.instances).map((x) => {
        const m = simulatedReachability(x);
        return { id: x.id, name: x.name, up: m.state === 'unknown' ? null : m.state === 'up', response: m.responseMs, wpUpdates: /wordpress/i.test(x.application) ? Math.round(wave(x.id, 3) * 6) : null, uptime: Array.from({ length: 60 }, (_, i) => ({ day: daysAgo(i).slice(0, 10), up: 1440 - Math.round(wave(x.id, i) * 20), total: 1440 })) };
      });
      return { subjects: rows.map(({ id, name }) => ({ id, name })), instances: rows, history: history('response', rows.map((r) => ({ id: r.id, v: r.response }))) };
    }
    case 'files':
      return { subjects: TILE_FILE_AREAS, files: c.files.filter((x) => !x.archived).map((x) => ({ name: x.name, mime: x.mimeType, area: x.area, size: x.sizeBytes, createdAt: x.createdAt, modifiedAt: x.modifiedAt, deletedAt: x.deletedAt })) };
    case 'tickets':
      return { subjects: lookup('ticket.group'), tickets: live(c.tickets).map((x) => ({ number: x.number ?? '', subject: x.subject, status: x.status, priority: x.priority, groupId: x.groupId ?? null, createdAt: x.createdAt, closedAt: x.status === 'closed' ? x.updatedAt : null, dueDate: x.dueDate ?? null })) };
    case 'projects':
      return { subjects: live(c.projects), projects: live(c.projects).map((x) => ({ id: x.id, name: x.name, status: x.status, progress: x.progress, dueDate: x.dueDate })) };
    case 'tasks':
      return { subjects: live(c.projects), tasks: live(c.tasks).map((x) => ({ title: x.title, status: x.status, projectId: x.projectId, dueDate: x.dueDate })) };
    case 'time': {
      const project = new Map(c.projects.map((x) => [x.id, x.name]));
      return { subjects: people, time: live(c.timeEntries).map((x) => ({ date: x.date, minutes: x.minutes, billable: x.billable, userId: x.userId, project: project.get(x.projectId ?? x.effectiveProjectId ?? '') ?? '' })) };
    }
    case 'calendar':
      return { subjects: people, appointments: live(c.appointments).map((x) => ({ title: x.title, location: x.location, startDate: x.startDate, startTime: x.allDay ? null : x.startTime, endDate: x.endDate, userIds: x.userIds })) };
    case 'inventory':
      return { subjects: lookup('inventory.category'), inventory: live(c.inventory).map((x) => ({ status: PART_STATUS_TEXT[x.partStatus], categoryId: x.categoryId, createdAt: x.createdAt })) };
    case 'reachability': {
      const rows = MONITORS.map((x, i) => ({ id: String(i + 1), ...x }));
      return { subjects: rows, monitors: rows, history: history('response', rows.map((r) => ({ id: r.id, v: r.response ?? 300 }))) };
    }
    case 'updates': {
      const hosts = live(c.servers).map((x) => ({ id: x.id, name: x.name, updates: Math.round(wave(x.id, 1) * 14), security: Math.round(wave(x.id, 2) * 3), reboot: wave(x.id, 5) > 0.6 }));
      return { subjects: hosts, hosts, history: (['updates', 'security'] as const).flatMap((k) => history(k, hosts.map((h) => ({ id: h.id, v: h[k] })))) };
    }
    case 'security':
      return {
        subjects: [],
        security: { critical: 0, high: 2, levels: [{ label: 'Kritisch', value: 0 }, { label: 'Hoch', value: 2 }, { label: 'Mittel', value: 31 }, { label: 'Niedrig und Info', value: 212 }], rules: [{ label: 'Falsches Passwort', value: 118 }, { label: 'Neue Software installiert', value: 48 }, { label: 'Datei geändert', value: 31 }], agents: [6, 6] },
        history: [...history('critical', [{ id: '', v: 1 }]), ...history('high', [{ id: '', v: 3 }])],
      };
    case 'incidents':
      return {
        subjects: [],
        incidents: [
          { summary: 'VPN Filiale nicht erreichbar', source: 'Uptime Kuma', severity: 'critical', open: true, createdAt: daysAgo(0.02) },
          { summary: 'Platte über 80 %', source: 'Beszel', severity: 'warning', open: true, createdAt: daysAgo(1.2) },
          ...Array.from({ length: 16 }, (_, i) => ({ summary: `Kurzer Ausfall ${i + 1}`, source: i % 3 ? 'Uptime Kuma' : 'Beszel', severity: 'warning', open: false, createdAt: daysAgo(i * 1.4 + 0.5) })),
        ],
      };
    case 'backups':
      return { subjects: [], backups: { lastAt: daysAgo(0.17), snapshots: ['database', 'database', 'files', 'files', 'files', 'config'].map((s) => ({ source: s })), websites: [{ name: 'muster.example', health: 'ok', text: 'heute 02:10' }, { name: 'shop.example', health: 'warning', text: 'vor 2 Tagen' }] } };
    case 'devices':
      return { subjects: contacts, devices: d.fleetHosts().map((h) => ({ name: h.name, online: h.status === 'online', platform: h.platform, vulnerabilities: h.vulnerabilities, contactId: h.contactId })) };
    case 'cameras': {
      const at = new Date();
      const list = simulatedCameras(at);
      return { subjects: list.map((x) => ({ id: x.id, name: x.label })), publicCameras: new Set(st.publicCameras ?? []), cameras: list.filter((x) => cameras.includes(x.id)).map((x) => ({ id: x.id, at: at.toISOString(), image: simulatedStill(x.label, at, x.state === 'offline', x.id) })) };
    }
    default: {
      const place = st.weather?.place ?? MOCK_PLACES[0]!;
      return { subjects: [], weather: { enabled: st.weather?.enabled !== false, place, ...simulatedForecast(new Date()), fetchedAt: now(), stale: false, error: null } };
    }
  }
}

export function mockDisplayTiles(d: Deps): Pick<CmxApi, 'displayTiles' | 'displayTemplates' | 'dashboardTiles'> & { deviceTemplates: (i: DisplayDeviceInput) => DisplayDevice['templates'] } {
  const { db, gate, user, audit, stampNotes } = d;
  // wie im Server beim ersten Start: mitgelieferte Vorlagen einmal anlegen (Regel 130)
  const seeded = () => {
    if (db.state.displayTemplates) return;
    db.state.displayTiles ??= [];
    db.state.displayTemplates = [];
    for (const r of READY_TEMPLATES) addReady(r.key, false);
    db.persist();
  };
  const tiles = () => (seeded(), (db.state.displayTiles ??= []));
  const templates = () => (seeded(), (db.state.displayTemplates ??= []));
  const publicCameras = () => new Set(db.state.publicCameras ?? []);
  const fail = (issues: FieldError[]) => {
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  };
  const tileOut = (t: ReturnType<typeof tiles>[number]): DisplayTile => structuredClone({ ...t, usedIn: templates().filter((x) => x.tiles.some((p) => p.tileId === t.id)).map((x) => ({ id: x.id, name: x.name })) });
  const templateOut = (t: ReturnType<typeof templates>[number]): DisplayTemplate => structuredClone({ ...t, usedOn: d.displays().filter((x) => x.templates.some((p) => p.templateId === t.id)).map((x) => ({ id: x.id, name: x.name })) });
  const tile = (id: string) => {
    const t = tiles().find((x) => x.id === id);
    if (!t) throw new ApiError('not_found', 'Kachel nicht gefunden.');
    return t;
  };
  const template = (id: string) => {
    const t = templates().find((x) => x.id === id);
    if (!t) throw new ApiError('not_found', 'Vorlage nicht gefunden.');
    return t;
  };
  const byName = <T extends { name: string }>(xs: T[]) => [...xs].sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
  const factsOf = (t: DisplayTileInput) => facts(db.state, t.source, d, t.source === 'cameras' ? t.subjects.map((x) => x.id) : []);
  const view = (t: DisplayTileInput, isPublic: boolean) => tileView(t, factsOf(t), { now: now(), isPublic });
  const stamp = () => ({ id: uuid(), createdAt: now(), updatedAt: now(), version: 1 });
  const addTile = (input: DisplayTileInput, notes: Note[] = [], log = true) => {
    const t = { ...normalizeTile(input), notes: stampNotes(notes, []), ...stamp() };
    tiles().push(t);
    if (log) audit('display_tile', t.id, 'create', `Kachel angelegt: ${t.name}`);
    return t;
  };
  const checkTemplate = (i: DisplayTemplateInput) => fail(displayTemplateIssues(i, (id) => tiles().find((x) => x.id === id), publicCameras()));
  const addTemplate = (i: DisplayTemplateInput, log = true) => {
    checkTemplate(i);
    const t = { ...EMPTY_TEMPLATE, name: i.name.trim(), usage: i.usage, design: i.design, format: i.format, tiles: structuredClone(i.tiles), notes: stampNotes(i.notes ?? [], []), ...stamp() };
    templates().push(t);
    if (log) audit('display_template', t.id, 'create', `Vorlage angelegt: ${t.name}`);
    return t;
  };
  function addReady(key: string, log = true) {
    const ready = readyTemplate(key);
    if (!ready) throw new ApiError('not_found', 'Diese fertige Vorlage gibt es nicht.');
    const same = (t: DisplayTileInput) => JSON.stringify(normalizeTile(t));
    const places = ready.tiles.map((p) => ({ tileId: (tiles().find((t) => same(t) === same(p.tile)) ?? addTile(p.tile, [], log)).id, x: p.x, y: p.y, w: p.w, h: p.h }));
    return addTemplate({ name: freeTemplateName(ready.name, templates().map((t) => t.name)), usage: ready.usage, design: ready.design, format: ready.format, tiles: places }, log);
  }
  const copyName = (name: string) => `${name.slice(0, 72)} (Kopie)`;
  const conflict = (what: string) => new ApiError('conflict', `${what} wurde inzwischen geändert. Bitte neu laden.`);

  return {
    deviceTemplates: (i) =>
      i.screen !== OWN_TEMPLATES_SCREEN
        ? []
        : (i.templates ?? []).map((x) => {
            const t = templates().find((y) => y.id === x.templateId);
            if (!t) throw new ApiError('validation', 'Diese Vorlage gibt es nicht mehr.', [{ field: 'templates', message: 'Diese Vorlage gibt es nicht mehr.' }]);
            return { templateId: t.id, seconds: x.seconds, name: t.name };
          }),
    displayTiles: {
      async sources() {
        await gate('settings.manage', 'read');
        return TILE_SOURCES.map((s) => ({ key: s.key, metrics: s.metrics.map((m) => m.key), subjects: s.subject ? facts(db.state, s.key, d, []).subjects.map((x) => ({ id: x.id, label: x.name })) : [], ...(s.key === 'cameras' ? { publicSubjects: db.state.publicCameras ?? [] } : {}) }));
      },
      async list() {
        await gate('settings.manage', 'read');
        return byName(tiles()).map(tileOut);
      },
      async get(id) {
        await gate('settings.manage', 'read');
        return tileOut(tile(id));
      },
      async save(id, input, version) {
        await gate('settings.manage', 'write');
        fail(displayTileIssues(input));
        return db.transaction(() => {
          if (!id) return tileOut(addTile(input, input.notes));
          const t = tile(id);
          if (version !== undefined && version !== t.version) throw conflict('Die Kachel');
          const next = normalizeTile(input);
          for (const x of templates().filter((y) => y.usage === 'public' && y.tiles.some((p) => p.tileId === id))) {
            const why = displayTemplateIssues({ ...x, tiles: x.tiles.filter((p) => p.tileId === id) }, () => next, publicCameras()).find((i) => i.field === 'usage');
            if (why) throw new ApiError('validation', `Die öffentliche Vorlage „${x.name}“ zeigt diese Kachel. ${why.message}`, [{ field: 'metric', message: why.message }]);
          }
          Object.assign(t, next, { notes: input.notes ? stampNotes(input.notes, t.notes) : t.notes, updatedAt: now(), version: t.version + 1 });
          audit('display_tile', t.id, 'update', `Kachel geändert: ${t.name}`);
          return tileOut(t);
        });
      },
      async duplicate(id) {
        await gate('settings.manage', 'write');
        return db.transaction(() => tileOut(addTile({ ...tile(id), name: copyName(tile(id).name) })));
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        db.transaction(() => {
          const t = tileOut(tile(id));
          if (t.usedIn.length) throw new ApiError('conflict', `Die Kachel steht auf ${t.usedIn.length === 1 ? 'der Vorlage' : 'den Vorlagen'} ${t.usedIn.map((u) => `„${u.name}“`).join(', ')}. Bitte zuerst dort entfernen.`);
          db.state.displayTiles = tiles().filter((x) => x.id !== id);
          audit('display_tile', id, 'delete', `Kachel gelöscht: ${t.name}`);
        });
      },
      async preview(input) {
        await gate('settings.manage', 'read');
        fail(displayTileIssues({ ...input, name: 'Vorschau' }).filter((i) => !['target', 'text', 'crit', 'warn'].includes(i.field)));
        const t = normalizeTile({ ...input, name: 'Vorschau' });
        return tilePreviews(t, factsOf(t), { now: now() });
      },
      async views(ids, usage) {
        await gate('settings.manage', 'read');
        return tiles().filter((t) => ids.includes(t.id)).map((t) => ({ id: t.id, view: view(t, usage === 'public') }));
      },
    },
    dashboardTiles: {
      async list() {
        await gate(null, 'read');
        return byName(tiles()).filter((t) => t.dashboard && canSeeTile(user(), t)).map((t) => ({ id: t.id, name: t.name, source: t.source, type: t.type, metric: t.metric, period: t.period, subjects: t.subjects }));
      },
      async views(ids) {
        await gate(null, 'read');
        const list = tiles().filter((t) => t.dashboard && ids.includes(t.id));
        if (list.some((t) => !canSeeTile(user(), t))) throw new ApiError('forbidden', 'Für diese Kachel fehlt die Berechtigung.');
        return list.map((t) => ({ id: t.id, view: view(t, false) }));
      },
    },
    displayTemplates: {
      async list() {
        await gate('settings.manage', 'read');
        return byName(templates()).map(templateOut);
      },
      async get(id) {
        await gate('settings.manage', 'read');
        return templateOut(template(id));
      },
      async save(id, input, version) {
        await gate('settings.manage', 'write');
        return db.transaction(() => {
          if (!id) return templateOut(addTemplate(input));
          const t = template(id);
          if (version !== undefined && version !== t.version) throw conflict('Die Vorlage');
          checkTemplate(input);
          Object.assign(t, { name: input.name.trim(), usage: input.usage, design: input.design, format: input.format, tiles: structuredClone(input.tiles), notes: input.notes ? stampNotes(input.notes, t.notes) : t.notes, updatedAt: now(), version: t.version + 1 });
          audit('display_template', t.id, 'update', `Vorlage geändert: ${t.name}`);
          return templateOut(t);
        });
      },
      async duplicate(id) {
        await gate('settings.manage', 'write');
        return db.transaction(() => templateOut(addTemplate({ ...template(id), name: copyName(template(id).name), notes: [] })));
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        db.transaction(() => {
          const t = templateOut(template(id));
          if (t.usedOn.length) throw new ApiError('conflict', `Die Vorlage läuft auf ${t.usedOn.map((u) => `„${u.name}“`).join(', ')}. Bitte dort zuerst eine andere wählen.`);
          db.state.displayTemplates = templates().filter((x) => x.id !== id);
          audit('display_template', id, 'delete', `Vorlage gelöscht: ${t.name}`);
        });
      },
      async copyReady(key) {
        await gate('settings.manage', 'write');
        return db.transaction(() => templateOut(addReady(key)));
      },
    },
  };
}
