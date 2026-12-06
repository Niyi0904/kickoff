import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchLineupId,
  seedLineupFromTeam,
  lineupsEqual,
  hasChangedFromBase,
  validateLineup,
} from './matchLineups.ts';

const TEAM = ['p1', 'p2', 'p3', 'p4'];

test('matchLineupId is deterministic', () => {
  assert.equal(matchLineupId('m1', 't1'), 'm1_t1');
  assert.equal(matchLineupId('m1', 't1'), matchLineupId('m1', 't1'));
});

test('seedLineupFromTeam copies the team snapshot as a draft', () => {
  const lineup = seedLineupFromTeam(
    { id: 't1', formation: '4-3-3', lineup: TEAM },
    { id: 'm1', leagueId: 'l1' },
    'u1',
  );

  assert.equal(lineup.matchId, 'm1');
  assert.equal(lineup.teamId, 't1');
  assert.equal(lineup.leagueId, 'l1');
  assert.equal(lineup.formation, '4-3-3');
  assert.deepEqual(lineup.lineup, TEAM);
  assert.equal(lineup.baseFormation, '4-3-3');
  assert.deepEqual(lineup.baseLineup, TEAM);
  assert.equal(lineup.status, 'draft');
  assert.equal(lineup.createdBy, 'u1');
});

test('lineupsEqual is order-sensitive', () => {
  assert.equal(lineupsEqual({ formation: '4-3-3', lineup: ['a', 'b'] }, { formation: '4-3-3', lineup: ['a', 'b'] }), true);
  assert.equal(lineupsEqual({ formation: '4-3-3', lineup: ['a', 'b'] }, { formation: '4-3-3', lineup: ['b', 'a'] }), false);
  assert.equal(lineupsEqual({ formation: '4-3-3', lineup: ['a'] }, { formation: '4-4-2', lineup: ['a'] }), false);
});

test('hasChangedFromBase compares against the captured snapshot', () => {
  const lineup = seedLineupFromTeam(
    { id: 't1', formation: '4-3-3', lineup: TEAM },
    { id: 'm1', leagueId: 'l1' },
    'u1',
  );

  assert.equal(hasChangedFromBase(lineup), false);
  assert.equal(hasChangedFromBase({ ...lineup, lineup: ['p1', 'p2', 'p3', 'p4'] }), false);
  assert.equal(hasChangedFromBase({ ...lineup, lineup: ['p2', 'p1', 'p3', 'p4'] }), true);
});

test('validateLineup accepts a complete, unique team lineup', () => {
  const result = validateLineup({ formation: '4-3-3', lineup: TEAM }, TEAM);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('validateLineup rejects a missing lineup', () => {
  const result = validateLineup({ formation: '4-3-3', lineup: null }, TEAM);
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors, ['lineup is missing']);
});

test('validateLineup reports empty slots, duplicates and foreign players', () => {
  const result = validateLineup(
    { formation: '4-3-3', lineup: ['p1', '', 'p1', 'outsider'] },
    TEAM,
  );

  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('slot 2 is empty'));
  assert.ok(result.errors.includes('player p1 appears more than once'));
  assert.ok(result.errors.includes('player outsider is not on this team'));
});

test('validateLineup ignores suspensions when no list is supplied', () => {
  const result = validateLineup({ formation: '4-3-3', lineup: TEAM }, TEAM);
  assert.equal(result.valid, true);
});

test('validateLineup rejects a suspended player', () => {
  const result = validateLineup({ formation: '4-3-3', lineup: TEAM }, TEAM, ['p2']);
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors, ['player p2 is suspended']);
});

test('validateLineup accepts when no selected player is suspended', () => {
  const result = validateLineup({ formation: '4-3-3', lineup: TEAM }, TEAM, ['someone-else']);
  assert.equal(result.valid, true);
});
