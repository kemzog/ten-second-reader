// Stores reading history, read articles and excluded feeds in a private GitHub repo so they
// sync between devices and Claude can read them. Everything works offline:
// events wait in localStorage until a token is set and a push succeeds.
// Articles also live there (the `items` branch, written by its Actions), so
// nothing is readable without the token.
const DATA = { owner: 'kemzog', repo: 'ten-second-reader-data', branch: 'main', items: 'items' };
const API = `https://api.github.com/repos/${DATA.owner}/${DATA.repo}/contents/`;
const TOKEN_KEY = 'gh-token';
const OUTBOX_KEY = 'outbox';
const EXCLUDED_KEY = 'excluded';
const EXCLUDED_DIRTY_KEY = 'excluded-dirty';
const SEEN_KEY = 'seen';
const SEEN_DIRTY_KEY = 'seen-dirty';
const SEEN_TTL = 48 * 3600_000;
const OUTBOX_MAX = 2000;

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

export const getToken = () => read(TOKEN_KEY, '');
export const setToken = (t) => write(TOKEN_KEY, t.trim());
export const pendingCount = () => read(OUTBOX_KEY, []).length + Object.keys(read('books-read-pending', {})).length;

// --- excluded feeds: { [category]: [sourceName, ...] } ---

export const getExcluded = () => read(EXCLUDED_KEY, {});

export function setExcluded(category, source, excluded) {
  const all = getExcluded();
  const set = new Set(all[category] ?? []);
  if (excluded) set.add(source);
  else set.delete(source);
  all[category] = [...set].sort();
  write(EXCLUDED_KEY, all);
  write(EXCLUDED_DIRTY_KEY, true);
  logEvent({ type: excluded ? 'exclude' : 'include', category, source });
}

// --- books already read on /books/: { [bookId]: 'YYYY-MM-DD' } (books-read.json) ---
// Each device keeps its own unsent marks ({ [bookId]: date | null }, null = unmarked) and merges
// them into the shared file, so a mark made on one device is never overwritten by another, and
// a device with unsent marks still sees the others' marks.

const BOOKS_READ_KEY = 'books-read';
const BOOKS_READ_PENDING_KEY = 'books-read-pending';
export const getBooksRead = () => read(BOOKS_READ_KEY, {});

// Before marks were kept per device, a device with unsent marks only had a "dirty" flag:
// send all its marks once.
if (read('books-read-dirty', false)) {
  const marks = { ...read(BOOKS_READ_KEY, {}), ...read(BOOKS_READ_PENDING_KEY, {}) };
  write(BOOKS_READ_PENDING_KEY, marks);
  try {
    localStorage.removeItem('books-read-dirty');
  } catch {}
}

export function applyMarks(base, marks) {
  const out = { ...base };
  for (const [id, day] of Object.entries(marks)) {
    if (day) out[id] = day;
    else delete out[id];
  }
  return out;
}

export function setBookRead(id, on, day = new Date().toISOString().slice(0, 10)) {
  const pending = { ...read(BOOKS_READ_PENDING_KEY, {}), [id]: on ? day : null };
  write(BOOKS_READ_PENDING_KEY, pending);
  write(BOOKS_READ_KEY, applyMarks(getBooksRead(), { [id]: on ? day : null }));
  flush().catch(() => {});
}

// Pull marks made on other devices. Returns true when what this device shows changed.
export async function pullBooksRead() {
  if (!getToken()) return false;
  const { text } = await getFile('books-read.json');
  const merged = applyMarks(text == null ? {} : JSON.parse(text), read(BOOKS_READ_PENDING_KEY, {}));
  const changed = JSON.stringify(merged) !== JSON.stringify(getBooksRead());
  write(BOOKS_READ_KEY, merged);
  return changed;
}

async function pushBooksRead() {
  const pending = read(BOOKS_READ_PENDING_KEY, {});
  if (!Object.keys(pending).length) return;
  let merged;
  await update('books-read.json', (text) => {
    merged = applyMarks(text == null ? {} : JSON.parse(text), pending);
    return JSON.stringify(merged, null, 2) + '\n';
  }, 'update read books');
  // keep marks made while pushing
  const now = read(BOOKS_READ_PENDING_KEY, {});
  for (const [id, day] of Object.entries(pending)) if (now[id] === day) delete now[id];
  write(BOOKS_READ_PENDING_KEY, now);
  write(BOOKS_READ_KEY, applyMarks(merged, now));
}

// --- read articles: { [itemId]: epochMs } ---
// Kept for 48h, longer than items live (24h). Devices merge by union, so a read never comes back.

function prune(seen, now = Date.now()) {
  const cutoff = now - SEEN_TTL;
  for (const [id, t] of Object.entries(seen)) if (!(t >= cutoff)) delete seen[id];
  return seen;
}
export function mergeSeen(a, b) {
  const out = { ...a };
  for (const [id, t] of Object.entries(b)) if (!(out[id] >= t)) out[id] = t;
  return prune(out);
}

