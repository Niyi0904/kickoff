// lib/matchLineups.ts
// Pure logic for the per-match lineup data layer.
// No React, no Firebase — testable in isolation.

import type { Timestamp, FieldValue } from "firebase/firestore";

export type LineupStatus = "draft" | "pending" | "confirmed";

// The formation/lineup shape is deliberately the same as Team.formation/lineup:
//   formation: "4-3-3" style string (null when unset)
//   lineup:    player id per slot, index-aligned with FORMATIONS[formation]
//              (order IS meaningful — slot i is the position at slot index i)
export interface LineupSnapshot {
  formation: string | null;
  lineup: string[] | null;
}

export interface MatchLineup extends LineupSnapshot {
  leagueId: string | null;
  /** Season the lineup belongs to; legacy lineups fall back to the match's. */
  seasonId?: string | null;
  matchId: string;
  teamId: string;
  status: LineupStatus;
  baseFormation: string | null;
  baseLineup: string[] | null;
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
  confirmedBy: string | null;
  confirmedAt: unknown;
  approvedBy: string | null;
  approvedAt: unknown;
  rejectedReason: string | null;
  submittedBy?: string | null;
  submittedAt?: unknown;
  rejectedBy?: string | null;
  rejectedAt?: unknown;
  /** League-manager override note when saving after the lock window. */
  lateEditNote?: string;
  lateEditBy?: string;
  lateEditAt?: Timestamp | FieldValue | null;
}

export type FrozenLineupSource =
  | "confirmed"
  | "pending"
  | "draft"
  | "team-current";

export interface FrozenLineupPlayer {
  name: string;
  number?: number | string;
  position?: string;
}

export interface FrozenTeamLineup {
  teamId: string;
  formation: string | null;
  lineup: string[] | null;
  source: FrozenLineupSource;
  /** ISO-8601 timestamp captured when the match was frozen. */
  frozenAt: string;
  players: Record<string, FrozenLineupPlayer>;
}

export interface FrozenLineups {
  home: FrozenTeamLineup;
  away: FrozenTeamLineup;
}

export interface BuildFrozenTeamLineupInput {
  team: {
    id: string;
    formation?: string | null;
    lineup?: string[] | null;
  };
  matchLineup: {
    formation?: string | null;
    lineup?: string[] | null;
    status: LineupStatus;
  } | null;
  playersById: ReadonlyMap<string, FrozenLineupPlayer>;
  /** ISO-8601 timestamp captured when the match was frozen. */
  frozenAt: string;
}

/** Deterministic document id for a team's lineup in a match. */
export function matchLineupId(matchId: string, teamId: string): string {
  return `${matchId}_${teamId}`;
}

/**
 * Freeze one team's effective lineup for a played match.
 *
 * A match lineup wins over the team's current formation/lineup. The players
 * map is a snapshot of only the players selected in the chosen lineup.
 */
export function buildFrozenTeamLineup({
  team,
  matchLineup,
  playersById,
  frozenAt,
}: BuildFrozenTeamLineupInput): FrozenTeamLineup {
  const formation = matchLineup
    ? matchLineup.formation ?? null
    : team.formation ?? null;
  const lineup = matchLineup
    ? matchLineup.lineup ?? null
    : team.lineup ?? null;
  const source: FrozenLineupSource = matchLineup
    ? matchLineup.status
    : "team-current";

  const players: Record<string, FrozenLineupPlayer> = {};
  for (const playerId of lineup ?? []) {
    if (!playerId || players[playerId]) continue;

    const player = playersById.get(playerId);
    const name =
      player && typeof player.name === "string" && player.name.trim()
        ? player.name
        : "Unknown player";
    const snapshot: FrozenLineupPlayer = { name };

    if (
      player &&
      (typeof player.number === "number" || typeof player.number === "string")
    ) {
      snapshot.number = player.number;
    }
    if (
      player &&
      typeof player.position === "string" &&
      player.position.trim()
    ) {
      snapshot.position = player.position;
    }

    players[playerId] = snapshot;
  }

  return {
    teamId: team.id,
    formation,
    lineup,
    source,
    frozenAt,
    players,
  };
}

export type FreezeDecision = "freeze" | "clear" | "none";

export interface ShouldFreezeInput {
  previousStatus: string | null | undefined;
  nextStatus: string | null | undefined;
  alreadyFrozen: boolean;
}

/** Decide whether a match status write should freeze or clear its snapshot. */
export function shouldFreeze({
  previousStatus,
  nextStatus,
  alreadyFrozen,
}: ShouldFreezeInput): FreezeDecision {
  if (previousStatus === "played" && nextStatus !== "played") {
    return "clear";
  }
  if (
    previousStatus !== "played" &&
    nextStatus === "played" &&
    !alreadyFrozen
  ) {
    return "freeze";
  }
  return "none";
}

interface SeedTeamInput {
  id: string;
  formation?: string | null;
  lineup?: string[] | null;
}

interface SeedMatchInput {
  id: string;
  leagueId?: string | null;
}

/**
 * Build a fresh "draft" lineup copied from the team's current
 * formation/lineup. The base snapshot captures the team default at
 * creation time so lineupsEqual/hasChangedFromBase can detect edits.
 */
