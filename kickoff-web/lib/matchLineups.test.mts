import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchLineupId,
  seedLineupFromTeam,
  lineupsEqual,
  hasChangedFromBase,
  validateLineup,
  lineupMatchesTeamCurrent,
  decideSubmitOutcome,
  canTeamManagerSaveOverStatus,
  canTransition,
  buildFrozenTeamLineup,
  shouldFreeze,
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

test('lineupMatchesTeamCurrent: identical, one swap, formation shape', () => {
  const team = { formation: '4-3-3', lineup: ['p1', 'p2', 'p3', 'p4'] };

  assert.equal(
    lineupMatchesTeamCurrent({ formation: '4-3-3', lineup: ['p1', 'p2', 'p3', 'p4'] }, team),
    true,
  );
  assert.equal(
    lineupMatchesTeamCurrent({ formation: '4-3-3', lineup: ['p2', 'p1', 'p3', 'p4'] }, team),
    false,
  );
  assert.equal(
    lineupMatchesTeamCurrent({ formation: '4-4-2', lineup: ['p1', 'p2', 'p3', 'p4'] }, team),
    false,
  );
});

test('decideSubmitOutcome confirms identical lineups and pends changed ones', () => {
  const team = { formation: '4-3-3', lineup: ['p1', 'p2', 'p3', 'p4'] };

  assert.equal(
    decideSubmitOutcome({ formation: '4-3-3', lineup: ['p1', 'p2', 'p3', 'p4'] }, team),
    'confirmed',
  );
  assert.equal(
    decideSubmitOutcome({ formation: '4-3-3', lineup: ['p2', 'p1', 'p3', 'p4'] }, team),
    'pending',
  );
});

test('canTeamManagerSaveOverStatus allows missing/draft/confirmed and blocks pending', () => {
  assert.equal(canTeamManagerSaveOverStatus(null), true);
  assert.equal(canTeamManagerSaveOverStatus('draft'), true);
  assert.equal(canTeamManagerSaveOverStatus('confirmed'), true);
  assert.equal(canTeamManagerSaveOverStatus('pending'), false);
});

test('canTransition: team manager table', () => {
  const t = (from: 'draft' | 'pending' | 'confirmed', to: 'draft' | 'pending' | 'confirmed', unchanged: boolean) =>
    canTransition({ actorRole: 'team_manager', from, to, unchangedFromTeamCurrent: unchanged });

  assert.equal(t('draft', 'draft', true), true);
  assert.equal(t('draft', 'draft', false), true);
  assert.equal(t('draft', 'pending', false), true);
  assert.equal(t('draft', 'pending', true), false);
  assert.equal(t('draft', 'confirmed', true), true);
  assert.equal(t('draft', 'confirmed', false), false);
  assert.equal(t('confirmed', 'draft', true), true);
  assert.equal(t('confirmed', 'draft', false), true);
  assert.equal(t('confirmed', 'pending', false), false);
  assert.equal(t('confirmed', 'confirmed', true), false);
  assert.equal(t('pending', 'draft', true), false);
  assert.equal(t('pending', 'pending', false), false);
  assert.equal(t('pending', 'confirmed', true), false);
});

test('canTransition: league manager table', () => {
  const lm = (from: 'draft' | 'pending' | 'confirmed', to: 'draft' | 'pending' | 'confirmed') =>
    canTransition({ actorRole: 'league_manager', from, to, unchangedFromTeamCurrent: false });

  assert.equal(lm('draft', 'confirmed'), true);
  assert.equal(lm('pending', 'confirmed'), true);
  assert.equal(lm('confirmed', 'confirmed'), true);
  assert.equal(lm('draft', 'draft'), true);
  assert.equal(lm('pending', 'draft'), true);
  assert.equal(lm('confirmed', 'draft'), true);
  assert.equal(lm('draft', 'pending'), true);
  assert.equal(lm('pending', 'pending'), false);
  assert.equal(lm('confirmed', 'pending'), false);
});

test('canTransition: everyone else is denied', () => {
  for (const actorRole of ['player', 'user', null, undefined] as const) {
    assert.equal(
      canTransition({ actorRole, from: 'draft', to: 'draft', unchangedFromTeamCurrent: true }),
      false,
    );
    assert.equal(
      canTransition({ actorRole, from: 'draft', to: 'confirmed', unchangedFromTeamCurrent: true }),
      false,
    );
  }
});

