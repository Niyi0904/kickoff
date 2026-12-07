// lib/matchLineupPermissions.ts
// Pure UI-permission helper for the per-match lineup editor.
// No React, no Firebase — portable and safe to reuse.
//
// This only controls whether the UI offers an edit affordance. The
// Firestore security rules on match_lineups are the real enforcement.

import type { LineupStatus } from "./matchLineups";

export type MatchLineupRole =
  | "league_manager"
  | "team_manager"
  | "player"
  | "admin"
  | "user"
  | null
  | undefined;

export type MatchLineupStatus = "upcoming" | "live" | "played";

function isLeagueManagerRole(role: MatchLineupRole): boolean {
  return role === "league_manager" || role === "admin";
}

function isOwnTeamManager(
  role: MatchLineupRole,
  userTeamId: string | null | undefined,
  targetTeamId: string,
): boolean {
  return role === "team_manager" && !!userTeamId && userTeamId === targetTeamId;
}

export interface CanEditLineupInput {
  role: MatchLineupRole;
  userTeamId?: string | null;
  targetTeamId: string;
  matchStatus: MatchLineupStatus;
  /** True when the kickoff lock window has closed. */
  locked?: boolean;
}

export function canEditLineup({
  role,
  userTeamId,
  targetTeamId,
  matchStatus,
  locked = false,
}: CanEditLineupInput): boolean {
  if (matchStatus === "played") return false;

  if (isLeagueManagerRole(role)) return true;

  if (role === "team_manager") {
    return isOwnTeamManager(role, userTeamId, targetTeamId) && !locked;
  }

  return false;
}

export interface LineupEditNeedsNoteInput {
  role: MatchLineupRole;
  locked: boolean;
}

/**
 * A league manager saving after the lock must supply a note.
 * Team managers never reach this state (the edit affordance is hidden).
 */
export function lineupEditNeedsNote({
  role,
  locked,
}: LineupEditNeedsNoteInput): boolean {
  return locked && isLeagueManagerRole(role);
}

export interface LineupActionsInput {
  role: MatchLineupRole;
  userTeamId?: string | null;
  targetTeamId: string;
  status: LineupStatus | null;
  matchStatus: MatchLineupStatus;
  locked?: boolean;
  hasLineup: boolean;
}

export interface LineupActions {
  canEdit: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canConfirmDraft: boolean;
  canCopyNote: boolean;
}

/**
 * UI actions for one match-lineup card. This only decides which controls are
 * visible; Firestore rules and the mutation hooks are the real enforcement.
 */
export function lineupActions({
  role,
  userTeamId,
  targetTeamId,
  status,
  matchStatus,
  locked = false,
  hasLineup,
}: LineupActionsInput): LineupActions {
  const active = matchStatus !== "played";
  const manager = isLeagueManagerRole(role);
  const ownTeamManager = isOwnTeamManager(role, userTeamId, targetTeamId);

  return {
    canEdit:
      active &&
      (manager || (ownTeamManager && !locked && status !== "pending")),
    canSubmit:
      active &&
      ownTeamManager &&
      !locked &&
      status === "draft" &&
      hasLineup,
    canReview: active && manager && status === "pending" && hasLineup,
    canConfirmDraft: active && manager && status === "draft" && hasLineup,
    canCopyNote: active && ownTeamManager && status === "pending" && hasLineup,
  };
}

export type LineupView = "match-lineup" | "team-current" | "frozen" | "none";

export interface ResolveLineupViewInput {
  role: MatchLineupRole;
  userTeamId?: string | null;
  targetTeamId: string;
  matchStatus: MatchLineupStatus;
  matchLineup: { status: LineupStatus } | null;
  hasTeamCurrentLineup: boolean;
  hasFrozenLineup?: boolean;
}

/**
 * Decide what a viewer sees for one team's side of a match.
 *
 * - League managers and the team manager of that team see any existing
 *   match lineup; otherwise the team's current lineup on upcoming matches.
 * - Everyone else only sees a match lineup once it is confirmed; before
 *   that they see the team's current lineup on upcoming matches.
 * - Played matches show only the frozen snapshot, or nothing if it is missing.
 */
export function resolveLineupView({
  role,
  userTeamId,
  targetTeamId,
  matchStatus,
  matchLineup,
  hasTeamCurrentLineup,
  hasFrozenLineup = false,
}: ResolveLineupViewInput): LineupView {
  if (matchStatus === "played") {
    return hasFrozenLineup ? "frozen" : "none";
  }

  const privileged =
    isLeagueManagerRole(role) ||
    isOwnTeamManager(role, userTeamId, targetTeamId);

  const matchLineupVisible =
    !!matchLineup && (privileged || matchLineup.status === "confirmed");

  if (matchLineupVisible) return "match-lineup";

  if (matchStatus === "upcoming" && hasTeamCurrentLineup) {
    return "team-current";
  }

  return "none";
}
