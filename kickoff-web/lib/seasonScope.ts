/**
 * lib/seasonScope.ts
 *
 * Pure season-filtering rules shared by the data layer, season context and
 * tests. No React or Firebase imports.
 *
 * Legacy rule: a record without a usable `seasonId` belongs to the CURRENT
 * season, so missing backfill data never makes a record disappear.
 */

export interface SeasonScopedRecord {
  seasonId?: string | null;
}

/** The effective season of a record: its own id, else the current season. */
export function seasonIdOf(
  record: SeasonScopedRecord,
  currentSeasonId: string | null,
): string | null {
  const own = record.seasonId;
  if (typeof own === 'string' && own.trim() !== '') return own;
  return currentSeasonId;
}

/**
 * Whether a record belongs to the selected season.
 * A null selection (no seasons exist) passes every record.
 */
export function isInSeason(
  record: SeasonScopedRecord,
  selectedSeasonId: string | null,
  currentSeasonId: string | null,
): boolean {
  if (selectedSeasonId === null) return true;
  return seasonIdOf(record, currentSeasonId) === selectedSeasonId;
}

/**
 * Filter records by season. Returns the SAME array reference when there is no
 * selection, so callers stay referentially stable.
 */
export function filterBySeason<T extends SeasonScopedRecord>(
  records: T[],
  selectedSeasonId: string | null,
  currentSeasonId: string | null,
): T[] {
  if (selectedSeasonId === null) return records;
  return records.filter((record) =>
    isInSeason(record, selectedSeasonId, currentSeasonId),
  );
}

/**
 * Records whose effective season matches the anchor's effective season.
 * A legacy anchor (no seasonId) therefore matches current-season records.
 */
export function recordsInSameSeasonAs<T extends SeasonScopedRecord>(
  anchor: SeasonScopedRecord,
  records: T[],
  currentSeasonId: string | null,
): T[] {
  const anchorSeasonId = seasonIdOf(anchor, currentSeasonId);
  return records.filter(
    (record) => seasonIdOf(record, currentSeasonId) === anchorSeasonId,
  );
}

/**
 * Pick the season to display on first load.
 * Priority: a still-valid stored id, then a still-valid current id, then the
 * newest season (callers pass seasons newest first), else null.
 */
export function pickInitialSeasonId(input: {
  seasons: { id: string }[];
  currentSeasonId: string | null;
  storedId: string | null;
}): string | null {
  const { seasons, currentSeasonId, storedId } = input;
  if (seasons.length === 0) return null;
  if (storedId && seasons.some((season) => season.id === storedId)) {
    return storedId;
  }
  if (currentSeasonId && seasons.some((season) => season.id === currentSeasonId)) {
    return currentSeasonId;
  }
  return seasons[0].id;
}
