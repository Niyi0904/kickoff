/**
 * lib/seasonRollover.ts
 *
 * Pure helpers for ending a season and starting the next one. No React or
 * Firebase imports: the admin hook performs the I/O, this module decides what
 * is safe and what the closed season's summary looks like.
 */

import { computeStandingsTable } from './standingsCalc.ts';
import { isCountablePlayed, type MatchLite } from './teamForm.ts';
import {
  SEASON_SCOPED_COLLECTIONS,
  type SeasonScopedCollection,
  type SeasonSummary,
} from './seasons.ts';

export interface UnlabelledCount {
  collection: SeasonScopedCollection;
  count: number;
}

/** A record is explicitly labelled when `seasonId` is a non-empty string. */
export function hasNonEmptySeasonId(record: { seasonId?: unknown }): boolean {
  return typeof record.seasonId === 'string' && record.seasonId.trim() !== '';
}

/**
 * Collections that still contain this league's records without a `seasonId`.
 * Rollover must be refused while any exist: a legacy record is treated as the
 * CURRENT season forever, so closing the season would silently orphan it.
 */
export function unlabelledBlockers(
  counts: Partial<Record<SeasonScopedCollection, number>>,
): UnlabelledCount[] {
  return SEASON_SCOPED_COLLECTIONS.map((collection) => ({
    collection,
    count: counts[collection] ?? 0,
  })).filter((entry) => entry.count > 0);
}

const SEASON_NAME_PATTERN = /^(\d{4})\/(\d{2})(.*)$/;

/**
 * Suggest the next season name. Increments a `YYYY/YY` prefix (for example
 * "2026/27 League" -> "2027/28 League"); otherwise appends "(new)" and keeps
 * the result unique against the names already in use.
 */
export function defaultNextSeasonName(
  currentName: string,
  existingNames: readonly string[] = [],
): string {
  const trimmed = currentName.trim();
  const taken = new Set(existingNames.map((name) => name.trim()));

  const match = SEASON_NAME_PATTERN.exec(trimmed);
  if (match) {
    const startYear = Number(match[1]) + 1;
    const endYear = String((startYear + 1) % 100).padStart(2, '0');
    const candidate = `${startYear}/${endYear}${match[3]}`;
    if (!taken.has(candidate)) return candidate;
  }

  const base = trimmed ? `${trimmed} (new)` : 'New Season';
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base} ${suffix}`)) suffix += 1;
  return `${base} ${suffix}`;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export interface RolloverDetails {
  name: string;
  startDate: string | null;
  endDate: string | null;
}

/** User-facing validation for the next season's details. */
export function validateRolloverDetails(details: RolloverDetails): string[] {
  const errors: string[] = [];
  const name = details.name.trim();
  if (!name) errors.push('A season name is required.');

  const start = details.startDate?.trim() || null;
  const end = details.endDate?.trim() || null;
  if (start && !isValidDateOnly(start)) {
    errors.push('Start date must be a valid YYYY-MM-DD date.');
  }
  if (end && !isValidDateOnly(end)) {
    errors.push('End date must be a valid YYYY-MM-DD date.');
  }
  if (start && end && isValidDateOnly(start) && isValidDateOnly(end) && start > end) {
    errors.push('End date cannot be before the start date.');
  }
  return errors;
}

export interface SeasonSummaryInput {
  seasonId: string;
  matches: readonly (MatchLite & { seasonId?: string | null })[];
  teamIds: readonly string[];
  teamNames: ReadonlyMap<string, string>;
  points: { win: number; draw: number; loss: number };
}

/**
 * Freeze the final standings for a season. Legacy rows without a `seasonId`
 * are counted as this season (the same rule the rest of the app uses), though
 * rollover is normally blocked until the backfill has labelled everything.
 */
export function buildSeasonSummary(input: SeasonSummaryInput): SeasonSummary {
  const scoped = input.matches.filter(
    (match) => !hasNonEmptySeasonId(match) || match.seasonId === input.seasonId,
  );
  const played = scoped.filter(isCountablePlayed);
  const goals = played.reduce(
    (total, match) => total + (match.homeScore ?? 0) + (match.awayScore ?? 0),
    0,
  );

  const table = computeStandingsTable({
    teamIds: input.teamIds,
    matches: scoped,
    points: input.points,
    venue: 'all',
  });
  const leader = table.find((row) => row.played > 0) ?? null;

  return {
    matches: scoped.length,
    playedMatches: played.length,
    goals,
    champion: leader
      ? {
          teamId: leader.teamId,
          teamName: input.teamNames.get(leader.teamId) ?? leader.teamId,
          points: leader.points,
          played: leader.played,
          goalDifference: leader.goalDifference,
        }
      : null,
  };
}
