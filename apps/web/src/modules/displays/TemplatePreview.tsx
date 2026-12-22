import { contactListName, type DisplayTemplate, type DisplayTemplateInput, type TileView } from '@cmx/contracts';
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
  return useLoad(async () => new Map<string, TileView>((ids.length ? await api.displayTiles.views(ids, usage) : []).map((v) => [v.id, v.view])), [api, key, usage, ...deps]).value;
}
/** Vorlage verkleinert, genau wie sie der Bildschirm zeigt */
export function TemplatePreview({ template: t }: { template: DisplayTemplate }) {
  const views = useTileViews(t.tiles.map((p) => p.tileId), t.usage, [t.version]);
  return <TemplateScreen design={t.design} format={t.format} company={useCompany()} tiles={t.tiles.map((p) => ({ key: p.tileId, x: p.x, y: p.y, w: p.w, h: p.h, view: views?.get(p.tileId) ?? null }))} className="rounded-xl" />;
}
