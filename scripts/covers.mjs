// Finds a cover image for each book in the data repo's books.json that has none yet, and writes it back.
// Run by the data repo's covers workflow: node app/scripts/covers.mjs data/books.json
// ISBN: an `isbn` already in the entry, else the National Diet Library search (Japanese editions),
// else Google Books. Cover: NDL thumbnail, openBD, Google Books, Open Library, first that answers.
// A book with no cover found gets `image: ""` so it is not looked up again (delete the field to retry).
import { readFile, writeFile } from 'node:fs/promises';

const UA = { 'user-agent': 'ten-second-reader-covers' };

export const isbn13 = (s) => {
  const d = String(s ?? '').replace(/[^\dX]/gi, '');
  if (d.length === 13 && /^97[89]/.test(d)) return d;
  if (d.length === 10) {
    const core = `978${d.slice(0, 9)}`;
    const sum = [...core].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
    return core + ((10 - (sum % 10)) % 10);
  }
  return '';
};

export const isbn10 = (isbn) => {
  const d = isbn13(isbn);
  if (!d.startsWith('978')) return '';
  const core = d.slice(3, 12);
  const c = (11 - ([...core].reduce((a, ch, i) => a + Number(ch) * (10 - i), 0) % 11)) % 11;
  return core + (c === 10 ? 'X' : String(c));
};

// The first author's name as a search term: "ベン・ホロウィッツ" -> "ホロウィッツ", "P・F・ドラッカー" -> "ドラッカー".
export const surname = (author) => {
  const first = String(author ?? '').split(/[、,]| ほか/)[0].trim();
  const parts = first.split(/[・･\s]+/).filter(Boolean);
  return parts.at(-1) ?? '';
};

// ISBNs in an NDL OpenSearch (RSS) answer, in order.
export const ndlIsbns = (xml) => [...String(xml).matchAll(/<dc:identifier[^>]*ISBN[^>]*>([^<]+)</g)]
  .map((m) => isbn13(m[1])).filter(Boolean);

const DEBUG = process.env.COVERS_DEBUG;
async function get(url, as = 'text') {
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
    if (DEBUG) console.error(`  ${res.status} ${res.headers.get('content-type')} ${url}`);
    if (!res.ok) return null;
    return as === 'json' ? await res.json() : as === 'head' ? res : await res.text();
  } catch (e) {
    if (DEBUG) console.error(`  ${e.message} ${url}`);
    return null;
  }
}

