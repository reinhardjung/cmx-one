import { contactListName, type DisplayTemplate, type DisplayTemplateInput, type TemplateDesign, type TileView } from '@cmx/contracts';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { useContactOptions } from '../shared/fields';
import { TemplateScreen } from './TemplateScreen';

/** Firma im Kopf des Bildschirms (Kontakt „Unsere Firma / Belegaussteller“), wie auf dem Display */
export function useCompany(): string {
  const own = useContactOptions((c) => c.isOwnCompany)[0]?.contact;
  return own ? contactListName(own) : '';
}
/** Echte Werte der Kacheln einer Vorlage; bei „Öffentlich“ wie auf einem öffentlichen Bildschirm */
export function useTileViews(ids: string[], usage: DisplayTemplateInput['usage'], deps: unknown[] = []) {
  const { api } = useApp();
  const key = [...ids].sort().join();
  return useLoad(async () => {
    const out = new Map<string, TileView>();
    // der Server rechnet höchstens 100 Kacheln je Abfrage
    for (let i = 0; i < ids.length; i += 100) for (const v of await api.displayTiles.views(ids.slice(i, i + 100), usage)) out.set(v.id, v.view);
    return out;
  }, [api, key, usage, ...deps]).value;
}
/** Vorlage verkleinert, genau wie sie der Bildschirm zeigt */
export function TemplatePreview({ template: t, design = 'dark' }: { template: DisplayTemplate; design?: TemplateDesign }) {
  const views = useTileViews(t.tiles.map((p) => p.tileId), t.usage, [t.version]);
  return <TemplateScreen design={design} format={t.format} company={useCompany()} tiles={t.tiles.map((p) => ({ key: p.tileId, x: p.x, y: p.y, w: p.w, h: p.h, view: views?.get(p.tileId) ?? null }))} className="rounded-xl" />;
}
