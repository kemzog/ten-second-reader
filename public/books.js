// Books & papers: a few picks a day from the curated list in the data repo (books.json),
// so the page stays a 10-second read. Pure functions here; flip.js renders them.
export const PER_DAY = 3;

export const KIND = { book: 'BOOK', paper: 'PAPER' };
export const THEME = { management: 'マネジメント', engineering: 'エンジニアリング', design: 'デザイン', life: '生き方' };

// Local date as YYYY-MM-DD, so the picks change at midnight where the reader is.
export function localDay(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Today's picks. `state` is { day, ids, shown: { [id]: day } } from the last visit.
// The same day keeps the same picks; a new day takes the ones never shown first
// (newest additions first), then the ones shown longest ago. Returns [picks, nextState].
export function pick(items, state = {}, day = localDay(), n = PER_DAY) {
  const shown = { ...(state.shown ?? {}) };
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const id of Object.keys(shown)) if (!byId.has(id)) delete shown[id];
  if (state.day === day && state.ids?.length) {
    const kept = state.ids.map((id) => byId.get(id)).filter(Boolean);
    if (kept.length) return [kept, { day, ids: kept.map((i) => i.id), shown }];
  }
  const order = items
    .map((item, i) => ({ item, i, last: shown[item.id] ?? '', added: item.addedAt ?? '' }))
    .sort((a, b) => (a.last < b.last ? -1 : a.last > b.last ? 1 : 0)
      || (a.last ? 0 : b.added.localeCompare(a.added))
      || a.i - b.i);
  const picks = order.slice(0, n).map((o) => o.item);
  for (const p of picks) shown[p.id] = day;
  return [picks, { day, ids: picks.map((p) => p.id), shown }];
}

// The reader's pages are article-shaped; map a book onto that shape.
export function asItem(b) {
  return {
    id: b.id,
    kind: b.kind,
    source: b.author,
    title: b.title,
    summary: b.gist,
    why: b.why,
    link: b.link,
    year: b.year,
    image: b.image ?? '',
    label: `${KIND[b.kind] ?? 'BOOK'} · ${THEME[b.theme] ?? ''}`.replace(/ · $/, ''),
  };
}
