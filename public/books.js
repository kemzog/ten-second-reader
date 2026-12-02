// Books & papers from the curated list in the data repo (books.json): every recommended book
// (about 30) each visit with a few papers a day, in an order that changes daily,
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
    // lines that end mid-thought (a heading, a list item) get a space before the next one
    out += out && !/[。！？!?」』）)]$/.test(out) ? ` ${l}` : l;
    if (out.length >= 140) break;
  }
  if (out.length <= max) return out;
  const cut = out.slice(0, max);
  const end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('!'));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1)}…`;
}

// Every book, newest additions first, then the themes taken in turn so neighbouring pages differ.
export function allBooks(items) {
  const books = items.filter((i) => i.kind !== 'paper');
  const byTheme = new Map();
  for (const b of books) (byTheme.get(b.theme) ?? byTheme.set(b.theme, []).get(b.theme)).push(b);
  const queues = [...byTheme.values()].map((q) => q.slice().sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? '')));
  const out = [];
  while (queues.some((q) => q.length)) for (const q of queues) if (q.length) out.push(q.shift());
  const newest = out.reduce((m, b) => (b.addedAt ?? '') > m ? b.addedAt : m, '');
  // books added after the first batch go to the front
  const first = books.reduce((m, b) => (!m || (b.addedAt ?? '') < m ? b.addedAt ?? '' : m), '');
  return newest > first ? [...out.filter((b) => b.addedAt === newest), ...out.filter((b) => b.addedAt !== newest)] : out;
}

// What the page shows, changing every day so the first pages are new:
// books added in the last week, today's papers, then every other book starting at a different
// place each day (three further on), and the books already read last. Returns [items, nextState].
export const FRESH_DAYS = 7;
export function arrange(all, state = {}, day = localDay(), readIds = {}) {
  // retired: already seen and swapped out for new picks, kept in the file only so curate won't re-add them
  const items = all.filter((i) => !i.retired);
  const [papers, next] = pick(items.filter((i) => i.kind === 'paper'), state, day);
  const today = Date.parse(`${day}T00:00:00Z`);
  // the first batch of the list is never "new"
  const first = items.reduce((m, b) => (b.addedAt && (!m || b.addedAt.slice(0, 10) < m) ? b.addedAt.slice(0, 10) : m), '');
  const fresh = (b) => b.addedAt && b.addedAt.slice(0, 10) > first
    && today - Date.parse(b.addedAt.slice(0, 10)) < FRESH_DAYS * 86400_000;
  const books = allBooks(items);
  const unread = books.filter((b) => !readIds[b.id]);
  const newer = unread.filter(fresh);
  const rest = unread.filter((b) => !fresh(b));
  const shift = rest.length ? ((Math.floor(today / 86400_000) * PER_DAY) % rest.length) : 0;
  const rotated = [...rest.slice(shift), ...rest.slice(0, shift)];
  return [[...newer, ...papers, ...rotated, ...books.filter((b) => readIds[b.id])], next];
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
