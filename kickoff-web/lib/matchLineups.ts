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
  /** League-manager override note when saving after the lock window. */
  lateEditNote?: string;
  lateEditBy?: string;
  lateEditAt?: Timestamp | FieldValue | null;
}

/** Deterministic document id for a team's lineup in a match. */
export function matchLineupId(matchId: string, teamId: string): string {
  return `${matchId}_${teamId}`;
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