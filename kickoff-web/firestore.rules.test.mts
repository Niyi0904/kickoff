// firestore.rules.test.mts
// Emulator-backed tests for firestore.rules.
//
// Run with:  npm run test:rules
//
// The `test:rules` script uses `firebase emulators:exec`, which starts the
// Firestore emulator, runs this file, then shuts the emulator down. The
// Firestore emulator requires Java 21+ on PATH (or JAVA_HOME set) because
// firebase-tools 15 rejects older Java runtimes.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

// Any `demo-*` project id keeps the emulator fully offline.
const PROJECT_ID = 'demo-kickoff-rules';

let testEnv: RulesTestEnvironment;

function emulatorAddress(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const separator = raw.lastIndexOf(':');
  return {
    host: raw.slice(0, separator),
    port: Number(raw.slice(separator + 1)),
  };
}

function as(uid: string) {
  return testEnv.authenticatedContext(uid).firestore();
}

function asAnon() {
  return testEnv.unauthenticatedContext().firestore();
}

async function seed(path: string, data: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });
}

const SUSPENSION = {
  playerId: 'p1',
  leagueId: 'league-1',
  triggerMatchId: 'm1',
  reason: 'red_card',
  status: 'active',
  active: true,
  matchesLeft: 1,
};

before(async () => {
  const { host, port } = emulatorAddress();
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules: readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8'),
    },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  // Seed roles with rules disabled so the manager checks have something to
  // read. These documents are written as the emulator admin.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'user_roles/league-manager'), {
      role: 'league_manager',
      teamId: null,
    });
    await setDoc(doc(db, 'user_roles/admin'), { role: 'admin' });
    await setDoc(doc(db, 'user_roles/team-manager'), {
      role: 'team_manager',
      teamId: 'team-a',
      leagueId: 'league-1',
    });
    await setDoc(doc(db, 'user_roles/player'), { role: 'player' });
    await setDoc(doc(db, 'user_roles/no-role'), {});
  });
});

