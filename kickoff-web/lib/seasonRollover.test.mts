import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSeasonSummary,
  defaultNextSeasonName,
  hasNonEmptySeasonId,
  unlabelledBlockers,
  validateRolloverDetails,
} from './seasonRollover.ts';
import type { MatchLite } from './teamForm.ts';

function played(
  id: string,
  homeTeamId: string,
  awayTeamId: string,
  homeScore: number,
  awayScore: number,
  extra: Partial<MatchLite & { seasonId?: string }> = {},
): MatchLite & { seasonId?: string } {
  return {
    id,
    homeTeamId,
    awayTeamId,
    homeScore,
    awayScore,
    status: 'played',
    ...extra,
  };
}

test('hasNonEmptySeasonId rejects missing, blank and non-string values', () => {
  assert.equal(hasNonEmptySeasonId({ seasonId: 's1' }), true);
  assert.equal(hasNonEmptySeasonId({ seasonId: '  ' }), false);
  assert.equal(hasNonEmptySeasonId({ seasonId: '' }), false);
  assert.equal(hasNonEmptySeasonId({ seasonId: null }), false);
  assert.equal(hasNonEmptySeasonId({}), false);
});

test('unlabelledBlockers only reports collections with unlabelled rows', () => {
  const blockers = unlabelledBlockers({ matches: 2, goals: 0, match_lineups: 1 });
  assert.deepEqual(blockers, [
    { collection: 'matches', count: 2 },
    { collection: 'match_lineups', count: 1 },
  ]);
  assert.deepEqual(unlabelledBlockers({}), []);
});

test('defaultNextSeasonName increments a YYYY/YY prefix', () => {
  assert.equal(defaultNextSeasonName('2026/27 League'), '2027/28 League');
  assert.equal(defaultNextSeasonName('2024/25'), '2025/26');
});

test('defaultNextSeasonName avoids names already taken', () => {
  const existing = ['2027/28 League'];
  assert.equal(
    defaultNextSeasonName('2026/27 League', existing),
    '2026/27 League (new)',
  );
  assert.equal(
    defaultNextSeasonName('2026/27 League', [...existing, '2026/27 League (new)']),
    '2026/27 League (new) 2',
  );
  assert.equal(defaultNextSeasonName('', []), 'New Season');
});

test('validateRolloverDetails requires a name and valid, ordered dates', () => {
  assert.deepEqual(
    validateRolloverDetails({ name: '2027/28', startDate: null, endDate: null }),
    [],
  );
  assert.equal(
    validateRolloverDetails({ name: '  ', startDate: null, endDate: null }).length,
    1,
  );
  assert.equal(
    validateRolloverDetails({
      name: '2027/28',
      startDate: '2027-13-01',
      endDate: null,
    }).length,
    1,
  );
  assert.equal(
    validateRolloverDetails({
      name: '2027/28',
      startDate: '2027-06-01',
      endDate: '2027-05-01',
    }).length,
    1,
  );
});

test('buildSeasonSummary only counts matches from the closing season', () => {
  const summary = buildSeasonSummary({
    seasonId: 's1',
    matches: [
      played('m1', 'a', 'b', 3, 1, { seasonId: 's1' }),
      played('m2', 'b', 'a', 0, 2, { seasonId: 's1' }),
      played('m3', 'a', 'b', 5, 0, { seasonId: 's2' }),
      played('m4', 'a', 'b', 1, 1),
      { id: 'm5', homeTeamId: 'a', awayTeamId: 'b', homeScore: null, awayScore: null, status: 'upcoming', seasonId: 's1' },
    ],
    teamIds: ['a', 'b'],
    teamNames: new Map([
      ['a', 'Alpha'],
      ['b', 'Beta'],
    ]),
    points: { win: 3, draw: 1, loss: 0 },
  });

  assert.equal(summary.matches, 4);
  assert.equal(summary.playedMatches, 3);
  assert.equal(summary.goals, 8);
  assert.deepEqual(summary.champion, {
    teamId: 'a',
    teamName: 'Alpha',
    points: 7,
    played: 3,
    goalDifference: 4,
  });
});

test('buildSeasonSummary has no champion when nothing was played', () => {
  const summary = buildSeasonSummary({
    seasonId: 's1',
    matches: [
      { id: 'm1', homeTeamId: 'a', awayTeamId: 'b', homeScore: null, awayScore: null, status: 'upcoming', seasonId: 's1' },
    ],
    teamIds: ['a', 'b'],
    teamNames: new Map(),
    points: { win: 3, draw: 1, loss: 0 },
  });
  assert.equal(summary.matches, 1);
  assert.equal(summary.playedMatches, 0);
  assert.equal(summary.goals, 0);
  assert.equal(summary.champion, null);
});
