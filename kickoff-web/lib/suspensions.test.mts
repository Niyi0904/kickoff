// lib/suspensions.test.mts
// Run with: npm test  (node --test, built-in TypeScript type stripping)

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSuspensions,
  deriveBans,
  diffSuspensions,
  clubAtMatch,
  derivedSuspensionId,
  existingSuspensionKey,
  suspensionBelongsToLeague,
} from "./suspensionEngine.ts";
import type {
  CardEvent,
  MatchEvent,
  ClubStint,
  DeriveInput,
} from "./suspensionEngine.ts";

const LEAGUE = "league-1";

function match(
  id: string,
  matchDay: number,
  opts: Partial<MatchEvent> = {},
): MatchEvent {
  return {
    id,
    leagueId: LEAGUE,
    matchDay,
    kickoffAt: Date.UTC(2026, 0, matchDay, 18, 0),
    status: "played",
    homeTeamId: "team-a",
    awayTeamId: `team-${matchDay}`,
    ...opts,
  };
}

function yellow(
  id: string,
  playerId: string,
  matchId: string,
  opts: Partial<CardEvent> = {},
): CardEvent {
  return { id, playerId, matchId, teamId: "team-a", ...opts };
}

function red(
  id: string,
  playerId: string,
  matchId: string,
  opts: Partial<CardEvent> = {},
): CardEvent {
  return { id, playerId, matchId, teamId: "team-a", ...opts };
}

function input(
  matches: MatchEvent[],
  yellows: CardEvent[] = [],
  reds: CardEvent[] = [],
  overrides: Partial<DeriveInput> = {},
): DeriveInput {
  return {
    playerId: "p1",
    leagueId: LEAGUE,
    matches,
    yellowCards: yellows,
    redCards: reds,
    currentTeamId: "team-a",
    ...overrides,
  };
}

test("red card creates a one-match ban served by the next played match", () => {
  const result = buildSuspensions(
    input([match("m1", 1), match("m2", 2)], [], [red("r1", "p1", "m1")]),
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].reason, "red_card");
  assert.equal(result[0].matchesBanned, 1);
  assert.equal(result[0].matchesServed, 1);
  assert.deepEqual(result[0].servedMatchIds, ["m2"]);
  assert.equal(result[0].active, false);
  assert.equal(result[0].status, "served");
});

test("the trigger match itself never serves the ban", () => {
  const result = buildSuspensions(
    input([match("m1", 1)], [], [red("r1", "p1", "m1")]),
  );
  assert.equal(result[0].matchesServed, 0);
  assert.equal(result[0].active, true);
});

test("upcoming / live matches do not serve a ban", () => {
  const result = buildSuspensions(
    input(
      [
        match("m1", 1),
        match("m2", 2, { status: "upcoming" }),
        match("m3", 3, { status: "live" }),
        match("m4", 4),
      ],
      [],
      [red("r1", "p1", "m1")],
    ),
  );
  assert.deepEqual(result[0].servedMatchIds, ["m4"]);
});

test("two-match ban is served across consecutive played matches", () => {
  const result = buildSuspensions(
    input(
      [match("m1", 1), match("m2", 2), match("m3", 3), match("m4", 4)],
      [],
      [red("r1", "p1", "m1")],
      { policy: { redBanMatches: 2 } },
    ),
  );
  assert.equal(result[0].matchesBanned, 2);
  assert.deepEqual(result[0].servedMatchIds, ["m2", "m3"]);
  assert.equal(result[0].active, false);
});

test("yellow accumulation triggers exactly on the Nth yellow", () => {
  const yellows = [
    yellow("y1", "p1", "m1"),
    yellow("y2", "p1", "m2"),
    yellow("y3", "p1", "m3"),
    yellow("y4", "p1", "m4"),
  ];
  const bans = deriveBans(
    input([match("m1", 1), match("m2", 2), match("m3", 3), match("m4", 4)], yellows),
  );

  assert.equal(bans.length, 1);
  assert.equal(bans[0].reason, "yellow_accumulation");
  assert.equal(bans[0].triggerMatchId, "m3");
});

test("six yellows yield two accumulation bans", () => {
  const yellows = Array.from({ length: 6 }, (_, i) =>
    yellow(`y${i}`, "p1", `m${i + 1}`),
  );
  const bans = deriveBans(
    input(
      Array.from({ length: 6 }, (_, i) => match(`m${i + 1}`, i + 1)),
      yellows,
    ),
  );
  assert.deepEqual(
    bans.map((b) => b.triggerMatchId),
    ["m3", "m6"],
  );
});

