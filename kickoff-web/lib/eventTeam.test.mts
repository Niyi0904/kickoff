import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSideEvents,
  rosterForMatchSide,
  teamIdForSide,
} from './eventTeam.ts';

const match = { homeTeamId: 'team-A', awayTeamId: 'team-B' };

test('teamIdForSide maps each side to the right team id', () => {
  assert.equal(teamIdForSide(match, 'home'), 'team-A');
  assert.equal(teamIdForSide(match, 'away'), 'team-B');
});

test('buildSideEvents keeps home first then away and tags the side team', () => {
  const events = buildSideEvents({
    match,
    homeIds: ['home-1', 'home-2'],
    awayIds: ['away-1'],
  });
  assert.deepEqual(events, [
    { playerId: 'home-1', teamId: 'team-A', side: 'home' },
    { playerId: 'home-2', teamId: 'team-A', side: 'home' },
    { playerId: 'away-1', teamId: 'team-B', side: 'away' },
  ]);
});

test('buildSideEvents drops empty ids but keeps the others in order', () => {
  const events = buildSideEvents({
    match,
    homeIds: ['', 'home-2'],
    awayIds: ['away-1', ''],
  });
  assert.deepEqual(
    events.map((e) => e.playerId),
    ['home-2', 'away-1'],
  );
  assert.equal(events[0].teamId, 'team-A');
  assert.equal(events[1].teamId, 'team-B');
});

test('rosterForMatchSide keeps a transferred player who has an event on that side', () => {
  const currentRoster = [{ id: 'new-A' }];
  const allPlayers = [{ id: 'current-A' }, { id: 'transferred' }, { id: 'new-A' }];
  const roster = rosterForMatchSide({
    side: 'home',
    match,
    currentRoster,
    existingEventPlayerIds: ['transferred'],
    players: allPlayers,
  });
  assert.deepEqual(roster.map((p) => p.id), ['new-A', 'transferred']);
});

test('rosterForMatchSide removes duplicates and keeps current roster first', () => {
  const roster = rosterForMatchSide({
    side: 'home',
    match,
    currentRoster: [{ id: 'a' }, { id: 'b' }, { id: 'a' }],
    existingEventPlayerIds: ['b', 'c', 'c'],
    players: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  });
  assert.deepEqual(roster.map((p) => p.id), ['a', 'b', 'c']);
});

test('rosterForMatchSide skips unknown ids and does not pull in the other side', () => {
  const roster = rosterForMatchSide({
    side: 'home',
    match,
    currentRoster: [{ id: 'a1' }],
    existingEventPlayerIds: [],
    players: [{ id: 'a1' }, { id: 'b1' }, { id: 'ghost' }],
  });
  assert.deepEqual(roster.map((p) => p.id), ['a1']);

  const withGhost = rosterForMatchSide({
    side: 'home',
    match,
    currentRoster: [{ id: 'a1' }],
    existingEventPlayerIds: ['ghost'],
    players: [{ id: 'a1' }, { id: 'b1' }],
  });
  assert.deepEqual(withGhost.map((p) => p.id), ['a1']);
});
