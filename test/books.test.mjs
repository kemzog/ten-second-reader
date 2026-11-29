import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asItem, pick } from '../public/books.js';

const items = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, title: id, addedAt: i === 4 ? '2026-12-01' : '2026-11-28' }));

test('pick takes newest unshown first, then list order', () => {
  const [p] = pick(items, {}, '2026-12-02');
  assert.deepEqual(p.map((i) => i.id), ['e', 'a', 'b']);
});

test('pick keeps the same picks for the same day', () => {
  const [, s] = pick(items, {}, '2026-12-02');
  const [p] = pick(items, s, '2026-12-02');
  assert.deepEqual(p.map((i) => i.id), ['e', 'a', 'b']);
});

test('pick rotates: unshown next, then the ones shown longest ago', () => {
  let [, s] = pick(items, {}, '2026-12-02');
  let p;
  [p, s] = pick(items, s, '2026-12-03');
  assert.deepEqual(p.map((i) => i.id), ['c', 'd', 'a']);
  [p, s] = pick(items, s, '2026-12-04');
  assert.deepEqual(p.map((i) => i.id), ['b', 'e', 'a']);
});

test('pick drops books removed from the list', () => {
  const [, s] = pick(items, {}, '2026-12-02');
  const [p, s2] = pick(items.filter((i) => i.id !== 'e'), s, '2026-12-02');
  assert.deepEqual(p.map((i) => i.id), ['a', 'b']);
  assert.equal('e' in s2.shown, false);
});

test('asItem labels kind and theme', () => {
  const it = asItem({ id: 'x', kind: 'paper', theme: 'design', title: 't', author: 'A', gist: 'g', why: 'w', link: 'l', year: 1999 });
  assert.equal(it.label, 'PAPER · デザイン');
  assert.equal(it.source, 'A');
  assert.equal(it.summary, 'g');
});

test('covers: ISBN and search helpers', async () => {
  const { isbn10, isbn13, surname, ndlIsbns } = await import('../scripts/covers.mjs');
  assert.equal(isbn13('4-8222-5501-8'), '9784822255015');
  assert.equal(isbn13('978-4-8222-5501-5'), '9784822255015');
  assert.equal(isbn13('abc'), '');
  assert.equal(isbn10('9784822255015'), '4822255018');
  assert.equal(isbn10('9780306406157'), '0306406152');
  assert.equal(surname('アンドリュー・S・グローブ'), 'グローブ');
  assert.equal(surname('ロバート・キーガン、リサ・ラスコウ・レイヒー'), 'キーガン');
  assert.equal(surname('Rob Fitzpatrick'), 'Fitzpatrick');
  assert.equal(surname('楠木建'), '楠木建');
  assert.deepEqual(ndlIsbns('<item><dc:identifier xsi:type="dcndl:ISBN">978-4-8222-5501-5</dc:identifier><dc:identifier xsi:type="dcndl:JPNO">1</dc:identifier></item>'), ['9784822255015']);
});

test('covers: publisher blurb from a book page', async () => {
  const { pageDescription } = await import('../scripts/covers.mjs');
  assert.equal(pageDescription('<meta property="og:description" content="成果を&quot;てこ&quot;で上げる。&#12354;">'), '成果を"てこ"で上げる。あ');
  assert.equal(pageDescription('<meta content="本の紹介" name="description">'), '本の紹介');
  assert.equal(pageDescription('<meta name="description" content="版元ドットコムは出版社の書誌情報サイト">'), '');
  assert.equal(pageDescription('<p>none</p>'), '');
});
