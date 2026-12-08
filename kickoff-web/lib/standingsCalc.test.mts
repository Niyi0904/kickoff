import test from "node:test";
import assert from "node:assert/strict";
import {
  computePositionMovement,
  computeStandingsTable,
  getNextFixture,
  latestPlayedMatchDay,
} from "./standingsCalc.ts";
import type { MatchLite } from "./teamForm.ts";

const points = { win: 3, draw: 1, loss: 0 };

function match(overrides: Partial<MatchLite> & { id: string }): MatchLite {
  return {
    homeTeamId: "A",
    awayTeamId: "B",
    homeScore: 1,
    awayScore: 0,
    status: "played",
    matchDay: 1,
    order: 0,
    kickoffMs: 1_000,
    deleted: false,
    ...overrides,
  };
}

test("PARITY: all standings use points, goal difference, goals scored and team order", () => {
  const matches = [
    match({ id: "ab", homeTeamId: "A", awayTeamId: "B", homeScore: 2, awayScore: 1 }),
    match({ id: "cd", homeTeamId: "C", awayTeamId: "D", homeScore: 0, awayScore: 0 }),
    match({ id: "ac", homeTeamId: "A", awayTeamId: "C", homeScore: 1, awayScore: 1 }),
  ];
  const rows = computeStandingsTable({ teamIds: ["A", "B", "C", "D"], matches, points, venue: "all" });
  assert.deepEqual(rows.map((row) => row.teamId), ["A", "C", "D", "B"]);
});

test("home plus away equals all for every aggregate", () => {
  const matches = [
    match({ id: "1", homeTeamId: "A", awayTeamId: "B", homeScore: 2, awayScore: 1 }),
    match({ id: "2", homeTeamId: "B", awayTeamId: "A", homeScore: 1, awayScore: 1 }),
  ];
  const all = computeStandingsTable({ teamIds: ["A", "B"], matches, points, venue: "all"});
  const home = computeStandingsTable({ teamIds: ["A", "B"], matches, points, venue: "home"});
  const away = computeStandingsTable({ teamIds: ["A", "B"], matches, points, venue: "away"});
  for (const teamId of ["A", "B"]) {
    const a = all.find((row) => row.teamId === teamId)!;
    const h = home.find((row) => row.teamId === teamId)!;
    const w = away.find((row) => row.teamId === teamId)!;
    for (const key of ["played", "wins", "draws", "losses", "goalsFor", "goalsAgainst", "points"] as const) {
      assert.equal(h[key] + w[key], a[key]);
    }
  }
});

test("home ignores away matches and away ignores home matches", () => {
  const matches = [
    match({ id: "1", homeTeamId: "A", awayTeamId: "B", homeScore: 2, awayScore: 0 }),
    match({ id: "2", homeTeamId: "B", awayTeamId: "A", homeScore: 0, awayScore: 3 }),
  ];
  const home = computeStandingsTable({ teamIds: ["A", "B"], matches, points, venue: "home"});
  const away = computeStandingsTable({ teamIds: ["A", "B"], matches, points, venue: "away"});
  assert.equal(home.find((row) => row.teamId === "A")?.played, 1);
  assert.equal(home.find((row) => row.teamId === "A")?.goalsFor, 2);
  assert.equal(away.find((row) => row.teamId === "A")?.played, 1);
  assert.equal(away.find((row) => row.teamId === "A")?.goalsFor, 3);
});

test("teams with zero matches get rows", () => {
  const rows = computeStandingsTable({ teamIds: ["A", "B"], matches: [], points, venue: "all"});
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.played), [0, 0]);
});

test("latestPlayedMatchDay ignores missing values and no played matches", () => {
  assert.equal(latestPlayedMatchDay([
    match({ id: "missing", matchDay: null }),
    match({ id: "day", matchDay: 34 }),
  ]), 34);
  assert.equal(latestPlayedMatchDay([
    match({ id: "upcoming", status: "upcoming", matchDay: 40 }),
  ]), null);
});

test("position movement covers up, down, stay, new team and one week", () => {
  const matches = [
    match({ id: "1", homeTeamId: "A", awayTeamId: "B", homeScore: 1, awayScore: 0, matchDay: 1 }),
    match({ id: "2", homeTeamId: "C", awayTeamId: "B", homeScore: 1, awayScore: 0, matchDay: 1 }),
    match({ id: "3", homeTeamId: "C", awayTeamId: "B", homeScore: 1, awayScore: 0, matchDay: 2 }),
  ];
  const movement = computePositionMovement({ teamIds: ["A", "B", "C"], matches, points });
  assert.equal(movement.A?.movement, -1);
  assert.equal(movement.B?.movement, 0);
  assert.equal(movement.C?.movement, 1);

  const oneWeek = computePositionMovement({
    teamIds: ["A", "B"],
    matches: [match({ id: "only", matchDay: 1 })],
    points,
  });
  assert.deepEqual(oneWeek, { A: null, B: null });

  const withNewTeam = computePositionMovement({
    teamIds: ["A", "B", "C"],
    matches: [
      match({ id: "before", homeTeamId: "A", awayTeamId: "B", matchDay: 1 }),
      match({ id: "latest", homeTeamId: "C", awayTeamId: "A", matchDay: 2 }),
    ],
    points,
  });
  assert.equal(withNewTeam.C, null);
});

test("position movement works when latest week is partially played", () => {
  const movement = computePositionMovement({
    teamIds: ["A", "B"],
    matches: [
      match({ id: "before", homeTeamId: "A", awayTeamId: "B", matchDay: 1 }),
      match({ id: "latest", homeTeamId: "A", awayTeamId: "B", matchDay: 2, status: "played" }),
      match({ id: "not-played", homeTeamId: "A", awayTeamId: "B", matchDay: 3, status: "upcoming" }),
    ],
    points,
  });
  assert.equal(movement.A?.weekLabel, 2);
});

test("getNextFixture sorts fixtures and ignores deleted or played matches", () => {
  const matches = [
    match({ id: "deleted", status: "upcoming", deleted: true, kickoffMs: 100 }),
    match({ id: "played", status: "played", kickoffMs: 200 }),
    match({ id: "later", status: "upcoming", kickoffMs: 500 }),
    match({ id: "earlier", status: "upcoming", kickoffMs: 300, homeTeamId: "A", awayTeamId: "B" }),
    match({ id: "no-kickoff", status: "upcoming", kickoffMs: null, matchDay: 1, homeTeamId: "A", awayTeamId: "C" }),
  ];
  assert.equal(getNextFixture({ teamId: "A", matches })?.matchId, "earlier");
  assert.equal(getNextFixture({ teamId: "A", matches })?.wasHome, true);

  const noUpcoming = getNextFixture({
    teamId: "A",
    matches: [match({ id: "played", status: "played" })],
  });
  assert.equal(noUpcoming, null);

  const noKickoff = getNextFixture({
    teamId: "A",
    matches: [
      match({ id: "day2", status: "upcoming", kickoffMs: null, matchDay: 2, homeTeamId: "B", awayTeamId: "A" }),
      match({ id: "day1", status: "upcoming", kickoffMs: null, matchDay: 1, homeTeamId: "A", awayTeamId: "C" }),
    ],
  });
  assert.equal(noKickoff?.matchId, "day1");
  assert.equal(noKickoff?.wasHome, true);
});
