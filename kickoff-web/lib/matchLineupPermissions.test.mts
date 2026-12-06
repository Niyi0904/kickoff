import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditLineup,
  lineupEditNeedsNote,
  resolveLineupView,
} from './matchLineupPermissions.ts';

const base = {
  userTeamId: 't1',
  targetTeamId: 't1',
  matchStatus: 'upcoming' as const,
};

test('canEditLineup: league manager can edit any upcoming match', () => {
  assert.equal(canEditLineup({ ...base, role: 'league_manager' }), true);
  assert.equal(canEditLineup({ ...base, role: 'admin' }), true);
  assert.equal(canEditLineup({ ...base, role: 'league_manager', locked: true }), true);
});

test('canEditLineup: league manager cannot edit a played match', () => {
  assert.equal(canEditLineup({ ...base, role: 'league_manager', matchStatus: 'played' }), false);
});

test('canEditLineup: team manager can edit their own team before the lock', () => {
  assert.equal(canEditLineup({ ...base, role: 'team_manager', locked: false }), true);
});

test('canEditLineup: team manager cannot edit when locked or played', () => {
  assert.equal(canEditLineup({ ...base, role: 'team_manager', locked: true }), false);
  assert.equal(canEditLineup({ ...base, role: 'team_manager', matchStatus: 'played' }), false);
});

test('canEditLineup: team manager cannot edit another team', () => {
  assert.equal(
    canEditLineup({ ...base, role: 'team_manager', targetTeamId: 't2' }),
    false,
  );
});

test('canEditLineup: players, fans and other roles cannot edit', () => {
  assert.equal(canEditLineup({ ...base, role: 'player' }), false);
  assert.equal(canEditLineup({ ...base, role: 'user' }), false);
  assert.equal(canEditLineup({ ...base, role: null }), false);
});

test('lineupEditNeedsNote: only league managers need a note, only when locked', () => {
  assert.equal(lineupEditNeedsNote({ role: 'league_manager', locked: true }), true);
  assert.equal(lineupEditNeedsNote({ role: 'admin', locked: true }), true);
  assert.equal(lineupEditNeedsNote({ role: 'league_manager', locked: false }), false);
  assert.equal(lineupEditNeedsNote({ role: 'team_manager', locked: true }), false);
  assert.equal(lineupEditNeedsNote({ role: null, locked: true }), false);
});

const viewBase = {
  userTeamId: 't1',
  targetTeamId: 't1',
  matchStatus: 'upcoming' as const,
  hasTeamCurrentLineup: true,
};

test('resolveLineupView: privileged viewers see a draft match lineup', () => {
  for (const role of ['league_manager', 'admin'] as const) {
    assert.equal(
      resolveLineupView({ ...viewBase, role, matchLineup: { status: 'draft' } }),
      'match-lineup',
    );
  }
  assert.equal(
    resolveLineupView({ ...viewBase, role: 'team_manager', matchLineup: { status: 'draft' } }),
    'match-lineup',
  );
});

test('resolveLineupView: managers fall back to the team lineup when none exists', () => {
  assert.equal(
    resolveLineupView({ ...viewBase, role: 'league_manager', matchLineup: null }),
    'team-current',
  );
  assert.equal(
    resolveLineupView({ ...viewBase, role: 'team_manager', matchLineup: null }),
    'team-current',
  );
});

test('resolveLineupView: fans see confirmed lineups only', () => {
  assert.equal(
    resolveLineupView({ ...viewBase, role: null, matchLineup: { status: 'confirmed' } }),
    'match-lineup',
  );
  assert.equal(
    resolveLineupView({ ...viewBase, role: null, matchLineup: { status: 'draft' } }),
    'team-current',
  );
  assert.equal(
    resolveLineupView({ ...viewBase, role: null, matchLineup: { status: 'pending' } }),
    'team-current',
  );
});

test('resolveLineupView: fans fall back to the team lineup without any match lineup', () => {
  assert.equal(
    resolveLineupView({ ...viewBase, role: 'player', matchLineup: null }),
    'team-current',
  );
  assert.equal(
    resolveLineupView({
      ...viewBase,
      role: null,
      matchLineup: null,
      hasTeamCurrentLineup: false,
    }),
    'none',
  );
});

test('resolveLineupView: another team manager is treated like a fan', () => {
  assert.equal(
    resolveLineupView({
      ...viewBase,
      role: 'team_manager',
      userTeamId: 't2',
      matchLineup: { status: 'draft' },
    }),
    'team-current',
  );
});

test('resolveLineupView: played matches never show the team-current fallback', () => {
  const played = { ...viewBase, matchStatus: 'played' as const };

  assert.equal(
    resolveLineupView({ ...played, role: 'league_manager', matchLineup: { status: 'draft' } }),
    'match-lineup',
  );
  assert.equal(
    resolveLineupView({ ...played, role: null, matchLineup: { status: 'confirmed' } }),
    'match-lineup',
  );
  assert.equal(
    resolveLineupView({ ...played, role: null, matchLineup: { status: 'draft' } }),
    'none',
  );
  assert.equal(
    resolveLineupView({ ...played, role: 'league_manager', matchLineup: null }),
    'none',
  );
});

test('resolveLineupView: live matches never show the team-current fallback', () => {
  assert.equal(
    resolveLineupView({
      ...viewBase,
      matchStatus: 'live',
      role: null,
      matchLineup: { status: 'confirmed' },
    }),
    'match-lineup',
  );
  assert.equal(
    resolveLineupView({
      ...viewBase,
      matchStatus: 'live',
      role: 'league_manager',
      matchLineup: null,
    }),
    'none',
  );
});
