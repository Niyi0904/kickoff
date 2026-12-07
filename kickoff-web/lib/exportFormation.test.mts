import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFormationFilename, lineupNoteLabel } from './exportFormation.ts';

test('buildFormationFilename: lowercases, hyphenates and appends png', () => {
  assert.equal(
    buildFormationFilename({ homeName: 'Lagos FC', awayName: 'Abuja United' }),
    'kickoff-lagos-fc-vs-abuja-united-lineups.png',
  );
});

test('buildFormationFilename: removes accents', () => {
  assert.equal(
    buildFormationFilename({ homeName: 'Café Étoile', awayName: 'São Paulo' }),
    'kickoff-cafe-etoile-vs-sao-paulo-lineups.png',
  );
});

test('buildFormationFilename: turns symbols into hyphens and trims them', () => {
  assert.equal(
    buildFormationFilename({ homeName: 'FC Barcelona!!!', awayName: '---' }),
    'kickoff-fc-barcelona-vs-away-lineups.png',
  );
  assert.equal(
    buildFormationFilename({ homeName: '!!!', awayName: '@@@' }),
    'kickoff-home-vs-away-lineups.png',
  );
});

test('buildFormationFilename: caps each name at 24 characters', () => {
  assert.equal(
    buildFormationFilename({
      homeName: 'abcdefghijklmnopqrstuvwxyz',
      awayName: 'ZYXWVUTSRQPONMLKJIHGFEDCBA',
    }),
    'kickoff-abcdefghijklmnopqrstuvwx-vs-zyxwvutsrqponmlkjihgfedc-lineups.png',
  );
});

test('buildFormationFilename: empty names fall back to home and away', () => {
  assert.equal(
    buildFormationFilename({ homeName: '', awayName: '   ' }),
    'kickoff-home-vs-away-lineups.png',
  );
});

test('buildFormationFilename: optional date is normalised', () => {
  assert.equal(
    buildFormationFilename({
      homeName: 'Home',
      awayName: 'Away',
      date: '2026-12-07',
    }),
    'kickoff-home-vs-away-2026-12-07-lineups.png',
  );
});

test('lineupNoteLabel: maps every source', () => {
  assert.equal(lineupNoteLabel('confirmed'), null);
  assert.equal(lineupNoteLabel('pending'), 'Not approved');
  assert.equal(lineupNoteLabel('draft'), 'Not approved');
  assert.equal(lineupNoteLabel('team-current'), 'Default lineup');
  assert.equal(lineupNoteLabel(null), null);
  assert.equal(lineupNoteLabel(undefined), null);
});
