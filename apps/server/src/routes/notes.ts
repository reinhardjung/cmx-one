/**
 * Interne Notizen mit der Freigabe „Kommentieren“ (Regel 106): Wer eine Aufgabe, ein Ticket oder ein Projekt nur
 * kommentieren darf, schreibt hier eigene Notizen, ohne den übrigen Datensatz ändern zu können.
 */
import { ApiError } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { withTx } from '../db/pool';
import { saveOwnNotes } from '../engine/repo';
import { isRecord } from '../engine/values';
import { projects, tasks, tickets } from '../entities';
import type { Router } from '../http/http';

const DEFS = { task: tasks, ticket: tickets, project: projects } as const;

export function registerNoteRoutes(r: Router, { db }: AppDeps): void {
  r.put('/api/v1/notes/:entity/:id', async (req) => {
    const actor = actorOf(req);
    const def = Object.hasOwn(DEFS, req.params.entity ?? '') ? DEFS[req.params.entity as keyof typeof DEFS] : null;
    if (!def) throw new ApiError('validation', 'Unbekannter Datensatztyp.');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Notizen erwartet.');
    const ifMatch = req.raw.headers['if-match'];
    const expected = ifMatch ? Number(String(ifMatch).replace(/"/g, '')) : undefined;
    return withTx(db, (tx) => saveOwnNotes(tx, def as never, String(req.params.id).toLowerCase(), { notes: b.notes, pendingLookups: b.pendingLookups }, actor, expected));
  });
}
