import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTransferHistory,
  isStoredInstant,
  normalizeTransferHistory,
  resolveTransferLeagueId,
} from './transferEngine.ts';

const NOW = { seconds: 1_700_000_000, nanoseconds: 0 };
const JOINED = { seconds: 1_600_000_000, nanoseconds: 0 };

test('isStoredInstant accepts resolved Firestore/number instants', () => {
  assert.equal(isStoredInstant(NOW), true);
  assert.equal(isStoredInstant({ toMillis: () => 0 }), true);
  assert.equal(isStoredInstant({ toDate: () => new Date(0) }), true);
  assert.equal(isStoredInstant(123), true);
});

test('isStoredInstant rejects sentinels, null and junk', () => {
  assert.equal(isStoredInstant(null), false);
  assert.equal(isStoredInstant(undefined), false);
  assert.equal(isStoredInstant('now'), false);
  assert.equal(isStoredInstant({}), false);
  // A FieldValue-like sentinel has no resolved instant fields.
  assert.equal(isStoredInstant({ _methodName: 'serverTimestamp' }), false);
});

test('normalizeTransferHistory tolerates malformed input', () => {
  assert.deepEqual(normalizeTransferHistory(null), []);
  assert.deepEqual(normalizeTransferHistory('nope'), []);
  assert.deepEqual(
    normalizeTransferHistory([null, 3, { teamId: '' }, { teamId: 't1' }]),
    [{ team_id: 't1', joined_at: null, left_at: null, order: 3 }],
  );
});

test('normalizeTransferHistory maps snake_case and camelCase stints', () => {
  const history = normalizeTransferHistory([
    { team_id: 'a', joined_at: JOINED, left_at: NOW, order: 0 },
    { teamId: 'b', joinedAt: NOW, leftAt: null, order: 1 },
  ]);

  assert.deepEqual(history, [
    { team_id: 'a', joined_at: JOINED, left_at: NOW, order: 0 },
    { team_id: 'b', joined_at: NOW, left_at: null, order: 1 },
  ]);
});

test('normalizeTransferHistory drops corrupt sentinel instants', () => {
  const history = normalizeTransferHistory([
    {
      team_id: 'a',
      joined_at: { _methodName: 'serverTimestamp' },
      left_at: { _methodName: 'serverTimestamp' },
      order: 0,
    },
  ]);

  assert.deepEqual(history, [
    { team_id: 'a', joined_at: null, left_at: null, order: 0 },
  ]);
});

test('buildTransferHistory seeds legacy players from the origin club', () => {
  const history = buildTransferHistory({
    history: undefined,
    fromTeamId: 'old',
    toTeamId: 'new',
    now: NOW,
    fallbackJoinedAt: JOINED,
  });

  assert.equal(history.length, 2);
  assert.deepEqual(history[0], {
    team_id: 'old',
    joined_at: JOINED,
    left_at: NOW,
    order: 0,
  });
  assert.deepEqual(history[1], {
    team_id: 'new',
    joined_at: NOW,
    left_at: null,
    order: 1,
  });
});

test('buildTransferHistory never embeds a sentinel when fallback is unsafe', () => {
  const history = buildTransferHistory({
    history: [],
    fromTeamId: 'old',
    toTeamId: 'new',
    now: NOW,
    fallbackJoinedAt: { _methodName: 'serverTimestamp' },
  });

  // Falls back to the concrete `now` instant because sentinels are illegal
  // inside Firestore arrays.
  assert.deepEqual(history[0].joined_at, NOW);
  assert.deepEqual(history[0].left_at, NOW);
});

test('buildTransferHistory closes the open stint and preserves closed ones', () => {
  const history = buildTransferHistory({
    history: [
      { team_id: 'a', joined_at: JOINED, left_at: JOINED, order: 0 },
      { team_id: 'b', joined_at: JOINED, left_at: null, order: 1 },
    ],
    fromTeamId: 'b',
    toTeamId: 'c',
    now: NOW,
  });

  assert.equal(history.length, 3);
  assert.deepEqual(history[0].left_at, JOINED);
  assert.deepEqual(history[1].left_at, NOW);
  assert.equal(history[2].team_id, 'c');
  assert.equal(history[2].left_at, null);
  assert.equal(history[2].order, 2);
});

test('buildTransferHistory gives the new stint an order above existing ones', () => {
  const history = buildTransferHistory({
    history: [
      { team_id: 'a', joined_at: JOINED, left_at: JOINED, order: 5 },
      { team_id: 'b', joined_at: JOINED, left_at: null, order: 9 },
    ],
    fromTeamId: 'b',
    toTeamId: 'c',
    now: NOW,
  });

  assert.equal(history[2].order, 10);
});

test('buildTransferHistory does not mutate the supplied history', () => {
  const input = [
    { team_id: 'a', joined_at: JOINED, left_at: null, order: 0 },
  ];
  buildTransferHistory({
    history: input,
    fromTeamId: 'a',
    toTeamId: 'b',
    now: NOW,
  });

  assert.deepEqual(input[0].left_at, null);
  assert.equal(input.length, 1);
});

test('resolveTransferLeagueId prefers destination, then player, then teams, then actor', () => {
  assert.equal(
    resolveTransferLeagueId({
      toTeamLeagueId: 'dest',
      playerLeagueId: 'player',
      fromTeamLeagueId: 'from',
      actorLeagueId: 'actor',
    }),
    'dest',
  );

  assert.equal(
    resolveTransferLeagueId({
      toTeamLeagueId: null,
      playerLeagueId: 'player',
      fromTeamLeagueId: 'from',
      actorLeagueId: 'actor',
    }),
    'player',
  );

  assert.equal(
    resolveTransferLeagueId({
      toTeamLeagueId: null,
      playerLeagueId: null,
      fromTeamLeagueId: 'from',
      actorLeagueId: 'actor',
    }),
    'from',
  );

  assert.equal(
    resolveTransferLeagueId({
      toTeamLeagueId: null,
      playerLeagueId: null,
      fromTeamLeagueId: null,
      actorLeagueId: 'actor',
    }),
    'actor',
  );

  assert.equal(resolveTransferLeagueId({}), null);
});
