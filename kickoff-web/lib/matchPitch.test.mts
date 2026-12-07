import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPitchTeam,
  colorsTooSimilar,
  mapToHalf,
  pickAwayColor,
  shortName,
  type PitchFormationSlot,
  type PitchPlayer,
} from "./matchPitch.ts";

const formation433: PitchFormationSlot[] = [
  { group: "GK", x: 0, z: -0.86, playerId: "p0" },
  { group: "DF", x: -0.72, z: -0.5, playerId: "p1" },
  { group: "DF", x: -0.24, z: -0.5, playerId: "p2" },
  { group: "DF", x: 0.24, z: -0.5, playerId: "p3" },
  { group: "DF", x: 0.72, z: -0.5, playerId: "p4" },
  { group: "MF", x: -0.42, z: -0.02, playerId: "p5" },
  { group: "MF", x: 0, z: -0.02, playerId: "p6" },
  { group: "MF", x: 0.42, z: -0.02, playerId: "p7" },
  { group: "FW", x: -0.5, z: 0.52, playerId: "p8" },
  { group: "FW", x: 0, z: 0.52, playerId: "p9" },
  { group: "FW", x: 0.5, z: 0.52, playerId: "p10" },
];

const formation442 = formation433.map((slot, index) => ({
  ...slot,
  group: index >= 5 && index <= 8 ? "MF" : slot.group,
  x: index >= 5 && index <= 8 ? [-0.72, -0.24, 0.24, 0.72][index - 5] : slot.x,
  z: index >= 5 && index <= 8 ? 0 : slot.z,
}));

function players(count: number): Map<string, PitchPlayer> {
  return new Map(
    Array.from({ length: count }, (_, index) => [
      `p${index}`,
      {
        name: `Player ${index + 1}`,
        number: index + 1,
        position: index === 0 ? "Goalkeeper" : "Midfielder",
      },
    ]),
  );
}

function makeTeam(
  formationLabel: string,
  slots: PitchFormationSlot[] | undefined,
  playerMap: ReadonlyMap<string, PitchPlayer>,
) {
  return buildPitchTeam({
    side: "home",
    teamId: "team-1",
    teamName: "Team One",
    color: "#22c55e",
    formationLabel,
    slots,
    playersById: playerMap,
  });
}

test("mapToHalf puts goalkeepers and forwards in the correct half without gaps or overflow", () => {
  const points = [
    { x: -1, z: -0.86 },
    { x: 0.5, z: 0.6 },
  ];

  const home = points.map((point) => mapToHalf(point, "home"));
  const away = points.map((point) => mapToHalf(point, "away"));

  assert.equal(home[0].y, 92);
  assert.equal(home[1].y, 56);
  assert.equal(away[0].y, 8);
  assert.equal(away[1].y, 44);
  for (const token of [...home, ...away]) {
    assert.ok(token.x >= 6 && token.x <= 94);
    assert.ok(token.y <= 44 || token.y >= 56);
  }
});

test("4-3-3 and 4-4-2 mappings each create eleven tokens", () => {
  assert.equal(makeTeam("4-3-3", formation433, players(11)).tokens.length, 11);
  assert.equal(makeTeam("4-4-2", formation442, players(11)).tokens.length, 11);
});

test("an unfilled slot is skipped", () => {
  const incomplete = formation433.map((slot, index) =>
    index === 10 ? { ...slot, playerId: "" } : slot,
  );
  assert.equal(makeTeam("4-3-3", incomplete, players(10)).tokens.length, 10);
});

test("a player with a missing name becomes Unknown player", () => {
  const team = makeTeam(
    "4-3-3",
    [formation433[0]],
    new Map([["p0", { name: "  " }]]),
  );
  assert.equal(team.tokens[0].name, "Unknown player");
  assert.equal(team.tokens[0].shortName, "player");
});

test("unknown formations fall back to position-grouped rows and keep their label", () => {
  const squad = new Map<string, PitchPlayer>([
    ["fw", { name: "Forward", position: "Forward" }],
    ["gk", { name: "Keeper", position: "Goalkeeper (GK)" }],
    ["df", { name: "Defender", position: "Defender" }],
    ["mf", { name: "Midfielder", position: "Midfielder" }],
  ]);
  const team = makeTeam("unknown-shape", undefined, squad);

  assert.equal(team.formationLabel, "unknown-shape");
  assert.deepEqual(
    team.tokens.map((token) => token.playerId),
    ["gk", "df", "mf", "fw"],
  );
  assert.equal(team.tokens[0].y, 92);
  assert.equal(team.tokens[3].y, 56);
});

test("shortName keeps a single word, trims long last names, and accepts empty input", () => {
  assert.equal(shortName("Ada"), "Ada");
  assert.equal(shortName("Folorunsho Omojola"), "Omojola");
  assert.equal(shortName("Samuel Verylongsurname"), "Verylongs…");
  assert.equal(shortName("   "), "");
});

test("color distance catches identical and near colors but not distinct colors", () => {
  assert.equal(colorsTooSimilar("#22c55e", "#22c55e"), true);
  assert.equal(colorsTooSimilar("#22c55e", "#2bc664"), true);
  assert.equal(colorsTooSimilar("#22c55e", "#f97316"), false);
  assert.equal(colorsTooSimilar("invalid", "#22c55e"), false);
});

test("pickAwayColor uses a fallback for similar or invalid colors", () => {
  assert.equal(pickAwayColor("#22c55e", "#22c55e", "#f3f4f6"), "#f3f4f6");
  assert.equal(pickAwayColor("#22c55e", "#2bc664", "#f3f4f6"), "#f3f4f6");
  assert.equal(pickAwayColor("#22c55e", "#f97316", "#f3f4f6"), "#f97316");
  assert.equal(pickAwayColor("invalid", "#f97316", "#f3f4f6"), "#f3f4f6");
  assert.equal(pickAwayColor("#22c55e", "invalid", "invalid"), "#e5e7eb");
});
