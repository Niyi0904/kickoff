import type { FrozenLineupSource, LineupStatus } from "./matchLineups";

const MAX_NAME_LENGTH = 24;

function slugPart(value: string, maxLength: number): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}

export interface FormationFilenameInput {
  homeName: string;
  awayName: string;
  date?: string;
}

/**
 * Build a stable, filesystem-safe PNG filename for a formation export.
 * Accents are folded, symbols become hyphens, and each team name is capped.
 */
export function buildFormationFilename({
  homeName,
  awayName,
  date,
}: FormationFilenameInput): string {
  const home = slugPart(homeName, MAX_NAME_LENGTH) || "home";
  const away = slugPart(awayName, MAX_NAME_LENGTH) || "away";
  const datePart = date ? slugPart(date, MAX_NAME_LENGTH) : "";

  return [
    "kickoff",
    home,
    "vs",
    away,
    ...(datePart ? [datePart] : []),
    "lineups.png",
  ].join("-");
}

/** Small label describing how a visible lineup was chosen. */
export function lineupNoteLabel(
  source: FrozenLineupSource | LineupStatus | null | undefined,
): string | null {
  switch (source) {
    case "pending":
    case "draft":
      return "Not approved";
    case "team-current":
      return "Default lineup";
    default:
      return null;
  }
}