describe('match_lineups: approval state machine', () => {
  const TEAM_A = {
    name: 'Team A',
    formation: '4-3-3',
    lineup: ['p1', 'p2'],
    leagueId: 'league-1',
  };
  const TEAM_B = {
    name: 'Team B',
    formation: '4-3-3',
    lineup: ['p3', 'p4'],
    leagueId: 'league-1',
  };

  const futureKickoff = () =>
    Timestamp.fromDate(new Date(Date.now() + 48 * 60 * 60 * 1000));
  const lockedKickoff = () =>
    Timestamp.fromDate(new Date(Date.now() + 60 * 60 * 1000));

  const draft = (overrides: Record<string, unknown> = {}) => ({
    matchId: 'm1',
    teamId: 'team-a',
    leagueId: 'league-1',
    formation: '4-3-3',
    lineup: ['p1', 'p2'],
    status: 'draft',
    baseFormation: '4-3-3',
    baseLineup: ['p1', 'p2'],
    createdBy: 'team-manager',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    confirmedBy: null,
    confirmedAt: null,
    approvedBy: null,
    approvedAt: null,
    rejectedReason: null,
    ...overrides,
  });

  async function seedMatch(overrides: Record<string, unknown> = {}) {
    await seed('teams/team-a', TEAM_A);
    await seed('teams/team-b', TEAM_B);
    await seed('matches/m1', {
      status: 'upcoming',
      leagueId: 'league-1',
      homeTeamId: 'team-a',
      awayTeamId: 'team-b',
      kickoffAt: futureKickoff(),
      deletedAt: null,
      ...overrides,
    });
  }

  async function seedDraft(overrides: Record<string, unknown> = {}) {
    await seedMatch();
    await seed('match_lineups/m1_team-a', draft(overrides));
  }

  it('allows anonymous reads', async () => {
    await assertSucceeds(getDoc(doc(asAnon(), 'match_lineups/m1_team-a')));
  });

  it('allows authenticated reads', async () => {
    await assertSucceeds(getDoc(doc(as('player'), 'match_lineups/m1_team-a')));
  });

  it('denies anonymous create', async () => {
    await seedMatch();
    await assertFails(
      setDoc(doc(asAnon(), 'match_lineups/m1_team-a'), draft()),
    );
  });

  it('allows league manager create', async () => {
    await seedMatch();
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'match_lineups/m1_team-a'), draft()),
    );
  });

  it('allows legacy admin create', async () => {
    await seedMatch();
    await assertSucceeds(
      setDoc(doc(as('admin'), 'match_lineups/m1_team-a'), draft()),
    );
  });

  it('allows a team manager to create a draft for their own team', async () => {
    await seedMatch();
    await assertSucceeds(
      setDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), draft()),
    );
  });

  it('denies a team manager create for another team', async () => {
    await seedMatch();
    await assertFails(
      setDoc(
        doc(as('team-manager'), 'match_lineups/m1_team-b'),
        draft({ teamId: 'team-b' }),
      ),
    );
  });

  it('denies a team manager create with a mismatched doc id', async () => {
    await seedMatch();
    await assertFails(
      setDoc(doc(as('team-manager'), 'match_lineups/other'), draft()),
    );
  });

  it('denies a team manager create for a match their team is not in', async () => {
    await seed('matches/m2', {
      status: 'upcoming',
      leagueId: 'league-1',
      homeTeamId: 'team-b',
      awayTeamId: 'team-c',
      kickoffAt: futureKickoff(),
      deletedAt: null,
    });
    await assertFails(
      setDoc(
        doc(as('team-manager'), 'match_lineups/m2_team-a'),
        draft({ matchId: 'm2' }),
      ),
    );
  });

  it('denies a team manager update for a match their team is not in', async () => {
    await seed('matches/m2', {
      status: 'upcoming',
      leagueId: 'league-1',
      homeTeamId: 'team-b',
      awayTeamId: 'team-c',
      kickoffAt: futureKickoff(),
      deletedAt: null,
    });
    await seed('match_lineups/m2_team-a', draft({ matchId: 'm2' }));
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m2_team-a'), {
        status: 'draft',
      }),
    );
  });

  it('denies a team manager create that is already pending', async () => {
    await seedMatch();
    await assertFails(
      setDoc(
        doc(as('team-manager'), 'match_lineups/m1_team-a'),
        draft({ status: 'pending' }),
      ),
    );
  });

  it('allows draft -> pending when the lineup changed', async () => {
    await seedDraft();
    await assertSucceeds(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'pending',
        lineup: ['p2', 'p1'],
        submittedBy: 'team-manager',
        submittedAt: serverTimestamp(),
      }),
    );
  });

  it('allows draft -> confirmed when the lineup is identical', async () => {
    await seedDraft();
    await assertSucceeds(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'confirmed',
        submittedBy: 'team-manager',
        submittedAt: serverTimestamp(),
        confirmedBy: 'team-manager',
        confirmedAt: serverTimestamp(),
      }),
    );
  });

  it('denies draft -> confirmed when the lineup changed', async () => {
    await seedDraft();
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'confirmed',
        lineup: ['p2', 'p1'],
        submittedBy: 'team-manager',
        submittedAt: serverTimestamp(),
        confirmedBy: 'team-manager',
        confirmedAt: serverTimestamp(),
      }),
    );
  });

  it('freezes a pending lineup to the team manager', async () => {
    await seedDraft({ status: 'pending' });
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'draft',
      }),
    );
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        formation: '4-4-2',
      }),
    );
  });

  it('denies team managers setting approvedBy or rejectedReason', async () => {
    await seedDraft();
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        approvedBy: 'team-manager',
      }),
    );
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        rejectedReason: 'not allowed',
      }),
    );
  });

  it('denies team manager submit after the lock window', async () => {
    await seedMatch({ kickoffAt: lockedKickoff() });
    await seed('match_lineups/m1_team-a', draft());
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'pending',
        lineup: ['p2', 'p1'],
        submittedBy: 'team-manager',
        submittedAt: serverTimestamp(),
      }),
    );
  });

  it('allows league manager approve after the lock window', async () => {
    await seedMatch({ kickoffAt: lockedKickoff() });
    await seed('match_lineups/m1_team-a', draft());
    await assertSucceeds(
      updateDoc(doc(as('league-manager'), 'match_lineups/m1_team-a'), {
        status: 'confirmed',
        approvedBy: 'league-manager',
        approvedAt: serverTimestamp(),
        confirmedBy: 'league-manager',
        confirmedAt: serverTimestamp(),
        rejectedReason: null,
      }),
    );
  });

  it('league manager approve confirms the lineup and replaces the team lineup', async () => {
    await seedMatch();
    await seed('match_lineups/m1_team-a', draft());

    const db = as('league-manager');
    const batch = writeBatch(db);
    batch.update(doc(db, 'match_lineups/m1_team-a'), {
      status: 'confirmed',
      approvedBy: 'league-manager',
      approvedAt: serverTimestamp(),
      confirmedBy: 'league-manager',
      confirmedAt: serverTimestamp(),
      rejectedReason: null,
    });
    batch.update(doc(db, 'teams/team-a'), {
      formation: '4-4-2',
      lineup: ['p2', 'p1'],
    });
    await assertSucceeds(batch.commit());

    const lineupSnap = await getDoc(doc(db, 'match_lineups/m1_team-a'));
    assert.equal(lineupSnap.data()?.status, 'confirmed');
    const teamSnap = await getDoc(doc(db, 'teams/team-a'));
    assert.equal(teamSnap.data()?.formation, '4-4-2');
    assert.deepEqual(teamSnap.data()?.lineup, ['p2', 'p1']);
  });

  it('a denied write rolls back the whole approve batch', async () => {
    await seedMatch();
    await seed('match_lineups/m1_team-a', draft());

    const db = as('league-manager');
    const batch = writeBatch(db);
    batch.update(doc(db, 'match_lineups/m1_team-a'), {
      status: 'confirmed',
      approvedBy: 'league-manager',
      approvedAt: serverTimestamp(),
      confirmedBy: 'league-manager',
      confirmedAt: serverTimestamp(),
      rejectedReason: null,
    });
    batch.update(doc(db, 'teams/team-a'), {
      formation: '4-4-2',
      lineup: ['p2', 'p1'],
    });
    // Catch-all collection: this write is denied, so the batch must not commit.
    batch.set(doc(db, 'unknown/denied'), { ok: true });

    await assertFails(batch.commit());

    const lineupSnap = await getDoc(doc(db, 'match_lineups/m1_team-a'));
    assert.equal(lineupSnap.data()?.status, 'draft');
    const teamSnap = await getDoc(doc(db, 'teams/team-a'));
    assert.equal(teamSnap.data()?.formation, '4-3-3');
    assert.deepEqual(teamSnap.data()?.lineup, ['p1', 'p2']);
  });

  it('allows confirmed -> draft when the team manager edits', async () => {
    await seedDraft({
      status: 'confirmed',
      confirmedBy: 'team-manager',
      confirmedAt: Timestamp.now(),
    });
    await assertSucceeds(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        status: 'draft',
      }),
    );
  });

  it('denies a team manager updating another team lineup', async () => {
    await seedMatch();
    await seed('match_lineups/m1_team-b', draft({ teamId: 'team-b' }));
    await assertFails(
      updateDoc(doc(as('team-manager'), 'match_lineups/m1_team-b'), {
        status: 'draft',
      }),
    );
  });

  it('denies league manager delete of an existing lineup', async () => {
    await seedDraft();
    await assertFails(
      deleteDoc(doc(as('league-manager'), 'match_lineups/m1_team-a')),
    );
  });
});

