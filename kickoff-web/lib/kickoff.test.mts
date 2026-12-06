import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEAGUE_UTC_OFFSET,
  combineKickoff,
  resolveKickoffAt,
  lineupLockAt,
  isLineupLocked,
} from './kickoff.ts';

test('LEAGUE_UTC_OFFSET is the Lagos offset', () => {
  assert.equal(LEAGUE_UTC_OFFSET, '+01:00');
});

test('combineKickoff applies the +01:00 offset', () => {
  const kickoff = combineKickoff('2026-05-06', '10:00');
  assert.ok(kickoff);
  assert.equal(kickoff.toISOString(), '2026-05-06T09:00:00.000Z');
});

test('combineKickoff accepts a single-digit hour', () => {
  const kickoff = combineKickoff('2026-05-06', '9:30');
  assert.ok(kickoff);
  assert.equal(kickoff.toISOString(), '2026-05-06T08:30:00.000Z');
});

test('combineKickoff defaults a missing time to local midnight', () => {
  const kickoff = combineKickoff('2026-05-06', '');
  assert.ok(kickoff);
  assert.equal(kickoff.toISOString(), '2026-05-05T23:00:00.000Z');
});

test('combineKickoff rejects calendar overflow and malformed input', () => {
  assert.equal(combineKickoff('2026-02-30', '10:00'), null);
  assert.equal(combineKickoff('2026-13-01', '10:00'), null);
  assert.equal(combineKickoff('2026-05-06', '24:00'), null);
  assert.equal(combineKickoff('2026-05-06', 'ten'), null);
  assert.equal(combineKickoff('06/05/2026', '10:00'), null);
  assert.equal(combineKickoff('', '10:00'), null);
});

test('resolveKickoffAt prefers a stored Date', () => {
  const date = new Date('2026-05-06T12:00:00.000Z');
  assert.equal(resolveKickoffAt({ kickoffAt: date, scheduledDate: '2026-05-06', time: '10:00' }), date);
});

test('resolveKickoffAt accepts an ISO string', () => {
  const resolved = resolveKickoffAt({ kickoffAt: '2026-05-06T12:00:00.000Z' });
  assert.ok(resolved);
  assert.equal(resolved.toISOString(), '2026-05-06T12:00:00.000Z');
});

test('resolveKickoffAt accepts a Timestamp-like object', () => {
  const resolved = resolveKickoffAt({ kickoffAt: { toDate: () => new Date('2026-05-06T12:00:00.000Z') } });
  assert.ok(resolved);
  assert.equal(resolved.toISOString(), '2026-05-06T12:00:00.000Z');
});

test('resolveKickoffAt falls back to scheduledDate + time', () => {
  const resolved = resolveKickoffAt({ kickoffAt: null, scheduledDate: '2026-05-06', time: '10:00' });
  assert.ok(resolved);
  assert.equal(resolved.toISOString(), '2026-05-06T09:00:00.000Z');
});

test('resolveKickoffAt returns null when nothing is available', () => {
  assert.equal(resolveKickoffAt({}), null);
  assert.equal(resolveKickoffAt({ kickoffAt: null, scheduledDate: null }), null);
});

test('lineupLockAt subtracts the configured hours', () => {
  const kickoff = new Date('2026-05-06T09:00:00.000Z');
  assert.equal(lineupLockAt(kickoff, 24).toISOString(), '2026-05-05T09:00:00.000Z');
  assert.equal(lineupLockAt(kickoff, 0).toISOString(), '2026-05-06T09:00:00.000Z');
  assert.equal(lineupLockAt(kickoff, -5).toISOString(), '2026-05-06T09:00:00.000Z');
});

test('isLineupLocked is false before the deadline and true at/after it', () => {
  const kickoff = new Date('2026-05-06T09:00:00.000Z');
  const justBefore = new Date('2026-05-05T08:59:59.999Z');
  const atDeadline = new Date('2026-05-05T09:00:00.000Z');
  const after = new Date('2026-05-05T12:00:00.000Z');

  assert.equal(isLineupLocked(kickoff, 24, justBefore), false);
  assert.equal(isLineupLocked(kickoff, 24, atDeadline), true);
  assert.equal(isLineupLocked(kickoff, 24, after), true);
});

test('isLineupLocked fails closed when kickoff is unknown', () => {
  assert.equal(isLineupLocked(null, 24), true);
});
