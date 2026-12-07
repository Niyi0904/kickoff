import test from "node:test";
import assert from "node:assert/strict";
import {
  compareChronological,
  formSummary,
  getHeadToHead,
  getTeamForm,
  isBefore,
  toMatchLite,
  type MatchLite,
} from "./teamForm.ts";

const JAN_1 = Date.UTC(2026, 0, 1);

function makeMatch(overrides: Partial<MatchLite> & { id: string }): MatchLite {
  return {
    homeTeamId: "A",
    awayTeamId: "B",
    homeScore: 1,
    awayScore: 0,
    status: "played",
    matchDay: 1,
    order: 0,
    kickoffMs: JAN_1,
    deleted: false,
    ...overrides,
  };
}

function currentMatch(overrides: Partial<MatchLite> = {}): MatchLite {
  return makeMatch({
    id: "current",
    status: "upcoming",
    homeScore: null,
    awayScore: null,
    matchDay: 10,
    kickoffMs: JAN_1 + 100 * 86_400_000,
    ...overrides,
  });
}

test("getTeamForm decides W, D and L for home and away teams", () => {
  const current = currentMatch();
  const form = getTeamForm({
    teamId: "A",
    currentMatch: current,
    allMatches: [
      makeMatch({
        id: "home-win",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 2,
        awayScore: 1,
        kickoffMs: JAN_1 + 1_000,
      }),
      makeMatch({
        id: "away-loss",
        homeTeamId: "B",
        awayTeamId: "A",
        homeScore: 3,
        awayScore: 0,
        kickoffMs: JAN_1 + 2_000,
      }),
      makeMatch({
        id: "home-draw",
        homeTeamId: "A",
        awayTeamId: "C",
        homeScore: 1,
        awayScore: 1,
        kickoffMs: JAN_1 + 3_000,
      }),
    ],
  });

  assert.deepEqual(
    form.map((entry) => entry.result),
    ["W", "L", "D"],
  );
  assert.deepEqual(
    form.map((entry) => [entry.goalsFor, entry.goalsAgainst, entry.wasHome]),
    [
      [2, 1, true],
      [0, 3, false],
      [1, 1, true],
    ],
  );
});

test("getTeamForm keeps the latest five of seven in oldest-to-newest order", () => {
  const current = currentMatch();
  const allMatches = Array.from({ length: 7 }, (_, index) =>
    makeMatch({
      id: `m${index + 1}`,
      kickoffMs: JAN_1 + (index + 1) * 1_000,
      matchDay: index + 1,
    }),
  );

  const form = getTeamForm({ teamId: "A", currentMatch: current, allMatches });

  assert.deepEqual(
    form.map((entry) => entry.matchId),
    ["m3", "m4", "m5", "m6", "m7"],
  );
});

test("getTeamForm excludes the current match and later results", () => {
  const current = currentMatch({ id: "current", kickoffMs: JAN_1 + 10_000 });
  const form = getTeamForm({
    teamId: "A",
    currentMatch: current,
    allMatches: [
      makeMatch({ id: "before", kickoffMs: JAN_1 + 1_000 }),
      makeMatch({
        id: "current",
        status: "played",
        kickoffMs: JAN_1 + 10_000,
      }),
      makeMatch({ id: "later", kickoffMs: JAN_1 + 20_000 }),
    ],
  });

  assert.deepEqual(
    form.map((entry) => entry.matchId),
    ["before"],
  );
});

test("getTeamForm ignores deleted, unplayed and unscored matches", () => {
  const current = currentMatch();
  const form = getTeamForm({
    teamId: "A",
    currentMatch: current,
    allMatches: [
      makeMatch({ id: "deleted", deleted: true, kickoffMs: JAN_1 + 1_000 }),
      makeMatch({ id: "upcoming", status: "upcoming", kickoffMs: JAN_1 + 2_000 }),
      makeMatch({
        id: "no-score",
        homeScore: null,
        awayScore: null,
        kickoffMs: JAN_1 + 3_000,
      }),
      makeMatch({ id: "valid", kickoffMs: JAN_1 + 4_000 }),
    ],
  });

  assert.deepEqual(
    form.map((entry) => entry.matchId),
    ["valid"],
  );
});

