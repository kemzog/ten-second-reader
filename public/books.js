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

// The book's description as shown on the page: the publisher's blurb without its sales lines
// (prizes, sales figures, endorsements, banner lines), a few sentences long, cut at a sentence end.
const PROMO = /(絶賛|推薦|受賞|万部|\d刷|大賞|ベスト\d|第\d位|復刊|最新刊|新装版|待望|ロングセラー|ベストセラー|必読|必携|話題|引用：|全米|全世界)/;
const salesLine = (l) => /^[＜<【■★◆●※［\[]/.test(l)
  || (PROMO.test(l) && l.length < 100)
  || /^「[^」]*」[!！]*$/.test(l) // an endorsement quote on its own line
  || /^[―—─-]/.test(l)
  || (/（[^）]*）$/.test(l) && l.length < 50); // the endorser's name and title
export function blurb(text, max = 240) {
  const lines = String(text ?? '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const keep = lines.filter((l) => !salesLine(l));
  let out = '';
  for (const l of keep.length ? keep : lines) {
    out += l;
    if (out.length >= 140) break;
  }
  if (out.length <= max) return out;
  const cut = out.slice(0, max);
  const end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('!'));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1)}…`;
}

// The reader's pages are article-shaped; map a book onto that shape.
export function asItem(b) {
  return {
    id: b.id,
    kind: b.kind,
    source: b.author,
    title: b.title,
    summary: b.description ? blurb(b.description) : b.gist,
    why: b.why,
    link: b.link,
    year: b.year,
    image: b.image ?? '',
    label: `${KIND[b.kind] ?? 'BOOK'} · ${THEME[b.theme] ?? ''}`.replace(/ · $/, ''),
  };
}
