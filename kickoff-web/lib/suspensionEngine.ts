// lib/suspensionEngine.ts
// Pure, deterministic suspension engine.
//
// Suspensions are DERIVED state, never hand-maintained counters. Everything
// here is a pure function over source events (cards + matches + a player's
// club stints) so it can run identically:
//   - on the client (reconcile / admin recompute)
//   - in the Next.js API route that authoritatively validates lineups
//   - in the backfill script
//
// No React, no Firebase imports.

export type SuspensionReason = "yellow_accumulation" | "red_card";
export type SuspensionStatus = "active" | "served" | "overridden" | "voided";

export type RedReason = "second_yellow" | "straight_red" | null;

/** A card row from `yellow_cards` / `red_cards`. */
export interface CardEvent {
  id: string;
  playerId: string;
  matchId: string;
  /** Team the player represented when the card was recorded. */
  teamId: string | null;
  leagueId?: string | null;
  /** Any non-null value marks the row soft-deleted. */
  deletedAt?: unknown;
  /** Only meaningful for red cards. */
  reason?: RedReason;
}

export type MatchStatus = "upcoming" | "live" | "played";

/** A match row from `matches`. */
export interface MatchEvent {
  id: string;
  leagueId?: string | null;
  /**
   * Season the match belongs to. Yellow accumulation is counted per season;
   * legacy matches without a season share the empty-string bucket.
   */
  seasonId?: string | null;
  matchDay: number;
  /** Epoch milliseconds; null for legacy matches without kickoffAt. */
  kickoffAt: number | null;
  status: MatchStatus;
  homeTeamId: string;
  awayTeamId: string;
  deletedAt?: unknown;
}

/** A player's stint at a club (from `team_history`). */
export interface ClubStint {
  teamId: string;
  /** Epoch ms; null means "unknown / open start". */
  joinedAt: number | null;
  /** Epoch ms; null means "still at this club". */
  leftAt: number | null;
}

export interface SuspensionPolicy {
  /** Yellow cards per accumulation ban. */
  yellowsPerBan: number;
  /** Matches banned per red card. */
  redBanMatches: number;
  /** Matches banned per yellow accumulation. */
  yellowBanMatches: number;
  /**
   * How multiple concurrent bans combine:
   *  - "sum": every triggering event adds its own independent ban.
   *  - "max": the longest active ban wins.
   * Only "sum" is implemented in serving today; others are accepted so the
   * policy object stays forward-compatible.
   */
  stacking: "sum" | "max";
  /**
   * When false (default), yellows in a match where the player was also sent
   * off do NOT count toward accumulation (second yellow = red only).
   */
  secondYellowCountsTowardAccumulation: boolean;
}

export const DEFAULT_SUSPENSION_POLICY: SuspensionPolicy = {
  yellowsPerBan: 3,
  redBanMatches: 1,
  yellowBanMatches: 1,
  stacking: "sum",
  secondYellowCountsTowardAccumulation: false,
};

export interface DerivedBan {
  /** Deterministic document id. */
  id: string;
  playerId: string;
  leagueId: string;
  reason: SuspensionReason;
  triggerMatchId: string;
  triggerMatchDay: number;
  triggerKickoffAt: number | null;
  /** Club the player represented when the ban was triggered (audit). */
  triggerTeamId: string | null;
  matchesBanned: number;
}

export interface DerivedSuspension extends DerivedBan {
  matchesServed: number;
  servedMatchIds: string[];
  active: boolean;
  status: SuspensionStatus;
}

export interface DeriveInput {
  playerId: string;
  leagueId: string;
  /** All matches for the league that the player could be suspended for. */
  matches: MatchEvent[];
  yellowCards: CardEvent[];
  redCards: CardEvent[];
  /** The player's club stints, oldest first. Empty when unknown. */
  stints?: ClubStint[];
  /** Fallback club when no stints are known. */
  currentTeamId?: string | null;
  policy?: Partial<SuspensionPolicy>;
}

export interface ReconcileDiff {
  creates: DerivedSuspension[];
  updates: DerivedSuspension[];
  /** Existing deterministic suspensions that no longer derive (e.g. corrected cards). */
  voided: string[];
}

