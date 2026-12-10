import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEASON_SCOPED_COLLECTIONS,
  defaultSeasonName,
  deriveSeasonStartDate,
  withSeasonId,
} from './seasons.ts';

test('withSeasonId adds a non-empty seasonId', () => {
  assert.deepEqual(withSeasonId({ a: 1 }, 'season-1'), { a: 1, seasonId: 'season-1' });
});

test('withSeasonId returns the original object for missing or empty ids', () => {
  const base = { a: 1 };
  assert.equal(withSeasonId(base, null), base);
  assert.equal(withSeasonId(base, undefined), base);
  assert.equal(withSeasonId(base, ''), base);
  assert.equal(withSeasonId(base, '   '), base);
  const result = withSeasonId(base, null);
  assert.equal('seasonId' in result, false);
});

test('withSeasonId does not mutate the input', () => {
  const base = { a: 1 };
  withSeasonId(base, 'season-1');
  assert.deepEqual(base, { a: 1 });
});

test('deriveSeasonStartDate returns the earliest valid date', () => {
  assert.equal(
    deriveSeasonStartDate(['2026-05-10', '2026-05-03', '2026-06-01']),
    '2026-05-03',
  );
});

test('deriveSeasonStartDate ignores null, undefined, empty and invalid dates', () => {
  assert.equal(
    deriveSeasonStartDate([
      null,
      undefined,
      '',
      'not-a-date',
      '2026-13-01',
      '2026-02-30',
      '06/05/2026',
      '2026-05-06',
    ]),
    '2026-05-06',
  );
});

test('deriveSeasonStartDate returns null for empty or all-invalid input', () => {
  assert.equal(deriveSeasonStartDate([]), null);
  assert.equal(deriveSeasonStartDate([null, undefined, '', 'nope']), null);
});

test('deriveSeasonStartDate trims surrounding whitespace', () => {
  assert.equal(deriveSeasonStartDate([' 2026-05-06 ']), '2026-05-06');
});

test('defaultSeasonName trims a provided name', () => {
  assert.equal(defaultSeasonName('  2026/27 League  '), '2026/27 League');
});

test('defaultSeasonName falls back to Season 1', () => {
  assert.equal(defaultSeasonName(undefined), 'Season 1');
  assert.equal(defaultSeasonName(''), 'Season 1');
  assert.equal(defaultSeasonName('   '), 'Season 1');
});

test('SEASON_SCOPED_COLLECTIONS uses the real attendance collection name', () => {
  assert.ok(SEASON_SCOPED_COLLECTIONS.includes('match_attendance'));
  assert.equal(SEASON_SCOPED_COLLECTIONS.includes('attendance' as never), false);
  assert.equal(SEASON_SCOPED_COLLECTIONS.includes('match_highlights' as never), false);
});