test("matches without kickoffMs order by matchDay and use matchDay for isBefore", () => {
  const current = currentMatch({ kickoffMs: null, matchDay: 5 });
  const allMatches = [
    makeMatch({ id: "day3", kickoffMs: null, matchDay: 3, order: 2 }),
    makeMatch({ id: "day2", kickoffMs: null, matchDay: 2, order: 9 }),
    makeMatch({ id: "day4", kickoffMs: null, matchDay: 4, order: 1 }),
    makeMatch({ id: "day6", kickoffMs: null, matchDay: 6, order: 0 }),
  ];

  const form = getTeamForm({ teamId: "A", currentMatch: current, allMatches });

  assert.deepEqual(
    form.map((entry) => entry.matchId),
    ["day2", "day3", "day4"],
  );
  assert.equal(isBefore(allMatches[0], current), true);
  assert.equal(isBefore(allMatches[3], current), false);
});

test("isBefore never guesses when the current match has no usable date", () => {
  const current = currentMatch({ id: "current", kickoffMs: null, matchDay: null });
  const candidate = makeMatch({ id: "candidate", kickoffMs: null, matchDay: 1 });

  assert.equal(isBefore(candidate, current), false);
  assert.deepEqual(
    getTeamForm({
      teamId: "A",
      currentMatch: current,
      allMatches: [candidate],
    }),
    [],
  );
});

test("compareChronological falls back from kickoffMs to matchDay, order and id", () => {
  const ordered = [
    makeMatch({ id: "b", kickoffMs: null, matchDay: 2, order: 1 }),
    makeMatch({ id: "a", kickoffMs: null, matchDay: 2, order: 1 }),
    makeMatch({ id: "c", kickoffMs: null, matchDay: 2, order: 0 }),
    makeMatch({ id: "d", kickoffMs: null, matchDay: 1, order: 0 }),
  ].sort(compareChronological);

  assert.deepEqual(
    ordered.map((match) => match.id),
    ["d", "c", "a", "b"],
  );
});

test("getHeadToHead totals from team A's point of view", () => {
  const current = currentMatch();
  const headToHead = getHeadToHead({
    teamAId: "A",
    teamBId: "B",
    currentMatch: current,
    allMatches: [
      makeMatch({
        id: "a-home-win",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 2,
        awayScore: 1,
        kickoffMs: JAN_1 + 1_000,
      }),
      makeMatch({
        id: "b-home-win",
        homeTeamId: "B",
        awayTeamId: "A",
        homeScore: 3,
        awayScore: 0,
        kickoffMs: JAN_1 + 2_000,
      }),
      makeMatch({
        id: "a-home-draw",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 1,
        awayScore: 1,
        kickoffMs: JAN_1 + 3_000,
      }),
    ],
  });

  assert.equal(headToHead.played, 3);
  assert.equal(headToHead.teamAWins, 1);
  assert.equal(headToHead.draws, 1);
  assert.equal(headToHead.teamBWins, 1);
  assert.equal(headToHead.teamAGoals, 3);
  assert.equal(headToHead.teamBGoals, 5);
  assert.deepEqual(
    headToHead.meetings.map((meeting) => [
      meeting.matchId,
      meeting.teamAGoals,
      meeting.teamBGoals,
      meeting.teamAWasHome,
    ]),
    [
      ["a-home-draw", 1, 1, true],
      ["b-home-win", 0, 3, false],
      ["a-home-win", 2, 1, true],
    ],
  );
});

