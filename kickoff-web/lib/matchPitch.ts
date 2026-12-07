export type PitchSide = "home" | "away";

export interface PitchToken {
  playerId: string;
  name: string;
  shortName: string;
  number?: number | string;
  position?: string;
  x: number;
  y: number;
  side: PitchSide;
}

export interface PitchTeam {
  teamId: string;
  teamName: string;
  color: string;
  formationLabel: string;
  tokens: PitchToken[];
  logo?: string | null;
}

export interface PitchFormationSlot {
  group: string;
  x: number;
  z: number;
  playerId?: string;
}

export interface PitchPlayer {
  name?: string | null;
  number?: number | string | null;
  position?: string | null;
}

export interface BuildPitchTeamInput {
  side: PitchSide;
  teamId: string;
  teamName: string;
  color: string | null | undefined;
  formationLabel: string;
  slots: readonly PitchFormationSlot[] | undefined;
  playersById: ReadonlyMap<string, PitchPlayer>;
  logo?: string | null;
}

const NEUTRAL_COLOR = "#e5e7eb";
const MIN_X = 6;
const MAX_X = 94;
const HOME_FORWARD_Z = 0.6;
const HOME_GOALKEEPER_Z = -0.86;
const HOME_GOALKEEPER_Y = 92;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Formation slots use normalized x/z coordinates. The existing renderer
 * negates z, putting the goalkeeper (z=-0.86) at the bottom. Home maps
 * attackers to y=56 and its goalkeeper near y=94; away mirrors both axes.
 */
export function mapToHalf(
  point: Pick<PitchFormationSlot, "x" | "z">,
  side: PitchSide,
): { x: number; y: number } {
  const homeX = clamp(50 + point.x * 44, MIN_X, MAX_X);
  const z = clamp(point.z, HOME_GOALKEEPER_Z, HOME_FORWARD_Z);
  const homeY =
    56 +
    ((HOME_FORWARD_Z - z) / (HOME_FORWARD_Z - HOME_GOALKEEPER_Z)) *
      (HOME_GOALKEEPER_Y - 56);

  if (side === "home") return { x: homeX, y: homeY };
  return { x: 100 - homeX, y: 100 - homeY };
}

export function shortName(name: string, max = 10): string {
  const trimmed = name.trim();
  if (!trimmed) return "";

  const words = trimmed.split(/\s+/);
  const last = words[words.length - 1];
  if (words.length === 1 || last.length <= max) return last;
  if (max <= 1) return "…";
  return `${last.slice(0, max - 1)}…`;
}

type PositionGroup = "GK" | "DF" | "MF" | "FW";

function positionGroup(position: string | null | undefined): PositionGroup {
  const text = position?.trim().toLowerCase() ?? "";
  const abbreviation = text.match(/\(([a-z]{2,3})\)/)?.[1]?.toUpperCase();
  const code = abbreviation ?? text.toUpperCase();
  if (text.includes("goal") || text.includes("keeper") || code === "GK") return "GK";
  if (
    text.includes("defen") ||
    text.includes("back") ||
    ["DF", "CB", "RB", "LB", "SW"].includes(code)
  ) {
    return "DF";
  }
  if (
    text.includes("forward") ||
    text.includes("strik") ||
    text.includes("wing") ||
    ["FW", "ST", "CF", "LW", "RW"].includes(code)
  ) {
    return "FW";
  }
  return "MF";
}

function spread(count: number, span = 0.72): number[] {
  if (count <= 1) return [0];
  const step = (span * 2) / (count - 1);
  return Array.from({ length: count }, (_, index) => -span + step * index);
}

function fallbackSlots(
  playersById: ReadonlyMap<string, PitchPlayer>,
): PitchFormationSlot[] {
  const grouped: Record<PositionGroup, Array<[string, PitchPlayer]>> = {
    GK: [],
    DF: [],
    MF: [],
    FW: [],
  };
  for (const entry of playersById.entries()) {
    grouped[positionGroup(entry[1].position)].push(entry);
  }

  const zByGroup: Record<PositionGroup, number> = {
    GK: HOME_GOALKEEPER_Z,
    DF: -0.5,
    MF: -0.02,
    FW: HOME_FORWARD_Z,
  };

  return (["GK", "DF", "MF", "FW"] as const).flatMap((group) =>
    spread(grouped[group].length).map((x, index) => ({
      group,
      x,
      z: zByGroup[group],
      playerId: grouped[group][index][0],
    })),
  );
}

function normalizedColor(color: string | null | undefined): string | null {
  if (!color) return null;
  const value = color.trim();
  if (/^#[\da-f]{6}$/i.test(value)) return value;
  const shorthand = /^#([\da-f])([\da-f])([\da-f])$/i.exec(value);
  return shorthand ? `#${shorthand[1]}${shorthand[1]}${shorthand[2]}${shorthand[2]}${shorthand[3]}${shorthand[3]}` : null;
}

function rgb(color: string): [number, number, number] | null {
  const normalized = normalizedColor(color);
  if (!normalized) return null;
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
}

export function colorsTooSimilar(a: string, b: string): boolean {
  const colorA = rgb(a);
  const colorB = rgb(b);
  if (!colorA || !colorB) return false;

  // Euclidean RGB distances below 100 (of a maximum 441) are too similar.
  const distance = Math.sqrt(
    (colorA[0] - colorB[0]) ** 2 +
      (colorA[1] - colorB[1]) ** 2 +
      (colorA[2] - colorB[2]) ** 2,
  );
  return distance < 100;
}

export function pickAwayColor(
  homeColor: string | null | undefined,
  awayColor: string | null | undefined,
  fallback: string,
): string {
  const neutral = normalizedColor(fallback) ?? NEUTRAL_COLOR;
  const home = normalizedColor(homeColor);
  const away = normalizedColor(awayColor);
  if (!home || !away || colorsTooSimilar(home, away)) return neutral;
  return away;
}

export function buildPitchTeam({
  side,
  teamId,
  teamName,
  color,
  formationLabel,
  slots,
  playersById,
  logo,
}: BuildPitchTeamInput): PitchTeam {
  const sourceSlots = slots ?? fallbackSlots(playersById);
  const tokens: PitchToken[] = [];

  for (const slot of sourceSlots) {
    if (!slot.playerId) continue;

    const player = playersById.get(slot.playerId);
    const name = player?.name?.trim() || "Unknown player";
    const mapped = mapToHalf(slot, side);
    const token: PitchToken = {
      playerId: slot.playerId,
      name,
      shortName: shortName(name),
      ...mapped,
      side,
    };
    if (player?.number !== undefined && player.number !== null) {
      token.number = player.number;
    }
    if (player?.position?.trim()) token.position = player.position.trim();
    tokens.push(token);
  }

  return {
    teamId,
    teamName,
    color: normalizedColor(color) ?? NEUTRAL_COLOR,
    formationLabel,
    tokens,
    logo: logo ?? null,
  };
}
