import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLineups } from './lineupDiff.ts';

const names = new Map<string, string>([
  ['p1', 'Ada'],
  ['p2', 'Bola'],
  ['p3', 'Chidi'],
]);

test('diffLineups: identical lineups', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['p1', 'p2', 'p3'] },
    { formation: '4-3-3', lineup: ['p1', 'p2', 'p3'] },
    names,
  );

  assert.equal(diff.identical, true);
  assert.equal(diff.formationChanged, false);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.moved, []);
});

test('diffLineups: one swap reports both players as moved', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['p1', 'p2'] },
    { formation: '4-3-3', lineup: ['p2', 'p1'] },
    names,
  );

  assert.equal(diff.identical, false);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.moved, [
    { name: 'Bola', from: 'Slot 2', to: 'Slot 1' },
    { name: 'Ada', from: 'Slot 1', to: 'Slot 2' },
  ]);
});

test('diffLineups: formation change only', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['p1', 'p2'] },
    { formation: '4-4-2', lineup: ['p1', 'p2'] },
    names,
  );

  assert.equal(diff.identical, false);
  assert.equal(diff.formationChanged, true);
  assert.equal(diff.formationFrom, '4-3-3');
  assert.equal(diff.formationTo, '4-4-2');
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.moved, []);
});

test('diffLineups: a player moved to another slot', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['p1', 'p2', ''] },
    { formation: '4-3-3', lineup: ['', 'p2', 'p1'] },
    names,
  );

  assert.equal(diff.identical, false);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.moved, [
    { name: 'Ada', from: 'Slot 1', to: 'Slot 3' },
  ]);
});

test('diffLineups: empty slots become added/removed players', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['', 'p1'] },
    { formation: '4-3-3', lineup: ['p2', ''] },
    names,
  );

  assert.equal(diff.identical, false);
  assert.deepEqual(diff.added, ['Bola']);
  assert.deepEqual(diff.removed, ['Ada']);
  assert.deepEqual(diff.moved, []);
});

test('diffLineups: unknown players use a readable fallback', () => {
  const diff = diffLineups(
    { formation: '4-3-3', lineup: ['missing-a'] },
    { formation: '4-3-3', lineup: ['missing-b'] },
    names,
  );

  assert.deepEqual(diff.added, ['Unknown player']);
  assert.deepEqual(diff.removed, ['Unknown player']);
});