describe('suspensions: authenticated read, league-manager write', () => {
  it('denies anonymous reads', async () => {
    await assertFails(getDoc(doc(asAnon(), 'suspensions/s1')));
  });

  it('allows authenticated reads', async () => {
    await assertSucceeds(getDoc(doc(as('player'), 'suspensions/s1')));
  });

  it('denies anonymous create', async () => {
    await assertFails(setDoc(doc(asAnon(), 'suspensions/s1'), SUSPENSION));
  });

  it('denies player create', async () => {
    await assertFails(setDoc(doc(as('player'), 'suspensions/s1'), SUSPENSION));
  });

  it('denies team manager create', async () => {
    await assertFails(
      setDoc(doc(as('team-manager'), 'suspensions/s1'), SUSPENSION),
    );
  });

  it('denies an authenticated user with no role document', async () => {
    await assertFails(
      setDoc(doc(as('no-role'), 'suspensions/s1'), SUSPENSION),
    );
  });

  it('allows league manager create', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'suspensions/s1'), SUSPENSION),
    );
  });

  it('allows legacy admin create', async () => {
    await assertSucceeds(setDoc(doc(as('admin'), 'suspensions/s1'), SUSPENSION));
  });

  it('allows league manager update', async () => {
    await seed('suspensions/s1', SUSPENSION);
    await assertSucceeds(
      updateDoc(doc(as('league-manager'), 'suspensions/s1'), {
        active: false,
        status: 'overridden',
      }),
    );
  });

  it('denies team manager update', async () => {
    await seed('suspensions/s1', SUSPENSION);
    await assertFails(
      updateDoc(doc(as('team-manager'), 'suspensions/s1'), { active: false }),
    );
  });

  it('allows league manager delete', async () => {
    await seed('suspensions/s1', SUSPENSION);
    await assertSucceeds(
      deleteDoc(doc(as('league-manager'), 'suspensions/s1')),
    );
  });
});

