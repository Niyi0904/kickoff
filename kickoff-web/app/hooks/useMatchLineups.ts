'use client';
// app/hooks/useMatchLineups.ts

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthContext } from '@/app/context/AuthContext';
import { useToast } from './use-toast';
import { matchLineupId, type MatchLineup } from '@/lib/matchLineups';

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
  const { user } = useAuthContext();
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
