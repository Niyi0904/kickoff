import test from "node:test";
import assert from "node:assert/strict";
import {
  compareChronological,
  formSummary,
  getAllHeadToHead,
  getHeadToHead,
  getLatestForm,
  getOpponentRecords,
  getTeamForm,
  isCountablePlayed,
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

test("getLatestForm returns the latest five valid results oldest to newest", () => {
  const allMatches = [
    makeMatch({ id: "old", kickoffMs: JAN_1 + 1_000 }),
    makeMatch({ id: "deleted", deleted: true, kickoffMs: JAN_1 + 2_000 }),
    makeMatch({ id: "upcoming", status: "upcoming", kickoffMs: JAN_1 + 3_000 }),
    makeMatch({
      id: "unscored",
      homeScore: null,
      awayScore: null,
      kickoffMs: JAN_1 + 4_000,
    }),
    makeMatch({ id: "other-team", homeTeamId: "C", awayTeamId: "D", kickoffMs: JAN_1 + 5_000 }),
    makeMatch({
      id: "latest-win",
      homeTeamId: "B",
      awayTeamId: "A",
      homeScore: 0,
      awayScore: 4,
      kickoffMs: JAN_1 + 6_000,
    }),
    makeMatch({ id: "m1", kickoffMs: JAN_1 + 7_000 }),
    makeMatch({ id: "m2", kickoffMs: JAN_1 + 8_000 }),
    makeMatch({ id: "m3", kickoffMs: JAN_1 + 9_000 }),
    makeMatch({ id: "m4", kickoffMs: JAN_1 + 10_000 }),
  ];

  const form = getLatestForm({ teamId: "A", allMatches });

  assert.deepEqual(
    form.map((entry) => entry.matchId),
    ["latest-win", "m1", "m2", "m3", "m4"],
  );
  assert.deepEqual(
    form.map((entry) => entry.result),
    ["W", "W", "W", "W", "W"],
  );
  assert.equal(form[0].goalsFor, 4);
  assert.equal(form[0].wasHome, false);
});

test("getLatestForm honours the limit and returns no entries without matches", () => {
  const allMatches = Array.from({ length: 6 }, (_, index) =>
    makeMatch({ id: `m${index + 1}`, kickoffMs: JAN_1 + (index + 1) * 1_000 }),
  );

  assert.deepEqual(
    getLatestForm({ teamId: "A", allMatches, limit: 2 }).map(
      (entry) => entry.matchId,
    ),
    ["m5", "m6"],
  );
  assert.deepEqual(
    getLatestForm({ teamId: "A", allMatches, limit: 0 }),
    [],
  );
  assert.deepEqual(getLatestForm({ teamId: "missing", allMatches }), []);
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

test("isCountablePlayed matches the existing eligibility rules", () => {
  assert.equal(isCountablePlayed(makeMatch({ id: "valid" })), true);
  assert.equal(isCountablePlayed(makeMatch({ id: "deleted", deleted: true })), false);
  assert.equal(isCountablePlayed(makeMatch({ id: "upcoming", status: "upcoming" })), false);
  assert.equal(isCountablePlayed(makeMatch({ id: "unscored", homeScore: null })), false);
});

test("getAllHeadToHead includes meetings beyond a current match cutoff", () => {
  const allMatches = [
    makeMatch({ id: "before", kickoffMs: JAN_1 + 1_000 }),
    makeMatch({ id: "current", kickoffMs: JAN_1 + 2_000, status: "played" }),
    makeMatch({ id: "after", kickoffMs: JAN_1 + 3_000 }),
  ];
  const current = currentMatch({ id: "current", kickoffMs: JAN_1 + 2_000 });

  assert.equal(
    getHeadToHead({
      teamAId: "A",
      teamBId: "B",
      currentMatch: current,
      allMatches,
    }).played,
    1,
  );
  const all = getAllHeadToHead({ teamAId: "A", teamBId: "B", allMatches });
  assert.equal(all.played, 3);
  assert.deepEqual(
    all.meetings.map((meeting) => meeting.matchId),
    ["after", "current", "before"],
  );
});

test("getAllHeadToHead totals and meetings use team A's viewpoint across hosts", () => {
  const all = getAllHeadToHead({
    teamAId: "A",
    teamBId: "B",
    allMatches: [
      makeMatch({
        id: "a-home-win",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 4,
        awayScore: 1,
        kickoffMs: JAN_1 + 1_000,
      }),
      makeMatch({
        id: "b-home-win",
        homeTeamId: "B",
        awayTeamId: "A",
        homeScore: 3,
        awayScore: 2,
        kickoffMs: JAN_1 + 2_000,
      }),
      makeMatch({
        id: "draw",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 0,
        awayScore: 0,
        kickoffMs: JAN_1 + 3_000,
      }),
    ],
  });

  assert.deepEqual(
    [
      all.played,
      all.teamAWins,
      all.draws,
      all.teamBWins,
      all.teamAGoals,
      all.teamBGoals,
    ],
    [3, 1, 1, 1, 6, 4],
  );
  const reversed = getAllHeadToHead({
    teamAId: "B",
    teamBId: "A",
    allMatches: [
      makeMatch({
        id: "a-home-win",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 4,
        awayScore: 1,
        kickoffMs: JAN_1 + 1_000,
      }),
      makeMatch({
        id: "b-home-win",
        homeTeamId: "B",
        awayTeamId: "A",
        homeScore: 3,
        awayScore: 2,
        kickoffMs: JAN_1 + 2_000,
      }),
    ],
  });
  assert.deepEqual(
    [
      reversed.teamAWins,
      reversed.draws,
      reversed.teamBWins,
      reversed.teamAGoals,
      reversed.teamBGoals,
    ],
    [1, 0, 1, 4, 6],
  );
  assert.deepEqual(
    reversed.meetings.map((meeting) => [
      meeting.teamAGoals,
      meeting.teamBGoals,
      meeting.teamAWasHome,
    ]),
    [
      [3, 2, true],
      [1, 4, false],
    ],
  );
});

test("getAllHeadToHead returns empty for identical teams and ignores invalid matches", () => {
  const allMatches = [
    makeMatch({ id: "deleted", deleted: true }),
    makeMatch({ id: "upcoming", status: "upcoming" }),
    makeMatch({ id: "unscored", awayScore: null }),
    makeMatch({ id: "valid" }),
  ];
  assert.deepEqual(
    getAllHeadToHead({ teamAId: "A", teamBId: "A", allMatches }),
    {
      played: 0,
      teamAWins: 0,
      draws: 0,
      teamBWins: 0,
      teamAGoals: 0,
      teamBGoals: 0,
      meetings: [],
    },
  );
  assert.deepEqual(
    getAllHeadToHead({ teamAId: "A", teamBId: "B", allMatches }).meetings.map(
      (meeting) => meeting.matchId,
    ),
    ["valid"],
  );
});

test("getAllHeadToHead sorts missing kickoff times by matchDay", () => {
  const all = getAllHeadToHead({
    teamAId: "A",
    teamBId: "B",
    allMatches: [
      makeMatch({ id: "day3", kickoffMs: null, matchDay: 3 }),
      makeMatch({ id: "day1", kickoffMs: null, matchDay: 1 }),
      makeMatch({ id: "day2", kickoffMs: null, matchDay: 2 }),
    ],
  });
  assert.deepEqual(
    all.meetings.map((meeting) => meeting.matchId),
    ["day3", "day2", "day1"],
  );
});

test("getOpponentRecords aggregates records and sorts by played then opponent id", () => {
  const records = getOpponentRecords({
    teamId: "A",
    allMatches: [
      makeMatch({
        id: "b-win",
        homeTeamId: "A",
        awayTeamId: "B",
        homeScore: 2,
        awayScore: 0,
        kickoffMs: JAN_1 + 1_000,
      }),
      makeMatch({
        id: "c-draw",
        homeTeamId: "C",
        awayTeamId: "A",
        homeScore: 1,
        awayScore: 1,
        kickoffMs: JAN_1 + 2_000,
      }),
      makeMatch({
        id: "b-loss",
        homeTeamId: "B",
        awayTeamId: "A",
        homeScore: 3,
        awayScore: 1,
        kickoffMs: JAN_1 + 3_000,
      }),
      makeMatch({
        id: "c-win",
        homeTeamId: "A",
        awayTeamId: "C",
        homeScore: 4,
        awayScore: 2,
        kickoffMs: JAN_1 + 4_000,
      }),
      makeMatch({ id: "ignored", homeTeamId: "A", awayTeamId: "D", deleted: true }),
    ],
  });

  assert.deepEqual(
    records.map((record) => [record.opponentId, record.played]),
    [["B", 2], ["C", 2]],
  );
  const byOpponent = new Map(records.map((record) => [record.opponentId, record]));
  assert.deepEqual(byOpponent.get("B"), {
    opponentId: "B",
    played: 2,
    wins: 1,
    draws: 0,
    losses: 1,
    goalsFor: 3,
    goalsAgainst: 3,
    lastResult: "L",
    lastMeetingMs: JAN_1 + 3_000,
  });
  assert.deepEqual(byOpponent.get("C"), {
    opponentId: "C",
    played: 2,
    wins: 1,
    draws: 1,
    losses: 0,
    goalsFor: 5,
    goalsAgainst: 3,
    lastResult: "W",
    lastMeetingMs: JAN_1 + 4_000,
  });
  for (const record of records) {
    assert.equal(record.wins + record.draws + record.losses, record.played);
  }
});

test("getOpponentRecords returns no records for a team with no matches", () => {
  assert.deepEqual(getOpponentRecords({ teamId: "missing", allMatches: [] }), []);
});

test("getLatestForm filters home and away venues", () => {
  const allMatches = [
    makeMatch({ id: "home", homeTeamId: "A", awayTeamId: "B", kickoffMs: JAN_1 + 1_000 }),
    makeMatch({ id: "away", homeTeamId: "B", awayTeamId: "A", kickoffMs: JAN_1 + 2_000 }),
  ];
  assert.deepEqual(
    getLatestForm({ teamId: "A", allMatches, venue: "home" }).map((entry) => entry.matchId),
    ["home"],
  );
  assert.deepEqual(
    getLatestForm({ teamId: "A", allMatches, venue: "away" }).map((entry) => entry.matchId),
    ["away"],
  );
});
