import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allBooks, arrange, asItem, blurb, pick } from '../public/books.js';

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
  const xml = '<item><title>コーポレート・エクスプローラー</title><dc:identifier xsi:type="dcndl:ISBN">978-4-86276-329-7</dc:identifier></item><item><title>両利きの経営</title><dc:identifier xsi:type="dcndl:ISBN">9784492534076</dc:identifier></item>';
  assert.deepEqual(ndlIsbns(xml, '両利きの経営'), ['9784492534076', '9784862763297']);
  assert.deepEqual(ndlIsbns('<item><dc:identifier xsi:type="dcndl:ISBN">978-4-8222-5501-5</dc:identifier><dc:identifier xsi:type="dcndl:JPNO">1</dc:identifier></item>'), ['9784822255015']);
});

test('covers: publisher blurb from a book page', async () => {
  const { pageDescription } = await import('../scripts/covers.mjs');
  const html = '<h2>紹介</h2>\n<p class="book-info-more" itemprop="description" content="短い…">名著の復刊！<br /><br />成果を&quot;てこ&quot;で<b>上げる</b>。<br />続き</p>';
  assert.equal(pageDescription(html), '名著の復刊！\n\n成果を"てこ"で上げる。 続き');
  assert.equal(pageDescription('<p>none</p>'), '');
});

test('blurb drops sales lines and stops at a sentence end', () => {
  const text = '不朽の名著、待望の復刊！！\n\nインテル元CEOが一字一句書き下した傑作。マネジャーの仕事の基本原理を説く。\n「世界最高の経営書だ」\nベン・ホロウィッツ（投資家）\n\nタイムマネジメントの方法、ミーティングの進め方、1対1の面談で何を話すか。';
  const b = blurb(text, 60);
  assert.ok(!b.includes('復刊') && !b.includes('世界最高'));
  assert.ok(b.startsWith('インテル元CEO'));
  assert.ok(b.endsWith('。'));
  assert.equal(blurb(''), '');
});

test('arrange: new books, today\'s papers, then every book from a place that moves daily', () => {
  const list = [
    ...['a1', 'a2', 'a3'].map((id) => ({ id, kind: 'book', theme: 'a', addedAt: '2026-11-01' })),
    ...['b1', 'b2'].map((id) => ({ id, kind: 'book', theme: 'b', addedAt: '2026-11-01' })),
    ...['p1', 'p2', 'p3', 'p4'].map((id) => ({ id, kind: 'paper', theme: 'a', addedAt: '2026-11-01' })),
    { id: 'n', kind: 'book', theme: 'b', addedAt: '2026-11-30T10:00:00Z' },
  ];
  const [d1] = arrange(list, {}, '2026-12-01');
  const ids = d1.map((i) => i.id);
  assert.equal(ids[0], 'n');
  assert.deepEqual(ids.slice(1, 4), ['p1', 'p2', 'p3']);
  assert.deepEqual([...ids.slice(4)].sort(), ['a1', 'a2', 'a3', 'b1', 'b2']);
  const [d2] = arrange(list, {}, '2026-12-02');
  assert.notEqual(d2[4].id, d1[4].id); // the books start somewhere else the next day
  const [later] = arrange(list, {}, '2026-12-20');
  assert.notEqual(later[0].id, 'n'); // no longer new after a week
  assert.equal(allBooks(list).length, 6);
});

test('arrange puts books already read behind the unread ones', () => {
  const list = ['a', 'b', 'c'].map((id) => ({ id, kind: 'book', theme: 't', addedAt: '2026-11-28' }));
  const [items] = arrange(list, {}, '2026-12-01', { a: '2026-11-30' });
  assert.equal(items.at(-1).id, 'a');
});

test('arrange leaves out retired books and papers', () => {
  const list = [
    { id: 'old', kind: 'book', theme: 't', addedAt: '2026-11-28', retired: true },
    { id: 'oldp', kind: 'paper', theme: 't', addedAt: '2026-11-28', retired: true },
    { id: 'b', kind: 'book', theme: 't', addedAt: '2026-12-02' },
    { id: 'p', kind: 'paper', theme: 't', addedAt: '2026-12-02' },
  ];
  const [items] = arrange(list, {}, '2026-12-02', { old: '2026-11-30' });
  assert.deepEqual(items.map((i) => i.id), ['p', 'b']);
});
