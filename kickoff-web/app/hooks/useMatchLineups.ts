'use client';
// app/hooks/useMatchLineups.ts

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthContext } from '@/app/context/AuthContext';
import { useToast } from './use-toast';
import { useLeagueSettings } from './use-leagueSettings';
import { getActiveSuspensions, type Suspension } from '@/lib/suspensions';
import {
  isLineupLocked,
  resolveKickoffAt,
  type KickoffInput,
} from '@/lib/kickoff';
import {
  canTransition,
  decideSubmitOutcome,
  matchLineupId,
  validateLineup,
  type MatchLineup,
  type TeamLineupSnapshot,
} from '@/lib/matchLineups';

const MATCH_LINEUPS_KEY = (matchId: string) => ['match_lineups', matchId] as const;

export interface MatchLineups {
  home: MatchLineup | null;
  away: MatchLineup | null;
}

/**
 * Reads both team lineups for a match.
 * Lineup docs use the deterministic id `${matchId}_${teamId}` (from the
 * match's own home/away teams), so no list permission or leagueId query is
 * needed — a lineup is scoped by construction to its match, which belongs to
 * exactly one league. Returns null for a team with no lineup yet (no error).
 */
export function useMatchLineups(matchId: string) {
  const query = useQuery({
    queryKey: MATCH_LINEUPS_KEY(matchId),
    queryFn: async (): Promise<MatchLineups> => {
      const matchSnap = await getDoc(doc(db, 'matches', matchId));
      if (!matchSnap.exists()) return { home: null, away: null };
      const match = matchSnap.data();

      const [homeSnap, awaySnap] = await Promise.all([
        match.homeTeamId
          ? getDoc(doc(db, 'match_lineups', matchLineupId(matchId, match.homeTeamId)))
          : null,
        match.awayTeamId
          ? getDoc(doc(db, 'match_lineups', matchLineupId(matchId, match.awayTeamId)))
          : null,
      ]);

      return {
        home: homeSnap && homeSnap.exists() ? (homeSnap.data() as MatchLineup) : null,
        away: awaySnap && awaySnap.exists() ? (awaySnap.data() as MatchLineup) : null,
      };
    },
    enabled: !!matchId,
    staleTime: 1000 * 60 * 2,
  });

  return {
    home: query.data?.home ?? null,
    away: query.data?.away ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}

function blockingSuspensionIds(suspensions: Suspension[]): string[] {
  return suspensions
    .filter((s) => s.active && s.matchesServed < s.matchesBanned)
    .map((s) => s.playerId);
}

async function fetchRosterIds(teamId: string): Promise<string[]> {
  const [byTeamId, byTeam_id] = await Promise.all([
    getDocs(query(collection(db, 'players'), where('teamId', '==', teamId))),
    getDocs(query(collection(db, 'players'), where('team_id', '==', teamId))),
  ]);

  const ids = new Set<string>();
  for (const snap of [byTeamId, byTeam_id]) {
    for (const d of snap.docs) {
      if (d.data().deletedAt != null) continue;
      ids.add(d.id);
    }
  }
  return Array.from(ids);
}

type LineupContextMatch = KickoffInput & {
  status?: string;
  leagueId?: string | null;
  deletedAt?: unknown;
};

async function loadLineupContext(
  matchId: string,
  teamId: string,
  fallbackLeagueId: string | null,
) {
  const lineupRef = doc(db, 'match_lineups', matchLineupId(matchId, teamId));
  const [lineupSnap, teamSnap, matchSnap] = await Promise.all([
    getDoc(lineupRef),
    getDoc(doc(db, 'teams', teamId)),
    getDoc(doc(db, 'matches', matchId)),
  ]);

  if (!lineupSnap.exists()) throw new Error('Lineup not found.');
  if (!teamSnap.exists()) throw new Error('Team not found.');
  if (!matchSnap.exists()) throw new Error('Match not found.');

  const match = matchSnap.data() as LineupContextMatch;
  if (match.deletedAt != null) throw new Error('Match not found.');

  const leagueId =
    (match.leagueId as string | undefined) ?? fallbackLeagueId ?? null;
  const teamData = teamSnap.data() as Record<string, unknown>;
  const team: TeamLineupSnapshot = {
    formation: (teamData.formation as string | null | undefined) ?? null,
    lineup: (teamData.lineup as string[] | null | undefined) ?? null,
  };

  const [rosterIds, suspensions] = await Promise.all([
    fetchRosterIds(teamId),
    getActiveSuspensions(leagueId),
  ]);

  return {
    lineupRef,
    lineup: lineupSnap.data() as MatchLineup,
    team,
    match,
    leagueId,
    rosterIds,
    suspendedIds: blockingSuspensionIds(suspensions),
  };
}

function assertValidLineup(
  lineup: MatchLineup,
  rosterIds: string[],
  suspendedIds: string[],
) {
  const result = validateLineup(
    { formation: lineup.formation, lineup: lineup.lineup },
    rosterIds,
    suspendedIds,
  );
  if (!result.valid) {
    throw new Error(result.errors.join('; '));
  }
}

export interface SubmitLineupInput {
  matchId: string;
  teamId: string;
}

export interface ApproveLineupInput {
  matchId: string;
  teamId: string;
}

export interface RejectLineupInput {
  matchId: string;
  teamId: string;
  reason: string;
}

export function useSubmitLineup() {
  const queryClient = useQueryClient();
  const { user, role, teamId: userTeamId, leagueId } = useAuthContext();
  const { settings } = useLeagueSettings();

  return useMutation({
    mutationFn: async ({
      matchId,
      teamId,
    }: SubmitLineupInput): Promise<'confirmed' | 'pending'> => {
      if (!user?.uid) throw new Error('You must be signed in to submit a lineup.');
      if (role !== 'team_manager' || userTeamId !== teamId) {
        throw new Error('Only the team manager can submit this lineup.');
      }

      const context = await loadLineupContext(matchId, teamId, leagueId);
      const { lineup, team, match } = context;

      if (match.status === 'played') {
        throw new Error('This match has already been played.');
      }
      if (lineup.status === 'pending') {
        throw new Error('This lineup is already pending approval.');
      }
      if (lineup.status !== 'draft') {
        throw new Error('Only draft lineups can be submitted.');
      }
      if (
        isLineupLocked(resolveKickoffAt(match), settings.lineupLockHours)
      ) {
        throw new Error('Lineups are locked: the deadline has passed.');
      }

      assertValidLineup(lineup, context.rosterIds, context.suspendedIds);

      const outcome = decideSubmitOutcome(lineup, team);
      if (
        !canTransition({
          actorRole: 'team_manager',
          from: lineup.status,
          to: outcome,
          unchangedFromTeamCurrent: outcome === 'confirmed',
        })
      ) {
        throw new Error('That lineup transition is not allowed.');
      }

      await updateDoc(context.lineupRef, {
        status: outcome,
        submittedBy: user.uid,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        ...(outcome === 'confirmed'
          ? { confirmedBy: user.uid, confirmedAt: serverTimestamp() }
          : {}),
      });

      queryClient.invalidateQueries({ queryKey: MATCH_LINEUPS_KEY(matchId) });
      return outcome;
    },
  });
}

export function useApproveLineup() {
  const queryClient = useQueryClient();
  const { user, role, leagueId } = useAuthContext();

  return useMutation({
    mutationFn: async ({ matchId, teamId }: ApproveLineupInput) => {
      if (!user?.uid) throw new Error('You must be signed in to approve a lineup.');
      if (role !== 'league_manager' && role !== 'admin') {
        throw new Error('Only a league manager can approve lineups.');
      }

      const context = await loadLineupContext(matchId, teamId, leagueId);
      const { lineup, match } = context;

      if (match.status === 'played') {
        throw new Error('This match has already been played.');
      }

      assertValidLineup(lineup, context.rosterIds, context.suspendedIds);

      if (
        !canTransition({
          actorRole: role,
          from: lineup.status,
          to: 'confirmed',
          unchangedFromTeamCurrent: false,
        })
      ) {
        throw new Error('That lineup transition is not allowed.');
      }

      const batch = writeBatch(db);
      batch.update(context.lineupRef, {
        status: 'confirmed',
        approvedBy: user.uid,
        approvedAt: serverTimestamp(),
        confirmedBy: user.uid,
        confirmedAt: serverTimestamp(),
        rejectedReason: null,
        rejectedBy: null,
        rejectedAt: null,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'teams', teamId), {
        formation: lineup.formation,
        lineup: lineup.lineup,
      });
      await batch.commit();

      queryClient.invalidateQueries({ queryKey: MATCH_LINEUPS_KEY(matchId) });
      queryClient.invalidateQueries({ queryKey: ['teams'] });
      return matchId;
    },
  });
}

export function useRejectLineup() {
  const queryClient = useQueryClient();
  const { user, role, leagueId } = useAuthContext();

  return useMutation({
    mutationFn: async ({ matchId, teamId, reason }: RejectLineupInput) => {
      if (!user?.uid) throw new Error('You must be signed in to reject a lineup.');
      if (role !== 'league_manager' && role !== 'admin') {
        throw new Error('Only a league manager can reject lineups.');
      }

      const trimmed = reason.trim();
      if (trimmed.length < 5) {
        throw new Error('A rejection reason of at least 5 characters is required.');
      }

      const context = await loadLineupContext(matchId, teamId, leagueId);
      const { lineup } = context;

      if (lineup.status !== 'pending') {
        throw new Error('Only pending lineups can be rejected.');
      }
      if (
        !canTransition({
          actorRole: role,
          from: lineup.status,
          to: 'draft',
          unchangedFromTeamCurrent: false,
        })
      ) {
        throw new Error('That lineup transition is not allowed.');
      }

      await updateDoc(context.lineupRef, {
        status: 'draft',
        rejectedBy: user.uid,
        rejectedAt: serverTimestamp(),
        rejectedReason: trimmed,
        updatedAt: serverTimestamp(),
      });

      queryClient.invalidateQueries({ queryKey: MATCH_LINEUPS_KEY(matchId) });
      return matchId;
    },
  });
}

export interface SaveLineupDraftInput {
  matchId: string;
  teamId: string;
  formation: string | null;
  lineup: string[] | null;
  /** League-manager note when saving after the lock window. */
  lateEdit?: { note: string } | null;
}

/**
 * Creates or updates a team's lineup for a match.
 *
 * All writes go through `/api/lineups/save`, which authenticates the caller,
 * enforces the role + lock rules, and derives suspensions server-side. Direct
 * Firestore writes are denied by security rules.
 */
export function useSaveLineupDraft() {
  const queryClient = useQueryClient();
  const { user, role } = useAuthContext();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({
      matchId,
      teamId,
      formation,
      lineup,
      lateEdit,
    }: SaveLineupDraftInput) => {
      if (!user?.uid) throw new Error('You must be signed in to save a lineup.');

      if (role === 'team_manager') {
        const current = await getDoc(
          doc(db, 'match_lineups', matchLineupId(matchId, teamId)),
        );
        if (current.exists() && current.data()?.status === 'pending') {
          throw new Error('This lineup is pending approval and cannot be edited.');
        }
      }

      const token = await user.getIdToken();
      const res = await fetch('/api/lineups/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          matchId,
          teamId,
          formation,
          lineup: lineup ?? [],
          // Saving always returns the lineup to draft; editing a confirmed
          // lineup therefore requires a fresh submission.
          status: 'draft',
          lateEdit: lateEdit ?? null,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? 'Failed to save lineup.');
      }
      return matchId;
    },
    onSuccess: (matchId) => {
      queryClient.invalidateQueries({ queryKey: MATCH_LINEUPS_KEY(matchId) });
      queryClient.invalidateQueries({ queryKey: ['suspensions'] });
      toast({ title: 'Lineup saved', description: 'The lineup was saved.' });
    },
    onError: (error: Error) => {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    },
  });
}