async function findIsbns(book, fetchText = get) {
  const out = [];
  if (book.isbn) out.push(isbn13(book.isbn));
  const q = new URLSearchParams({ title: book.title, creator: surname(book.author), cnt: '5' });
  const xml = await fetchText(`https://ndlsearch.ndl.go.jp/api/opensearch?${q}`);
  if (xml) out.push(...ndlIsbns(xml));
  if (!out.length) {
    // the catalogue may spell the author differently; the title alone, first hits only
    const xml2 = await fetchText(`https://ndlsearch.ndl.go.jp/api/opensearch?${new URLSearchParams({ title: book.title, cnt: '3' })}`);
    if (xml2) out.push(...ndlIsbns(xml2).slice(0, 2));
  }
  const g = await fetchText(`https://www.googleapis.com/books/v1/volumes?${new URLSearchParams({
    q: `intitle:${book.title} inauthor:${surname(book.author)}`, maxResults: '5', printType: 'books',
  })}`, 'json');
  for (const v of g?.items ?? []) {
    for (const id of v.volumeInfo?.industryIdentifiers ?? []) {
      if (/ISBN/.test(id.type)) out.push(isbn13(id.identifier));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

// An image URL answers with a real picture (thumbnails for unknown ISBNs come back tiny or as errors).
async function isPicture(url) {
  const res = await get(url, 'head');
  if (!res || !String(res.headers.get('content-type')).startsWith('image')) return false;
  const buf = await res.arrayBuffer();
  return buf.byteLength > 2000;
}

async function coverFor(isbn) {
  const tries = [
    `https://ndlsearch.ndl.go.jp/thumbnail/${isbn}.jpg`,
    `https://www.hanmoto.com/bd/img/${isbn}.jpg`,
    `https://cover.openbd.jp/${isbn}.jpg`,
    isbn10(isbn) && `https://images-na.ssl-images-amazon.com/images/P/${isbn10(isbn)}.09.LZZZZZZZ.jpg`,
    `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`,
  ].filter(Boolean);
  for (const url of tries) if (await isPicture(url)) return url.replace('?default=false', '');
  return '';
}

async function googleThumb(book) {
  const g = await get(`https://www.googleapis.com/books/v1/volumes?${new URLSearchParams({
    q: `intitle:${book.title} inauthor:${surname(book.author)}`, maxResults: '1',
  })}`, 'json');
  const url = g?.items?.[0]?.volumeInfo?.imageLinks?.thumbnail;
  return url ? url.replace(/^http:/, 'https:').replace('&edge=curl', '') : '';
}

// retry: look again for books whose earlier lookup found nothing (image: "").
const decode = (t) => t
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

// The publisher's own blurb for a book (the 紹介 bookshops show), from its 版元ドットコム page:
// paragraphs kept as blank-line breaks, tags dropped.
export function pageDescription(html) {
  const m = String(html).match(/<p[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/p>/i);
  if (!m) return '';
  return decode(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
}

export async function addDescriptions(data, { log = console.log, retry = false } = {}) {
  let changed = 0;
  for (const book of data.items ?? []) {
    const tried = typeof book.description === 'string';
    if (book.kind !== 'book' || !book.isbn || book.description || (tried && !retry)) continue;
    const html = await get(`https://www.hanmoto.com/bd/isbn/${book.isbn}`);
    book.description = html ? pageDescription(html) : '';
    changed++;
    log(`${book.description ? '✓' : '–'} ${book.title} ${book.description.slice(0, 60)}`);
  }
  return changed;
}

export async function addCovers(data, { log = console.log, retry = false } = {}) {
  let changed = 0;
  for (const book of data.items ?? []) {
    const tried = typeof book.image === 'string';
    if (book.kind !== 'book' || book.image || (tried && !retry)) continue;
    let image = '';
    const isbns = await findIsbns(book);
    if (DEBUG) console.error(`  isbns ${isbns.join(' ')}`);
    for (const isbn of isbns.slice(0, 4)) {
      image = await coverFor(isbn);
      if (image) { book.isbn ??= isbn; break; }
    }
    image ||= await googleThumb(book);
    book.image = image;
    changed++;
    log(`${image ? '✓' : '–'} ${book.title}${image ? ` ${image}` : ''}`);
  }
  return changed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--verify')) {
    const data = JSON.parse(await readFile(process.argv[2], 'utf8'));
    for (const b of data.items) {
      if (b.kind !== 'book' || !b.isbn) continue;
      const html = await get(`https://www.hanmoto.com/bd/isbn/${b.isbn}`);
      const t = html?.match(/<title>([^<]*)/)?.[1] ?? '(none)';
      const q = await get(`https://ndlsearch.ndl.go.jp/api/opensearch?isbn=${b.isbn}`);
      const n = q?.match(/<item>[\s\S]*?<title>([^<]*)/)?.[1] ?? '(none)';
      console.log(`VERIFY ${b.title} | ${b.isbn} | hanmoto: ${t.slice(0, 60)} | ndl: ${n}`);
    }
    process.exit(0);
  }
  const file = process.argv[2];
  const data = JSON.parse(await readFile(file, 'utf8'));
  const retry = process.argv.includes('--retry');
  const n = (await addCovers(data, { retry })) + (await addDescriptions(data, { retry }));
  if (n) await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`${n} lookups`);
}