function isDeleted(row: { deletedAt?: unknown }): boolean {
  return row.deletedAt != null;
}

function resolvePolicy(policy?: Partial<SuspensionPolicy>): SuspensionPolicy {
  const merged = { ...DEFAULT_SUSPENSION_POLICY, ...(policy ?? {}) };
  if (!Number.isFinite(merged.yellowsPerBan) || merged.yellowsPerBan < 1) {
    merged.yellowsPerBan = DEFAULT_SUSPENSION_POLICY.yellowsPerBan;
  }
  if (!Number.isFinite(merged.redBanMatches) || merged.redBanMatches < 1) {
    merged.redBanMatches = 1;
  }
  if (!Number.isFinite(merged.yellowBanMatches) || merged.yellowBanMatches < 1) {
    merged.yellowBanMatches = 1;
  }
  return merged;
}

function compareMatches(a: MatchEvent, b: MatchEvent): number {
  // Kickoff is the only signal that orders matches across seasons (match days
  // restart at 1 each season). Fall back to match day for legacy rows.
  if (a.kickoffAt != null && b.kickoffAt != null && a.kickoffAt !== b.kickoffAt) {
    return a.kickoffAt - b.kickoffAt;
  }
  if (a.matchDay !== b.matchDay) return a.matchDay - b.matchDay;
  const ak = a.kickoffAt ?? Number.POSITIVE_INFINITY;
  const bk = b.kickoffAt ?? Number.POSITIVE_INFINITY;
  if (ak !== bk) return ak - bk;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function sortCards(cards: CardEvent[]): CardEvent[] {
  return [...cards].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Is the player registered to one of the clubs contesting this match? */
function clubsContesting(match: MatchEvent): string[] {
  return [match.homeTeamId, match.awayTeamId].filter(Boolean);
}

/**
 * Which club was the player registered to at the moment of this match?
 * Uses the stint covering the match kickoff; falls back to the current club.
 * When kickoff is unknown the current club is used.
 */
export function clubAtMatch(
  match: MatchEvent,
  stints: ClubStint[],
  currentTeamId: string | null | undefined,
): string | null {
  if (!stints || stints.length === 0) return currentTeamId ?? null;
  if (match.kickoffAt == null) return currentTeamId ?? null;

  const t = match.kickoffAt;
  // Walk newest-first so the latest stint wins when legacy history overlaps.
  for (let i = stints.length - 1; i >= 0; i--) {
    const stint = stints[i];
    const joined = stint.joinedAt ?? Number.NEGATIVE_INFINITY;
    const left = stint.leftAt ?? Number.POSITIVE_INFINITY;
    if (t >= joined && t < left) return stint.teamId;
  }
  // Kickoff before the first known stint or after the last closed one: the
  // safest interpretation is that they were not registered to a contesting
  // club at that moment, so fall back to the current club only when the stint
  // data cannot place them at all.
  return currentTeamId ?? null;
}

function baseSuspensionId(
  playerId: string,
  triggerMatchId: string,
  reason: SuspensionReason,
): string {
  return `${playerId}__${triggerMatchId}__${reason}`;
}

/**
 * Derive the (unserved-count-agnostic) bans a player has accrued in a league.
 * Ordering is deterministic: matchDay, then kickoff, then match id.
 */
export function deriveBans(input: DeriveInput): DerivedBan[] {
  const policy = resolvePolicy(input.policy);
  const leagueMatches = input.matches
    .filter((m) => !isDeleted(m) && (m.leagueId == null || m.leagueId === input.leagueId))
    .sort(compareMatches);

  const matchById = new Map<string, MatchEvent>();
  leagueMatches.forEach((m) => matchById.set(m.id, m));

  const reds = sortCards(
    input.redCards.filter(
      (c) => c.playerId === input.playerId && !isDeleted(c) && matchById.has(c.matchId),
    ),
  );
  const yellows = sortCards(
    input.yellowCards.filter(
      (c) => c.playerId === input.playerId && !isDeleted(c) && matchById.has(c.matchId),
    ),
  );

  const redsByMatch = new Map<string, CardEvent[]>();
  for (const card of reds) {
    const list = redsByMatch.get(card.matchId) ?? [];
    list.push(card);
    redsByMatch.set(card.matchId, list);
  }

  const usedIds = new Set<string>();
  const bans: DerivedBan[] = [];

  const pushBan = (
    reason: SuspensionReason,
    match: MatchEvent,
    matchesBanned: number,
    teamId: string | null,
  ) => {
    const base = baseSuspensionId(input.playerId, match.id, reason);
    let id = base;
    let n = 2;
    while (usedIds.has(id)) id = `${base}__${n++}`;
    usedIds.add(id);
    bans.push({
      id,
      playerId: input.playerId,
      leagueId: input.leagueId,
      reason,
      triggerMatchId: match.id,
      triggerMatchDay: match.matchDay,
      triggerKickoffAt: match.kickoffAt,
      triggerTeamId: teamId,
      matchesBanned,
    });
  };

  // ── Red cards: one ban per sending-off ─────────────────────────────────
  for (const card of reds) {
    const match = matchById.get(card.matchId)!;
    pushBan("red_card", match, policy.redBanMatches, card.teamId ?? null);
  }

  // ── Yellow accumulation: every Nth yellow triggers a ban ───────────────
  // Accumulation resets between seasons (bans themselves still carry over),
  // so count per season bucket rather than one running league-wide total.
  const yellowCountBySeason = new Map<string, number>();
  for (const match of leagueMatches) {
    const matchReds = redsByMatch.get(match.id) ?? [];
    const excludeYellows =
      matchReds.length > 0 &&
      !policy.secondYellowCountsTowardAccumulation &&
      (matchReds.some((r) => r.reason === "second_yellow") ||
        matchReds.some((r) => r.reason == null));

    if (excludeYellows) continue;

    const seasonKey = match.seasonId ?? "";
    let yellowCount = yellowCountBySeason.get(seasonKey) ?? 0;

    for (const card of yellows) {
      if (card.matchId !== match.id) continue;
      yellowCount += 1;
      if (yellowCount % policy.yellowsPerBan === 0) {
        pushBan(
          "yellow_accumulation",
          match,
          policy.yellowBanMatches,
          card.teamId ?? null,
        );
      }
    }

    yellowCountBySeason.set(seasonKey, yellowCount);
  }

  return bans;
}

/**
 * Compute how much of each ban has been served. A ban is served by the
 * player's team's PLAYED matches that occur after the trigger match, where
 * the player was registered to a contesting club.
 *
 * Multiple bans are served sequentially in trigger order ("sum" policy):
 * the first ban consumes the next N eligible matches, the next ban the
 * following N, and so on. This is idempotent and resilient to match edits,
 * reorders, deletions and transfers.
 */
export function buildSuspensions(input: DeriveInput): DerivedSuspension[] {
  const bans = deriveBans(input);
  const ordered = input.matches
    .filter((m) => !isDeleted(m) && (m.leagueId == null || m.leagueId === input.leagueId))
    .sort(compareMatches);

  const indexById = new Map<string, number>();
  ordered.forEach((m, i) => indexById.set(m.id, i));

  const stints = input.stints ?? [];
  const consumed = new Set<string>();

  const orderedBans = [...bans].sort((a, b) => {
    const ai = indexById.get(a.triggerMatchId) ?? Number.POSITIVE_INFINITY;
    const bi = indexById.get(b.triggerMatchId) ?? Number.POSITIVE_INFINITY;
    if (ai !== bi) return ai - bi;
    return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
  });

  return orderedBans.map((ban) => {
    const triggerIndex = indexById.get(ban.triggerMatchId);
    const servedMatchIds: string[] = [];

    if (triggerIndex != null) {
      for (
        let i = triggerIndex + 1;
        i < ordered.length && servedMatchIds.length < ban.matchesBanned;
        i++
      ) {
        const match = ordered[i];
        if (match.status !== "played") continue;
        if (consumed.has(match.id)) continue;

        const club = clubAtMatch(match, stints, input.currentTeamId);
        if (!club) continue;
        if (!clubsContesting(match).includes(club)) continue;

        servedMatchIds.push(match.id);
        consumed.add(match.id);
      }
    }

    const served = servedMatchIds.length;
    const active = served < ban.matchesBanned;
    return {
      ...ban,
      matchesServed: served,
      servedMatchIds,
      active,
      status: active ? "active" : "served",
    };
  });
}

/** The id a derived suspension will be stored under. */
export function derivedSuspensionId(
  playerId: string,
  triggerMatchId: string,
  reason: SuspensionReason,
): string {
  return baseSuspensionId(playerId, triggerMatchId, reason);
}

/**
 * The key used to recognise a stored suspension across reconciliation.
 *
 * Deterministic ids (including the `__2`-style suffix used when a player has
 * two bans from the same match + reason) must keep their exact stored id, or
 * overriding the second ban would also suppress the first. Legacy documents
 * with non-deterministic ids fall back to the canonical key so overrides still
 * survive a recompute.
 */
export function existingSuspensionKey(s: {
  id: string;
  playerId: string;
  triggerMatchId: string;
  reason: SuspensionReason;
}): string {
  const base = baseSuspensionId(s.playerId, s.triggerMatchId, s.reason);
  if (s.id === base || s.id.startsWith(`${base}__`)) return s.id;
  return base;
}

export interface ExistingSuspensionRecord {
  id: string;
  status?: SuspensionStatus;
  active?: boolean;
  /**
   * The canonical (player + trigger match + reason) key. Legacy documents have
   * non-deterministic ids, so overrides must be matched by this key.
   */
  key?: string;
}

/**
 * Diff derived suspensions against what is stored.
 * Overridden suspensions are never resurrected or auto-voided. Legacy docs
 * (non-deterministic ids) are matched to derived bans by their canonical key.
 */
export function diffSuspensions(
  existing: ExistingSuspensionRecord[],
  next: DerivedSuspension[],
): ReconcileDiff {
  const existingById = new Map(existing.map((e) => [e.id, e]));
  const nextById = new Map(next.map((n) => [n.id, n]));

  const overriddenKeys = new Set<string>();
  for (const e of existing) {
    if (e.status !== "overridden") continue;
    if (e.key) overriddenKeys.add(e.key);
  }

  const creates: DerivedSuspension[] = [];
  const updates: DerivedSuspension[] = [];

  for (const n of next) {
    if (overriddenKeys.has(n.id)) continue;
    const e = existingById.get(n.id);
    if (e?.status === "overridden") continue;
    if (!e) creates.push(n);
    else updates.push(n);
  }

  const voided: string[] = [];
  for (const e of existing) {
    if (e.status === "overridden" || e.status === "voided") continue;
    if (!nextById.has(e.id)) voided.push(e.id);
  }

  return { creates, updates, voided };
}

/** Is this suspension currently blocking selection? */
export function isActiveSuspension(s: {
  active?: boolean;
  status?: SuspensionStatus;
  matchesServed: number;
  matchesBanned: number;
}): boolean {
  if (s.status === "overridden" || s.status === "voided") return false;
  if (s.active === false) return false;
  return s.matchesServed < s.matchesBanned;
}

/**
 * Decide whether a stored suspension belongs to a league.
 *
 * Stored suspensions are queried by `playerId` (needed to find legacy rows that
 * predate `leagueId`), so callers must scope them before diffing or blocking —
 * otherwise reconciling league A could void league B's bans for the same player.
 * Rows with a `leagueId` are scoped by it; legacy rows without one are scoped by
 * whether their trigger match belongs to the league.
 */
export function suspensionBelongsToLeague(
  s: { leagueId?: string | null; triggerMatchId?: string | null },
  leagueId: string,
  leagueMatchIds: ReadonlySet<string>,
): boolean {
  if (s.leagueId) return s.leagueId === leagueId;
  return !!s.triggerMatchId && leagueMatchIds.has(s.triggerMatchId);
}

/** Human-readable reason used in API errors. */
export function describeBanReason(reason: SuspensionReason): string {
  return reason === "red_card" ? "red card" : "yellow card accumulation";
}