describe('matches: team managers stay read-only', () => {
  const MATCH = {
    matchDay: 1,
    status: 'upcoming',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
    leagueId: 'league-1',
  };

  it('denies team manager writes', async () => {
    await assertFails(setDoc(doc(as('team-manager'), 'matches/m1'), MATCH));
  });

  it('allows league manager writes', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'matches/m1'), MATCH),
    );
  });
});

describe('match event collections: league-manager only', () => {
  it('denies team manager red-card writes', async () => {
    await assertFails(
      setDoc(doc(as('team-manager'), 'red_cards/r1'), {
        playerId: 'p1',
        matchId: 'm1',
      }),
    );
  });

  it('allows league manager red-card writes', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'red_cards/r1'), {
        playerId: 'p1',
        matchId: 'm1',
      }),
    );
  });
});

describe('settings: public read, league-manager write', () => {
  it('allows anonymous reads', async () => {
    await assertSucceeds(getDoc(doc(asAnon(), 'settings/league')));
  });

  it('denies team manager writes', async () => {
    await assertFails(
      setDoc(doc(as('team-manager'), 'settings/league'), {
        yellowsPerBan: 3,
      }),
    );
  });

  it('allows league manager writes', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'settings/league'), {
        yellowsPerBan: 3,
      }),
    );
  });
});

