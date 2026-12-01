import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSeen } from '../public/sync.js';

test('mergeSeen keeps reads from both devices and drops old ones', () => {
  const now = Date.now();
  const old = now - 49 * 3600_000;
  const merged = mergeSeen({ a: now - 1000, b: old }, { a: now, c: now - 5000 });
  assert.deepEqual(merged, { a: now, c: now - 5000 });
});

test('applyMarks merges one device\'s marks into the shared read books', async () => {
  const { applyMarks } = await import('../public/sync.js');
  const shared = { a: '2026-11-30', b: '2026-11-30' };
  assert.deepEqual(applyMarks(shared, { c: '2026-12-01', b: null }), { a: '2026-11-30', c: '2026-12-01' });
  assert.deepEqual(applyMarks({}, {}), {});
});