test("second yellow: a red in the same match suppresses accumulation yellows", () => {
  const bans = deriveBans(
    input(
      [match("m1", 1), match("m2", 2)],
      [
        yellow("y1", "p1", "m1"),
        yellow("y2", "p1", "m1"),
        yellow("y3", "p1", "m2"),
      ],
      [red("r1", "p1", "m1", { reason: "second_yellow" })],
    ),
  );

  assert.equal(bans.filter((b) => b.reason === "red_card").length, 1);
  assert.equal(bans.filter((b) => b.reason === "yellow_accumulation").length, 0);
});

test("straight red does not suppress a separate yellow in the same match", () => {
  const bans = deriveBans(
    input(
      [match("m1", 1), match("m2", 2), match("m3", 3)],
      [yellow("y1", "p1", "m1"), yellow("y2", "p1", "m2"), yellow("y3", "p1", "m3")],
      [red("r1", "p1", "m1", { reason: "straight_red" })],
    ),
  );
  const accumulation = bans.find((b) => b.reason === "yellow_accumulation");
  assert.ok(accumulation);
  assert.equal(accumulation.triggerMatchId, "m3");
});

test("deleted cards and deleted matches are ignored", () => {
  const bans = deriveBans(
    input(
      [match("m1", 1), match("m2", 2, { deletedAt: "x" }), match("m3", 3)],
      [
        yellow("y1", "p1", "m1"),
        yellow("y2", "p1", "m2"),
        yellow("y3", "p1", "m3", { deletedAt: "x" }),
      ],
      [red("r1", "p1", "m2")],
    ),
  );
  assert.equal(bans.length, 0);
});

test("cards from another league are ignored", () => {
  const foreign = match("mx", 2, { leagueId: "league-2" });
  const bans = deriveBans(
    input([match("m1", 1), foreign], [], [red("r1", "p1", "mx")]),
  );
  assert.equal(bans.length, 0);
});

test("bans carry across a transfer via club stints", () => {
  const m1 = match("m1", 1, { homeTeamId: "team-a", awayTeamId: "team-x" });
  const m2 = match("m2", 2, { homeTeamId: "team-a", awayTeamId: "team-y" });
  const m3 = match("m3", 3, { homeTeamId: "team-b", awayTeamId: "team-z" });
  const transferAt = (m2.kickoffAt ?? 0) + 1;
  const stints: ClubStint[] = [
    { teamId: "team-a", joinedAt: 0, leftAt: transferAt },
    { teamId: "team-b", joinedAt: transferAt, leftAt: null },
  ];
  const matches = [m1, m2, m3];
  const result = buildSuspensions(
    input(matches, [], [red("r1", "p1", "m1")], {
      stints,
      currentTeamId: "team-b",
      policy: { redBanMatches: 2 },
    }),
  );

  // m2 was played while at team-a, m3 after the transfer at team-b.
  assert.deepEqual(result[0].servedMatchIds, ["m2", "m3"]);
});

test("serving ignores matches where the player's club was not contesting", () => {
  const matches = [
    match("m1", 1, { homeTeamId: "team-a", awayTeamId: "team-x" }),
    match("m2", 2, { homeTeamId: "team-c", awayTeamId: "team-d" }),
    match("m3", 3, { homeTeamId: "team-a", awayTeamId: "team-y" }),
  ];
  const result = buildSuspensions(
    input(matches, [], [red("r1", "p1", "m1")], { currentTeamId: "team-a" }),
  );
  assert.deepEqual(result[0].servedMatchIds, ["m3"]);
});

test("buildSuspensions is idempotent for the same source data", () => {
  const data = input(
    [match("m1", 1), match("m2", 2)],
    [],
    [red("r1", "p1", "m1")],
  );
  assert.deepEqual(buildSuspensions(data), buildSuspensions(data));
});

test("derived ids are deterministic", () => {
  const result = buildSuspensions(
    input([match("m1", 1)], [], [red("r1", "p1", "m1")]),
  );
  assert.equal(result[0].id, derivedSuspensionId("p1", "m1", "red_card"));
});

test("multiple bans are served sequentially (sum policy)", () => {
  const result = buildSuspensions(
    input(
      [match("m1", 1), match("m2", 2), match("m3", 3)],
      [],
      [red("r1", "p1", "m1"), red("r2", "p1", "m1")],
    ),
  );

  assert.equal(result.length, 2);
  const served = result.flatMap((b) => b.servedMatchIds).sort();
  assert.deepEqual(served, ["m2", "m3"]);
  assert.ok(result.every((b) => !b.active));
});

