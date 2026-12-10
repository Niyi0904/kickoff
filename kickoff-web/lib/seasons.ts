/**
 * lib/seasons.ts
 *
 * Pure season helpers. No React and no Firebase imports so the same code can be
 * used by client hooks, server routes and CLI backfill scripts.
 */

export type SeasonStatus = 'active' | 'closed';

/**
 * A frozen snapshot of the final league table, written when a season is
 * closed. It exists so an archived season can show its outcome without
 * recomputing over data that may later be corrected.
 */
export interface SeasonSummary {
  /** Firestore server timestamp set at close time. */
  completedAt?: unknown;
  /** Every fixture recorded for the season. */
  matches: number;
  /** Fixtures that count toward the table (played with both scores). */
  playedMatches: number;
  /** Goals scored in counted fixtures. */
  goals: number;
  champion: {
    teamId: string;
    teamName: string;
    points: number;
    played: number;
    goalDifference: number;
  } | null;
}

export interface Season {
  id: string;
  leagueId: string;
  name: string;
  status: SeasonStatus;
  startDate: string | null;
  endDate: string | null;
  createdAt?: unknown;
  createdBy?: string;
  closedAt?: unknown;
  closedBy?: string | null;
  summary?: SeasonSummary | null;
}

/**
 * Collections that carry a `seasonId` on each document.
 * `match_highlights` is deliberately omitted: the collection does not exist in
 * this repository yet.
 */
export const SEASON_SCOPED_COLLECTIONS = [
  'matches',
  'goals',
  'assists',
  'yellow_cards',
  'red_cards',
  'match_attendance',
  'match_lineups',
] as const;

export type SeasonScopedCollection = (typeof SEASON_SCOPED_COLLECTIONS)[number];

/**
 * Add `seasonId` only when it is a non-empty string. Never writes `undefined`
 * or `null`, so a missing/backfill-pending season leaves the payload unchanged.
 */
export function withSeasonId<T extends object>(
  data: T,
  seasonId: string | null | undefined,
): T & { seasonId?: string } {
  if (typeof seasonId !== 'string' || seasonId.trim() === '') {
    return data;
  }
  return { ...data, seasonId };
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Earliest valid `YYYY-MM-DD` among the inputs, or `null` when none are valid.
 */
export function deriveSeasonStartDate(
  scheduledDates: (string | null | undefined)[],
): string | null {
  let earliest: string | null = null;
  for (const raw of scheduledDates) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!isValidDateOnly(value)) continue;
    if (earliest === null || value < earliest) {
      earliest = value;
    }
  }
  return earliest;
}

/**
 * Trimmed season name, falling back to "Season 1" when empty.
 */
export function defaultSeasonName(seasonName: string | undefined): string {
  const trimmed = typeof seasonName === 'string' ? seasonName.trim() : '';
  return trimmed || 'Season 1';
}
