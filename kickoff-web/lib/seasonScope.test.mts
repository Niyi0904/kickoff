import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterBySeason,
  isInSeason,
  pickInitialSeasonId,
  recordsInSameSeasonAs,
  seasonIdOf,
} from './seasonScope.ts';

test('seasonIdOf prefers the record id and falls back to the current season', () => {
  assert.equal(seasonIdOf({ seasonId: 's1' }, 's2'), 's1');
  assert.equal(seasonIdOf({ seasonId: '' }, 's2'), 's2');
  assert.equal(seasonIdOf({ seasonId: '   ' }, 's2'), 's2');
  assert.equal(seasonIdOf({}, 's2'), 's2');
  assert.equal(seasonIdOf({}, null), null);
});

test('legacy records count as the current season', () => {
  assert.equal(isInSeason({}, 's2', 's2'), true);
  assert.equal(isInSeason({ seasonId: null }, 's2', 's2'), true);
});

test('records of another season are excluded', () => {
  assert.equal(isInSeason({ seasonId: 's1' }, 's2', 's2'), false);
});

test('filterBySeason returns the same array reference for a null selection', () => {
  const records = [{ id: 'a' }, { id: 'b', seasonId: 's1' }];
  const result = filterBySeason(records, null, 's2');
  assert.equal(result, records);
});

test('filterBySeason keeps legacy and selected-season records', () => {
  const records = [
    { id: 'legacy' },
    { id: 'current', seasonId: 's2' },
    { id: 'old', seasonId: 's1' },
  ];
  assert.deepEqual(
    filterBySeason(records, 's2', 's2').map((record) => record.id),
    ['legacy', 'current'],
  );
  assert.deepEqual(
    filterBySeason(records, 's1', 's2').map((record) => record.id),
    ['old'],
  );
});

test('recordsInSameSeasonAs treats a legacy anchor as the current season', () => {
  const records = [
    { id: 'legacy' },
    { id: 'current', seasonId: 's2' },
    { id: 'old', seasonId: 's1' },
  ];
  assert.deepEqual(
    recordsInSameSeasonAs({}, records, 's2').map((r) => r.id),
    ['legacy', 'current'],
  );
  assert.deepEqual(
    recordsInSameSeasonAs({ seasonId: 's1' }, records, 's2').map((r) => r.id),
    ['old'],
  );
});

test('pickInitialSeasonId prefers a valid stored id', () => {
  assert.equal(
    pickInitialSeasonId({
      seasons: [{ id: 's2' }, { id: 's1' }],
      currentSeasonId: 's2',
      storedId: 's1',
    }),
    's1',
  );
});

test('pickInitialSeasonId ignores a stale stored id and uses the current season', () => {
  assert.equal(
    pickInitialSeasonId({
      seasons: [{ id: 's2' }, { id: 's1' }],
      currentSeasonId: 's2',
      storedId: 'deleted-season',
    }),
    's2',
  );
});

test('pickInitialSeasonId uses the newest season when current is missing', () => {
  assert.equal(
    pickInitialSeasonId({
      seasons: [{ id: 's2' }, { id: 's1' }],
      currentSeasonId: 'deleted-season',
      storedId: null,
    }),
    's2',
  );
});

test('pickInitialSeasonId returns null when there are no seasons', () => {
  assert.equal(
    pickInitialSeasonId({
      seasons: [],
      currentSeasonId: 's1',
      storedId: 's1',
    }),
    null,
  );
});