describe('seasons: public read, league-scoped league-manager write', () => {
  const SEASON = {
    leagueId: 'league-1',
    name: '2026/27',
    status: 'active',
    startDate: '2026-01-01',
    endDate: null,
    createdAt: Timestamp.now(),
    createdBy: 'league-manager-1',
    closedAt: null,
    closedBy: null,
  };

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'user_roles/league-manager-1'), {
        role: 'league_manager',
        leagueId: 'league-1',
      });
      await setDoc(doc(db, 'user_roles/league-manager-2'), {
        role: 'league_manager',
        leagueId: 'league-2',
      });
    });
  });

  it('allows anonymous and authenticated reads', async () => {
    await seed('seasons/s1', SEASON);
    await assertSucceeds(getDoc(doc(asAnon(), 'seasons/s1')));
    await assertSucceeds(getDoc(doc(as('player'), 'seasons/s1')));
  });

  it('denies anonymous, player and team manager create', async () => {
    await assertFails(setDoc(doc(asAnon(), 'seasons/s1'), SEASON));
    await assertFails(setDoc(doc(as('player'), 'seasons/s1'), SEASON));
    await assertFails(setDoc(doc(as('team-manager'), 'seasons/s1'), SEASON));
  });

  it('allows a league manager to create a season in their own league', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager-1'), 'seasons/s1'), SEASON),
    );
  });

  it('denies a league manager creating a season for another league', async () => {
    await assertFails(
      setDoc(doc(as('league-manager-2'), 'seasons/s1'), SEASON),
    );
  });

  it('denies invalid status and unknown fields', async () => {
    await assertFails(
      setDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        ...SEASON,
        status: 'paused',
      }),
    );
    await assertFails(
      setDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        ...SEASON,
        extraField: true,
      }),
    );
  });

  it('allows closing a season in the same league', async () => {
    await seed('seasons/s1', SEASON);
    await assertSucceeds(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        status: 'closed',
        closedAt: Timestamp.now(),
        closedBy: 'league-manager-1',
      }),
    );
  });

  it('allows a league manager to freeze a summary while closing', async () => {
    await seed('seasons/s1', SEASON);
    await assertSucceeds(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        status: 'closed',
        closedAt: Timestamp.now(),
        closedBy: 'league-manager-1',
        summary: {
          matches: 10,
          playedMatches: 9,
          goals: 24,
          champion: {
            teamId: 'team-a',
            teamName: 'Team A',
            points: 21,
            played: 9,
            goalDifference: 8,
          },
        },
      }),
    );
  });

  it('denies a non-map summary', async () => {
    await seed('seasons/s1', SEASON);
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        summary: 'not-a-summary',
      }),
    );
  });

  it('denies reopening a closed season', async () => {
    await seed('seasons/s1', { ...SEASON, status: 'closed' });
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        status: 'active',
      }),
    );
  });

  it('allows renaming an active season', async () => {
    await seed('seasons/s1', SEASON);
    await assertSucceeds(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), { name: 'Renamed' }),
    );
  });

  it('denies renaming a closed season', async () => {
    await seed('seasons/s1', { ...SEASON, status: 'closed' });
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), { name: 'Renamed' }),
    );
  });

  it('denies changing startDate, createdAt or createdBy', async () => {
    await seed('seasons/s1', SEASON);
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        startDate: '2025-01-01',
      }),
    );
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        createdAt: Timestamp.now(),
      }),
    );
    await assertFails(
      updateDoc(doc(as('league-manager-1'), 'seasons/s1'), {
        createdBy: 'someone-else',
      }),
    );
  });

  it('denies updates from another league, and denies delete to everyone', async () => {
    await seed('seasons/s1', SEASON);
    await assertFails(
      updateDoc(doc(as('league-manager-2'), 'seasons/s1'), {
        status: 'closed',
      }),
    );
    await assertFails(deleteDoc(doc(as('league-manager-1'), 'seasons/s1')));
    await assertFails(deleteDoc(doc(as('admin'), 'seasons/s1')));
  });

  it('accepts seasonId on season-scoped collection writes', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'red_cards/r1'), {
        playerId: 'p1',
        matchId: 'm1',
        seasonId: 's1',
      }),
    );
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'matches/m1'), {
        leagueId: 'league-1',
        seasonId: 's1',
        status: 'upcoming',
      }),
    );
  });

  it('accepts seasonId on a team-manager lineup write', async () => {
    await seed('teams/team-a', {
      name: 'Team A',
      formation: '4-3-3',
      lineup: ['p1', 'p2'],
      leagueId: 'league-1',
    });
    await seed('teams/team-b', {
      name: 'Team B',
      formation: '4-3-3',
      lineup: ['p3', 'p4'],
      leagueId: 'league-1',
    });
    await seed('matches/m1', {
      status: 'upcoming',
      leagueId: 'league-1',
      homeTeamId: 'team-a',
      awayTeamId: 'team-b',
      kickoffAt: Timestamp.fromDate(
        new Date(Date.now() + 48 * 60 * 60 * 1000),
      ),
      deletedAt: null,
    });
    await assertSucceeds(
      setDoc(doc(as('team-manager'), 'match_lineups/m1_team-a'), {
        matchId: 'm1',
        teamId: 'team-a',
        leagueId: 'league-1',
        formation: '4-3-3',
        lineup: ['p1', 'p2'],
        status: 'draft',
        baseFormation: '4-3-3',
        baseLineup: ['p1', 'p2'],
        createdBy: 'team-manager',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        confirmedBy: null,
        confirmedAt: null,
        approvedBy: null,
        approvedAt: null,
        rejectedReason: null,
        seasonId: 's1',
      }),
    );
  });
});

describe('transfers: authenticated read, league-manager write', () => {
  const TRANSFER = {
    playerId: 'p1',
    fromTeamId: 'team-a',
    toTeamId: 'team-b',
    transferredAt: 0,
  };

  it('denies anonymous reads', async () => {
    await assertFails(getDoc(doc(asAnon(), 'transfers/t1')));
  });

  it('allows authenticated reads', async () => {
    await assertSucceeds(getDoc(doc(as('player'), 'transfers/t1')));
  });

  it('denies team manager writes', async () => {
    await assertFails(setDoc(doc(as('team-manager'), 'transfers/t1'), TRANSFER));
  });

  it('allows league manager writes', async () => {
    await assertSucceeds(
      setDoc(doc(as('league-manager'), 'transfers/t1'), TRANSFER),
    );
  });
});