test("diffSuspensions creates, updates, voids and preserves overrides", () => {
  const derived = buildSuspensions(
    input([match("m1", 1)], [], [red("r1", "p1", "m1")]),
  );
  const id = derived[0].id;

  const fresh = diffSuspensions([], derived);
  assert.equal(fresh.creates.length, 1);
  assert.equal(fresh.updates.length, 0);

  const existing = [{ id, status: "active" as const, active: true }];
  const update = diffSuspensions(existing, derived);
  assert.equal(update.creates.length, 0);
  assert.equal(update.updates.length, 1);

  const overridden = [{ id, status: "overridden" as const, active: false }];
  const preserved = diffSuspensions(overridden, derived);
  assert.equal(preserved.creates.length, 0);
  assert.equal(preserved.updates.length, 0);
  assert.equal(preserved.voided.length, 0);

  // Legacy override with a non-deterministic id is matched by canonical key.
  const legacyOverride = [
    { id: "legacy-id", status: "overridden" as const, active: false, key: id },
  ];
  const preservedLegacy = diffSuspensions(legacyOverride, derived);
  assert.equal(preservedLegacy.creates.length, 0);
  assert.equal(preservedLegacy.updates.length, 0);

  const stale = [{ id: "stale", status: "active" as const, active: true }];
  const voided = diffSuspensions(stale, derived);
  assert.deepEqual(voided.voided, ["stale"]);
});

test("clubAtMatch falls back to the current club without stints", () => {
  assert.equal(
    clubAtMatch(match("m1", 1), [], "team-a"),
    "team-a",
  );
});

test("suspensionBelongsToLeague scopes stored bans by league", () => {
  const matchIds = new Set(["m1"]);

  assert.equal(
    suspensionBelongsToLeague(
      { leagueId: LEAGUE, triggerMatchId: "m1" },
      LEAGUE,
      matchIds,
    ),
    true,
  );
  // A ban stored for another league must not leak into this league's reconcile.
  assert.equal(
    suspensionBelongsToLeague(
      { leagueId: "league-2", triggerMatchId: "m1" },
      LEAGUE,
      matchIds,
    ),
    false,
  );
  // Legacy row with no leagueId: scope by its trigger match.
  assert.equal(
    suspensionBelongsToLeague(
      { leagueId: null, triggerMatchId: "m1" },
      LEAGUE,
      matchIds,
    ),
    true,
  );
  assert.equal(
    suspensionBelongsToLeague(
      { leagueId: null, triggerMatchId: "other-match" },
      LEAGUE,
      matchIds,
    ),
    false,
  );
  assert.equal(
    suspensionBelongsToLeague(
      { leagueId: null, triggerMatchId: null },
      LEAGUE,
      matchIds,
    ),
    false,
  );
});

test("existingSuspensionKey keeps suffixed deterministic bans distinct", () => {
  const base = derivedSuspensionId("p1", "m1", "red_card");

  assert.equal(
    existingSuspensionKey({
      id: base,
      playerId: "p1",
      triggerMatchId: "m1",
      reason: "red_card",
    }),
    base,
  );

  // Overriding a duplicate ban must target only that duplicate.
  assert.equal(
    existingSuspensionKey({
      id: `${base}__2`,
      playerId: "p1",
      triggerMatchId: "m1",
      reason: "red_card",
    }),
    `${base}__2`,
  );

  // Legacy rows with random ids still match by their canonical key.
  assert.equal(
    existingSuspensionKey({
      id: "legacy-random-id",
      playerId: "p1",
      triggerMatchId: "m1",
      reason: "red_card",
    }),
    base,
  );
});

test("yellow accumulation resets per season while bans carry over", () => {
  const matches = [
    match("a1", 1, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 1) }),
    match("a2", 2, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 2) }),
    match("b1", 1, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 1) }),
    match("b2", 2, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 2) }),
    match("b3", 3, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 3) }),
  ];
  const yellows = matches.map((m) => yellow(`y-${m.id}`, "p1", m.id));

  const bans = deriveBans(input(matches, yellows));
  assert.deepEqual(bans.map((b) => b.triggerMatchId), ["b3"]);
});

test("three yellows in each season produce one ban per season", () => {
  const matches = [
    match("a1", 1, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 1) }),
    match("a2", 2, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 2) }),
    match("a3", 3, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 3) }),
    match("b1", 1, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 1) }),
    match("b2", 2, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 2) }),
    match("b3", 3, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 3) }),
  ];
  const yellows = matches.map((m) => yellow(`y-${m.id}`, "p1", m.id));

  const bans = deriveBans(input(matches, yellows));
  assert.deepEqual(bans.map((b) => b.triggerMatchId), ["a3", "b3"]);
});

test("a ban from the last match of one season can be served in the next season", () => {
  const matches = [
    match("s1m3", 3, { seasonId: "s1", kickoffAt: Date.UTC(2026, 0, 10) }),
    match("s2m1", 1, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 10) }),
    match("s2m2", 2, { seasonId: "s2", kickoffAt: Date.UTC(2026, 7, 11) }),
  ];
  const bans = buildSuspensions(
    input(matches, [], [red("r1", "p1", "s1m3")]),
  );

  assert.equal(bans.length, 1);
  assert.deepEqual(bans[0].servedMatchIds, ["s2m1"]);
  assert.equal(bans[0].status, "served");
});
