// lib/transferEngine.ts
// Pure helpers for the player transfer system.
//
// Kept free of Firebase imports so the history/league logic is unit-testable
// and identical wherever it runs. `lib/transfers.ts` supplies real Firestore
// values (e.g. Timestamp.now()).

export interface TransferStint {
  team_id: string;
  joined_at: unknown;
  left_at: unknown;
  order: number;
}

/** Normalise legacy snake_case/camelCase stint records into one shape. */
export function normalizeTransferHistory(history: unknown): TransferStint[] {
  if (!Array.isArray(history)) return [];

  const out: TransferStint[] = [];
  history.forEach((raw, index) => {
    if (typeof raw !== "object" || raw === null) return;
    const entry = raw as Record<string, unknown>;
    const teamId = (entry.team_id ?? entry.teamId) as string | undefined;
    if (!teamId) return;

    const joinedRaw = entry.joined_at ?? entry.joinedAt ?? null;
    const leftRaw = entry.left_at ?? entry.leftAt ?? null;
    // Drop any corrupt sentinel values — they cannot be written back into an
    // array and would otherwise fail the whole transfer.
    const joinedAt = isStoredInstant(joinedRaw) ? joinedRaw : null;
    const leftAt = isStoredInstant(leftRaw) ? leftRaw : null;

    out.push({
      team_id: teamId,
      joined_at: joinedAt,
      left_at: leftAt,
      order: typeof entry.order === "number" ? entry.order : index,
    });
  });
  return out;
}

/**
 * True when a value is a stored instant we can safely embed in an array.
 *
 * Firestore rejects `FieldValue` sentinels (such as `serverTimestamp()`) inside
 * arrays, so transfer history must never receive a pending sentinel.
 */
export function isStoredInstant(value: unknown): boolean {
  if (typeof value === "number") return true;
  if (typeof value !== "object" || value === null) return false;
  const v = value as { seconds?: unknown; toMillis?: unknown; toDate?: unknown };
  return (
    typeof v.seconds === "number" ||
    typeof v.toMillis === "function" ||
    typeof v.toDate === "function"
  );
}

export interface BuildTransferHistoryInput {
  history: unknown;
  fromTeamId: string;
  toTeamId: string;
  /** Concrete value to stamp on the closed/new stints (never a sentinel). */
  now: unknown;
  /** Existing player creation instant, used when seeding the first stint. */
  fallbackJoinedAt?: unknown;
}

/**
 * Close the player's open stint and append the destination stint.
 *
 * A legacy player with no history gets a synthetic first stint at the origin
 * club so their past matches remain attributable.
 */
export function buildTransferHistory(
  input: BuildTransferHistoryInput,
): TransferStint[] {
  const history = normalizeTransferHistory(input.history);

  if (history.length === 0) {
    history.push({
      team_id: input.fromTeamId,
      joined_at: isStoredInstant(input.fallbackJoinedAt)
        ? input.fallbackJoinedAt
        : input.now,
      left_at: null,
      order: 0,
    });
  }

  for (const stint of history) {
    if (stint.left_at == null) stint.left_at = input.now;
  }

  const nextOrder =
    history.reduce((max, stint) => Math.max(max, stint.order), -1) + 1;

  history.push({
    team_id: input.toTeamId,
    joined_at: input.now,
    left_at: null,
    order: nextOrder,
  });

  return history;
}

/**
 * Resolve which league a transfer should be filed under.
 *
 * Destination team data wins; then the player's existing league; then the
 * origin team; then the acting manager's league. This keeps multi-league data
 * consistent even when team documents predate league tagging.
 */
export function resolveTransferLeagueId(input: {
  playerLeagueId?: string | null;
  fromTeamLeagueId?: string | null;
  toTeamLeagueId?: string | null;
  actorLeagueId?: string | null;
}): string | null {
  return (
    input.toTeamLeagueId ??
    input.playerLeagueId ??
    input.fromTeamLeagueId ??
    input.actorLeagueId ??
    null
  );
}