test("getHeadToHead totals from the other viewpoint and honours hosts", () => {
  const current = currentMatch();
  const matches = [
    makeMatch({
      id: "a-home-win",
      homeTeamId: "A",
      awayTeamId: "B",
      homeScore: 2,
      awayScore: 1,
      kickoffMs: JAN_1 + 1_000,
    }),
    makeMatch({
      id: "b-home-win",
      homeTeamId: "B",
      awayTeamId: "A",
      homeScore: 3,
      awayScore: 0,
      kickoffMs: JAN_1 + 2_000,
    }),
    makeMatch({
      id: "a-home-draw",
      homeTeamId: "A",
      awayTeamId: "B",
      homeScore: 1,
      awayScore: 1,
      kickoffMs: JAN_1 + 3_000,
    }),
  ];

  const headToHead = getHeadToHead({
    teamAId: "B",
    teamBId: "A",
    currentMatch: current,
    allMatches: matches,
  });

  assert.equal(headToHead.played, 3);
  assert.equal(headToHead.teamAWins, 1);
  assert.equal(headToHead.draws, 1);
  assert.equal(headToHead.teamBWins, 1);
  assert.equal(headToHead.teamAGoals, 5);
  assert.equal(headToHead.teamBGoals, 3);
  assert.deepEqual(
    headToHead.meetings.map((meeting) => [
      meeting.matchId,
      meeting.teamAGoals,
      meeting.teamBGoals,
      meeting.teamAWasHome,
    ]),
    [
      ["a-home-draw", 1, 1, false],
      ["b-home-win", 3, 0, true],
      ["a-home-win", 1, 2, false],
    ],
  );
});

test("getHeadToHead returns zero totals when the teams have never met", () => {
  const headToHead = getHeadToHead({
    teamAId: "A",
    teamBId: "B",
    currentMatch: currentMatch(),
    allMatches: [
      makeMatch({
        id: "other",
        homeTeamId: "A",
        awayTeamId: "C",
        homeScore: 1,
        awayScore: 0,
      }),
    ],
  });

  assert.deepEqual(headToHead, {
    played: 0,
    teamAWins: 0,
    draws: 0,
    teamBWins: 0,
    teamAGoals: 0,
    teamBGoals: 0,
    meetings: [],
  });
});

test("getTeamForm limit zero returns no entries", () => {
  const form = getTeamForm({
    teamId: "A",
    currentMatch: currentMatch(),
    allMatches: [makeMatch({ id: "one" })],
    limit: 0,
  });

  assert.deepEqual(form, []);
});

test("formSummary counts wins, draws and losses", () => {
  const summary = formSummary([
    { matchId: "1", result: "W", goalsFor: 2, goalsAgainst: 1, opponentId: "B", wasHome: true },
    { matchId: "2", result: "D", goalsFor: 1, goalsAgainst: 1, opponentId: "B", wasHome: false },
    { matchId: "3", result: "L", goalsFor: 0, goalsAgainst: 3, opponentId: "B", wasHome: true },
    { matchId: "4", result: "W", goalsFor: 4, goalsAgainst: 0, opponentId: "B", wasHome: false },
  ]);

  assert.deepEqual(summary, { w: 2, d: 1, l: 1 });
});

test("toMatchLite normalises scores, dates and deletion", () => {
  const lite = toMatchLite({
    id: "legacy",
    homeTeamId: "A",
    awayTeamId: "B",
    homeScore: Number.NaN,
    awayScore: 2,
    status: "played",
    matchDay: 3,
    order: 2,
    scheduledDate: "2026-12-12",
    time: "15:00",
    deletedAt: "2026-12-01T00:00:00Z",
  });

  assert.equal(lite.homeScore, null);
  assert.equal(lite.awayScore, 2);
  assert.equal(lite.matchDay, 3);
  assert.equal(lite.order, 2);
  assert.equal(lite.deleted, true);
  assert.equal(new Date(lite.kickoffMs ?? 0).toISOString(), "2026-12-12T14:00:00.000Z");
});

test("toMatchLite prefers kickoffAt over the legacy date", () => {
  const kickoff = new Date("2026-06-01T12:00:00.000Z");
  const lite = toMatchLite({
    id: "modern",
    homeTeamId: "A",
    awayTeamId: "B",
    homeScore: 1,
    awayScore: 0,
    status: "played",
    kickoffAt: kickoff,
    scheduledDate: "2020-01-01",
    time: "00:00",
  });

  assert.equal(lite.kickoffMs, kickoff.getTime());
  assert.equal(lite.deleted, false);
});
