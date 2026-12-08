import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFormSlots,
  buildStandingsRows,
  formatGoalDifference,
  getStandingsZone,
  getStandingsZoneInfo,
  MAX_ZONE_LABEL_LENGTH,
  sanitizeZoneCount,
  sanitizeZoneLabel,
  type StandingsRow,
  type StandingsZoneSettings,
} from "./standingsView.ts";
import type { FormEntry } from "./teamForm.ts";

const SETTINGS: StandingsZoneSettings = {
  topZoneCount: 2,
  topZoneLabel: "Champions League",
  bottomZoneCount: 2,
  bottomZoneLabel: "Relegation",
};

function row(id: string): StandingsRow {
  return {
    id,
    name: id,
    logo: null,
    color: "#000000",
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    gf: 0,
    ga: 0,
    gd: 0,
    pts: 0,
  };
}

function entry(matchId: string): FormEntry {
  return {
    matchId,
    result: "W",
    goalsFor: 1,
    goalsAgainst: 0,
    opponentId: "B",
    wasHome: true,
  };
}

test("sanitizeZoneCount clamps to whole numbers between 0 and 10", () => {
  assert.equal(sanitizeZoneCount(3), 3);
  assert.equal(sanitizeZoneCount(3.9), 3);
  assert.equal(sanitizeZoneCount("4"), 4);
  assert.equal(sanitizeZoneCount(-2), 0);
  assert.equal(sanitizeZoneCount(99), 10);
  assert.equal(sanitizeZoneCount("not-a-number"), 0);
});

test("sanitizeZoneLabel trims and limits labels without changing valid text", () => {
  assert.equal(sanitizeZoneLabel("  Champion  "), "Champion");
  assert.equal(sanitizeZoneLabel(null, "Fallback"), "Fallback");
  assert.equal(
    sanitizeZoneLabel("x".repeat(MAX_ZONE_LABEL_LENGTH + 5)).length,
    MAX_ZONE_LABEL_LENGTH,
  );
});

test("getStandingsZone marks top and bottom rows without inventing zones", () => {
  assert.equal(getStandingsZone(1, 8, SETTINGS), "top");
  assert.equal(getStandingsZone(2, 8, SETTINGS), "top");
  assert.equal(getStandingsZone(3, 8, SETTINGS), null);
  assert.equal(getStandingsZone(7, 8, SETTINGS), "bottom");
  assert.equal(getStandingsZone(8, 8, SETTINGS), "bottom");
  assert.equal(getStandingsZone(0, 8, SETTINGS), null);
  assert.equal(getStandingsZone(9, 8, SETTINGS), null);
  assert.equal(getStandingsZone(1, 0, SETTINGS), null);
});

test("getStandingsZone gives the top zone priority when zones overlap", () => {
  const settings = {
    topZoneCount: 4,
    bottomZoneCount: 4,
  };
  assert.equal(getStandingsZone(4, 5, settings), "top");
  assert.equal(getStandingsZone(2, 5, settings), "top");
});

test("getStandingsZoneInfo returns the configured labels", () => {
  assert.deepEqual(getStandingsZoneInfo(1, 8, SETTINGS), {
    zone: "top",
    label: "Champions League",
  });
  assert.deepEqual(getStandingsZoneInfo(8, 8, SETTINGS), {
    zone: "bottom",
    label: "Relegation",
  });
  assert.deepEqual(getStandingsZoneInfo(4, 8, SETTINGS), {
    zone: null,
    label: null,
  });
});

test("buildStandingsRows preserves rank order and annotates each row", () => {
  const rows = buildStandingsRows(
    [row("a"), row("b"), row("c"), row("d")],
    {
      topZoneCount: 1,
      topZoneLabel: "Champion",
      bottomZoneCount: 1,
      bottomZoneLabel: "Drop",
    },
  );

  assert.deepEqual(
    rows.map((item) => [item.position, item.id, item.zone, item.zoneLabel]),
    [
      [1, "a", "top", "Champion"],
      [2, "b", null, null],
      [3, "c", null, null],
      [4, "d", "bottom", "Drop"],
    ],
  );
});

test("formatGoalDifference adds a plus sign only for positive values", () => {
  assert.equal(formatGoalDifference(5), "+5");
  assert.equal(formatGoalDifference(0), "0");
  assert.equal(formatGoalDifference(-3), "-3");
  assert.equal(formatGoalDifference(Number.NaN), "0");
});

test("buildFormSlots right-aligns the latest results and pads missing slots", () => {
  const slots = buildFormSlots(
    [entry("m1"), entry("m2"), entry("m3")],
    5,
  );
  assert.deepEqual(
    slots.map((slot) => slot?.matchId ?? null),
    [null, null, "m1", "m2", "m3"],
  );
});

test("buildFormSlots keeps only the latest results up to the limit", () => {
  const slots = buildFormSlots(
    [entry("m1"), entry("m2"), entry("m3"), entry("m4"), entry("m5"), entry("m6")],
    3,
  );
  assert.deepEqual(
    slots.map((slot) => slot?.matchId ?? null),
    ["m4", "m5", "m6"],
  );
  assert.deepEqual(buildFormSlots([entry("m1")], 0), []);
});
