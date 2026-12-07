import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalRequestNote } from './lineupNotes.ts';

const base = {
  teamName: 'Team A',
  homeName: 'Home FC',
  awayName: 'Away FC',
  kickoffText: 'Saturday, 6 December • 5:00 PM',
  matchUrl: 'https://example.com/matches/m1?review=team-a',
};

test('buildApprovalRequestNote includes the team, both sides and the url', () => {
  const note = buildApprovalRequestNote(base);

  assert.match(note, /^Hello/);
  assert.ok(note.includes('Team A'));
  assert.ok(note.includes('Home FC'));
  assert.ok(note.includes('Away FC'));
  assert.ok(note.includes(base.matchUrl));
  assert.ok(note.includes(base.kickoffText));
  assert.ok(!note.includes('undefined'));
});

test('buildApprovalRequestNote omits empty kickoff text cleanly', () => {
  const note = buildApprovalRequestNote({ ...base, kickoffText: '   ' });

  assert.ok(note.includes('Home FC vs Away FC.'));
  assert.ok(note.includes(base.matchUrl));
  assert.ok(!note.includes('undefined'));
  assert.ok(!note.includes('()'));
});