export function seedLineupFromTeam(
  team: SeedTeamInput,
  match: SeedMatchInput,
  createdBy: string,
): MatchLineup {
  const formation = team.formation ?? null;
  const lineup = team.lineup ?? null;
  return {
    leagueId: match.leagueId ?? null,
    matchId: match.id,
    teamId: team.id,
    formation,
    lineup,
    status: "draft",
    baseFormation: formation,
    baseLineup: lineup,
    createdBy,
    createdAt: null,
    updatedAt: null,
    confirmedBy: null,
    confirmedAt: null,
    approvedBy: null,
    approvedAt: null,
    rejectedReason: null,
  };
}

/**
 * Lineup slots are positional (index-aligned with FORMATIONS[formation]),
 * so equality is order-sensitive: two lineups are equal only when the same
 * player occupies the same slot.
 */
export function lineupsEqual(a: LineupSnapshot, b: LineupSnapshot): boolean {
  if (a.formation !== b.formation) return false;
  if (a.lineup === b.lineup) return true;
  if (a.lineup === null || b.lineup === null) return false;
  if (a.lineup.length !== b.lineup.length) return false;
  for (let i = 0; i < a.lineup.length; i++) {
    if (a.lineup[i] !== b.lineup[i]) return false;
  }
  return true;
}

/** Has the lineup diverged from the base snapshot captured at creation? */
export function hasChangedFromBase(lineup: MatchLineup): boolean {
  return !lineupsEqual(
    { formation: lineup.formation, lineup: lineup.lineup },
    { formation: lineup.baseFormation, lineup: lineup.baseLineup },
  );
}

export interface TeamLineupSnapshot {
  formation?: string | null;
  lineup?: string[] | null;
}

/** Is this match lineup identical to the team's current formation/lineup? */
export function lineupMatchesTeamCurrent(
  lineup: LineupSnapshot,
  team: TeamLineupSnapshot,
): boolean {
  return lineupsEqual(
    { formation: lineup.formation, lineup: lineup.lineup },
    { formation: team.formation ?? null, lineup: team.lineup ?? null },
  );
}

/** Identical lineups confirm immediately; changed lineups need approval. */
export function decideSubmitOutcome(
  lineup: LineupSnapshot,
  team: TeamLineupSnapshot,
): "confirmed" | "pending" {
  return lineupMatchesTeamCurrent(lineup, team) ? "confirmed" : "pending";
}

/**
 * Whether a team manager may save over an existing lineup in this status.
 * A pending lineup is frozen; confirmed lineups can be reopened to draft.
 */
export function canTeamManagerSaveOverStatus(
  status: LineupStatus | null,
): boolean {
  return status === null || status === "draft" || status === "confirmed";
}

export type LineupActorRole =
  | "team_manager"
  | "league_manager"
  | "admin"
  | "player"
  | "user"
  | null
  | undefined;

export interface CanTransitionInput {
  actorRole: LineupActorRole;
  from: LineupStatus;
  to: LineupStatus;
  /** True when the proposed lineup equals the team's current lineup. */
  unchangedFromTeamCurrent: boolean;
}

/**
 * Pure state-machine check for lineup status transitions.
 *
 * Team managers: draft -> draft/pending/confirmed (pending/confirmed only
 * when the team-current comparison agrees), confirmed -> draft, and never
 * out of pending.
 *
 * League managers: any -> confirmed, any -> draft, and draft -> pending.
 */
export function canTransition({
  actorRole,
  from,
  to,
  unchangedFromTeamCurrent,
}: CanTransitionInput): boolean {
  if (actorRole === "league_manager" || actorRole === "admin") {
    if (to === "confirmed" || to === "draft") return true;
    if (to === "pending") return from === "draft";
    return false;
  }

  if (actorRole === "team_manager") {
    if (from === "pending") return false;

    if (to === "draft") {
      return from === "draft" || from === "confirmed";
    }
    if (to === "pending") {
      return from === "draft" && !unchangedFromTeamCurrent;
    }
    if (to === "confirmed") {
      return from === "draft" && unchangedFromTeamCurrent;
    }
    return false;
  }

  return false;
}

export interface LineupValidation {
  valid: boolean;
  errors: string[];
}

/**
 * Validate a lineup against its team's roster:
 *  - every required slot is filled
 *  - no player appears more than once
 *  - every player belongs to the team
 *  - no suspended player is selected (when a suspension list is supplied)
 */
export function validateLineup(
  lineup: LineupSnapshot,
  teamPlayerIds: string[],
  suspendedPlayerIds?: readonly string[],
): LineupValidation {
  const errors: string[] = [];

  if (lineup.lineup === null || lineup.lineup.length === 0) {
    return { valid: false, errors: ["lineup is missing"] };
  }

  const suspended = suspendedPlayerIds
    ? new Set(suspendedPlayerIds)
    : null;
  const seen = new Set<string>();
  lineup.lineup.forEach((playerId, slotIndex) => {
    if (playerId === "") {
      errors.push(`slot ${slotIndex + 1} is empty`);
      return;
    }
    if (seen.has(playerId)) {
      errors.push(`player ${playerId} appears more than once`);
      return;
    }
    seen.add(playerId);
    if (!teamPlayerIds.includes(playerId)) {
      errors.push(`player ${playerId} is not on this team`);
    }
    if (suspended && suspended.has(playerId)) {
      errors.push(`player ${playerId} is suspended`);
    }
  });

  return { valid: errors.length === 0, errors };
}