const frozenPlayers = new Map([
  ['p1', { name: 'Alex Morgan', number: 13, position: 'ST' }],
  ['p2', { name: 'Sam Kerr', number: '20', position: 'CF' }],
  ['p9', { name: 'Unused Player', number: 9 }],
]);

test('buildFrozenTeamLineup uses a match lineup and preserves its source', () => {
  const team = { id: 't1', formation: '4-4-2', lineup: ['p9'] };

  for (const status of ['confirmed', 'pending', 'draft'] as const) {
    const frozen = buildFrozenTeamLineup({
      team,
      matchLineup: { formation: '4-3-3', lineup: ['p1', 'p2'], status },
      playersById: frozenPlayers,
      frozenAt: '2026-12-07T10:00:00.000Z',
    });

    assert.equal(frozen.teamId, 't1');
    assert.equal(frozen.formation, '4-3-3');
    assert.deepEqual(frozen.lineup, ['p1', 'p2']);
    assert.equal(frozen.source, status);
    assert.equal(frozen.frozenAt, '2026-12-07T10:00:00.000Z');
    assert.deepEqual(Object.keys(frozen.players), ['p1', 'p2']);
    assert.deepEqual(frozen.players.p1, {
      name: 'Alex Morgan',
      number: 13,
      position: 'ST',
    });
    assert.deepEqual(frozen.players.p2, {
      name: 'Sam Kerr',
      number: '20',
      position: 'CF',
    });
  }
});

test('buildFrozenTeamLineup falls back to the team current lineup', () => {
  const frozen = buildFrozenTeamLineup({
    team: { id: 't1', formation: '3-5-2', lineup: ['p1', '', 'p9'] },
    matchLineup: null,
    playersById: frozenPlayers,
    frozenAt: '2026-12-07T10:00:00.000Z',
  });

  assert.equal(frozen.source, 'team-current');
  assert.equal(frozen.formation, '3-5-2');
  assert.deepEqual(frozen.lineup, ['p1', '', 'p9']);
  assert.deepEqual(Object.keys(frozen.players), ['p1', 'p9']);
});

test('buildFrozenTeamLineup snapshots unknown players and skips empty slots', () => {
  const frozen = buildFrozenTeamLineup({
    team: { id: 't1', formation: null, lineup: null },
    matchLineup: {
      formation: '4-3-3',
      lineup: ['p1', 'missing', '', 'missing'],
      status: 'confirmed',
    },
    playersById: frozenPlayers,
    frozenAt: '2026-12-07T10:00:00.000Z',
  });

  assert.deepEqual(Object.keys(frozen.players), ['p1', 'missing']);
  assert.deepEqual(frozen.players.missing, { name: 'Unknown player' });
});

test('buildFrozenTeamLineup handles an empty or missing lineup', () => {
  const empty = buildFrozenTeamLineup({
    team: { id: 't1' },
    matchLineup: null,
    playersById: frozenPlayers,
    frozenAt: '2026-12-07T10:00:00.000Z',
  });

  assert.equal(empty.formation, null);
  assert.equal(empty.lineup, null);
  assert.deepEqual(empty.players, {});
});

test('shouldFreeze freezes only the first non-played to played transition', () => {
  assert.equal(
    shouldFreeze({ previousStatus: 'upcoming', nextStatus: 'played', alreadyFrozen: false }),
    'freeze',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'live', nextStatus: 'played', alreadyFrozen: false }),
    'freeze',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'upcoming', nextStatus: 'played', alreadyFrozen: true }),
    'none',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'played', nextStatus: 'played', alreadyFrozen: false }),
    'none',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'played', nextStatus: 'upcoming', alreadyFrozen: true }),
    'clear',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'played', nextStatus: 'live', alreadyFrozen: true }),
    'clear',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'upcoming', nextStatus: 'upcoming', alreadyFrozen: false }),
    'none',
  );
  assert.equal(
    shouldFreeze({ previousStatus: 'played', nextStatus: 'upcoming', alreadyFrozen: false }),
    'clear',
  );
});
