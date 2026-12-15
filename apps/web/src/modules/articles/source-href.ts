/** gespeicherte Bezugsquelle als aufrufbare Adresse (ohne Schema → https://), sonst null */
export function sourceHref(v: string | undefined | null): string | null {
  const t = (v ?? '').trim();
  if (!t || /\s/.test(t)) return null;
  const url = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t) ? `https://${t}` : null;
  try {
    return url ? new URL(url).href : null;
  } catch {
    return null;
  }
}