const seen = prune(read(SEEN_KEY, {}));
export const getSeen = () => seen;

export function markSeen(ids) {
  const now = Date.now();
  for (const id of ids) seen[id] = now;
  write(SEEN_KEY, seen);
  write(SEEN_DIRTY_KEY, true);
  flush();
}

// Pull reads made on other devices. Returns true when something new was marked read.
export async function pullSeen() {
  if (!getToken()) return false;
  const { text } = await getFile('seen.json');
  if (text == null) return false;
  let added = false;
  for (const [id, t] of Object.entries(mergeSeen(seen, JSON.parse(text)))) {
    if (!(id in seen)) added = true;
    seen[id] = t;
  }
  write(SEEN_KEY, seen);
  return added;
}

// --- history events ---

export function logEvent(event) {
  const outbox = read(OUTBOX_KEY, []);
  outbox.push({ t: new Date().toISOString(), ...event });
  write(OUTBOX_KEY, outbox.slice(-OUTBOX_MAX));
  flush();
}

// --- GitHub contents API ---

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
export function fromBase64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function gh(path, init = {}, ref = DATA.branch) {
  return fetch(API + path + (init.method ? '' : `?ref=${ref}`), {
    cache: 'no-store',
    ...init,
    headers: {
      authorization: `Bearer ${getToken()}`,
      accept: 'application/vnd.github+json',
      ...init.headers,
    },
  });
}

async function getFile(path) {
  const res = await gh(path);
  if (res.status === 404) return { text: null, sha: undefined };
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  const json = await res.json();
  return { text: fromBase64(json.content), sha: json.sha };
}

async function putFile(path, text, sha, message) {
  const res = await gh(path, {
    method: 'PUT',
    body: JSON.stringify({ message, content: toBase64(text), sha, branch: DATA.branch }),
  });
  if (!res.ok) throw new Error(`PUT ${path}: ${res.status}`);
}

// Read-modify-write with one retry when another device wrote in between.
async function update(path, change, message) {
  for (let attempt = 0; ; attempt++) {
    const { text, sha } = await getFile(path);
    try {
      await putFile(path, change(text), sha, message);
      return;
    } catch (e) {
      if (attempt > 0 || !/: (409|422)$/.test(e.message)) throw e;
    }
  }
}

let flushing = null;

export function flush() {
  if (!getToken()) return Promise.resolve();
  flushing ??= doFlush().finally(() => (flushing = null));
  return flushing;
}

async function doFlush() {
  // read books first and on their own, so a failure elsewhere never holds them back
  let booksError = null;
  try {
    await pushBooksRead();
  } catch (e) {
    booksError = e;
  }
  // One file per month keeps each file small enough for the contents API.
  // The outbox is in time order, so each month is a prefix once earlier ones are sent.
  let outbox;
  while ((outbox = read(OUTBOX_KEY, [])).length) {
    const month = outbox[0].t.slice(0, 7);
    const end = outbox.findIndex((e) => e.t.slice(0, 7) !== month);
    const events = end === -1 ? outbox : outbox.slice(0, end);
    const lines = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
    await update(`history/${month}.jsonl`, (text) => (text ?? '') + lines, `history: ${events.length} events`);
    // Re-read so anything logged while we were pushing is kept.
    write(OUTBOX_KEY, read(OUTBOX_KEY, []).slice(events.length));
  }
  // Clear the flag before pushing, so reads marked during the push send again.
  while (read(SEEN_DIRTY_KEY, false)) {
    write(SEEN_DIRTY_KEY, false);
    try {
      await update('seen.json', (text) => JSON.stringify(mergeSeen(JSON.parse(text ?? '{}'), seen)) + '\n', 'update read articles');
    } catch (e) {
      write(SEEN_DIRTY_KEY, true);
      throw e;
    }
  }
  if (read(EXCLUDED_DIRTY_KEY, false)) {
    const json = JSON.stringify(getExcluded(), null, 2) + '\n';
    await update('excluded.json', () => json, 'update excluded feeds');
    write(EXCLUDED_DIRTY_KEY, false);
  }
  if (booksError) throw booksError;
}

// Read a file the data repo's Actions published, e.g. "management/items.json".
export async function readItems(path) {
  const res = await gh(path, { headers: { accept: 'application/vnd.github.raw' } }, DATA.items);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

// Read a JSON file kept on the data repo's main branch, e.g. "books.json".
export async function readData(path) {
  const res = await gh(path, { headers: { accept: 'application/vnd.github.raw' } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

// Pull excluded feeds set from another device. Local unsent changes win.
export async function pullExcluded() {
  if (!getToken() || read(EXCLUDED_DIRTY_KEY, false)) return false;
  const { text } = await getFile('excluded.json');
  if (text == null) return false;
  const remote = JSON.parse(text);
  const changed = JSON.stringify(remote) !== JSON.stringify(getExcluded());
  write(EXCLUDED_KEY, remote);
  return changed;
}
