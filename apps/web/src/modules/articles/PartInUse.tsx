import { partInUse, type PartInUse } from '@cmx/contracts';
import { Dialog } from '@cmx/core';
import { useState } from 'react';
import { href, navigate } from '../../app/router';

/** Zum Artikel mit der Stückliste; `part` hebt dort die Zeile hervor und führt danach zurück */
const ownerHref = (ownerId: string, partId: string, mod: string) => href(`articles/${ownerId}`, mod, { part: partId });

/**
 * Löschen abgelehnt, weil der Artikel in Stücklisten steckt (Regel 147): bei genau einer Fundstelle direkt dorthin,
 * sonst eine Liste zum Anklicken. `onRemoveFailed` passt auf EditorActions und ResourceListPage.
 */
export function usePartInUse(mod: string) {
  const [blocked, setBlocked] = useState<PartInUse[]>([]);
  const onRemoveFailed = (errors: unknown[]) => {
    const hits = errors.map(partInUse).filter((x) => x !== null);
    const only = errors.length === 1 && hits[0]?.owners.length === 1 ? hits[0] : null;
    if (only) navigate(ownerHref(only.owners[0]!.id, only.part.id, mod));
    else if (hits.length) setBlocked(hits);
    return errors.filter((e) => !partInUse(e));
  };
  const dialog = (
    <Dialog open={blocked.length > 0} onClose={() => setBlocked([])} title="Noch in Stücklisten" description="Zuerst dort entfernen und speichern, danach lässt sich der Artikel löschen." size="sm" testId="part-in-use">
      <div className="space-y-4">
        {blocked.map(({ part, owners }) => (
          <div key={part.id}>
            <p className="text-sm font-semibold">«{part.title}» steckt in</p>
            <ul className="mt-1 space-y-1">
              {owners.map((o) => (
                <li key={o.id}>
                  <a href={ownerHref(o.id, part.id, mod)} className="text-sm text-[var(--accent)] hover:underline" data-testid="part-in-use-link">
                    {o.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Dialog>
  );
  return { onRemoveFailed, dialog };
}
