'use client';
// app/hooks/useSuspensions.ts

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthContext } from '@/app/context/AuthContext';
import {
  getActiveSuspensions,
  getPlayerSuspensions,
  overrideSuspension,
  checkPlayerSuspension,
  type Suspension,
  type SuspensionCheck,
} from '@/lib/suspensions';
import { queueSuspensionReconcile } from '@/lib/suspensionClient';
import { useToast } from './use-toast';

// ─────────────────────────────────────────────
// Query keys (league-scoped to avoid cross-league caching)
// ─────────────────────────────────────────────
export const SUSPENSION_KEYS = {
  all: (leagueId?: string | null) =>
    ['suspensions', 'active', leagueId ?? 'all'] as const,
  player: (id: string, leagueId?: string | null) =>
    ['suspensions', 'player', id, leagueId ?? 'all'] as const,
  check: (id: string, leagueId?: string | null) =>
    ['suspensions', 'check', id, leagueId ?? 'all'] as const,
};

// ─────────────────────────────────────────────
// All active suspensions — used in admin panel
// ─────────────────────────────────────────────
export function useActiveSuspensions(leagueId?: string | null) {
  return useQuery({
    queryKey: SUSPENSION_KEYS.all(leagueId),
    queryFn: () => getActiveSuspensions(leagueId),
    staleTime: 1000 * 60 * 2,
  });
}

// ─────────────────────────────────────────────
// Suspensions for a specific player — used on player profile
// ─────────────────────────────────────────────
export function usePlayerSuspensions(playerId: string, leagueId?: string | null) {
  return useQuery({
    queryKey: SUSPENSION_KEYS.player(playerId, leagueId),
    queryFn: () => getPlayerSuspensions(playerId, leagueId),
    enabled: !!playerId,
    staleTime: 1000 * 60 * 2,
  });
}

// ─────────────────────────────────────────────
// Check if a single player is suspended
// Used in player cards and match dialogs
// ─────────────────────────────────────────────
export function usePlayerSuspensionCheck(
  playerId: string,
  leagueId?: string | null,
) {
  return useQuery<SuspensionCheck>({
    queryKey: SUSPENSION_KEYS.check(playerId, leagueId),
    queryFn: () => checkPlayerSuspension(playerId, leagueId),
    enabled: !!playerId,
    staleTime: 1000 * 60 * 2,
  });
}

// ─────────────────────────────────────────────
// Reconcile suspensions after recording match events.
//
// Enforcement never depends on this running: the lineup-save route derives
// suspensions from source cards at save time. This keeps the stored
// suspensions collection (admin panel + badges) in sync.
// ─────────────────────────────────────────────
export function useEvaluateSuspensions() {
  const queryClient = useQueryClient();
  const { leagueId } = useAuthContext();
  const { toast } = useToast();

  return useMutation({
    mutationFn: ({
      matchId,
      playerIds,
    }: {
      matchId: string;
      playerIds: { yellows: string[]; reds: string[] };
    }) =>
      queueSuspensionReconcile(
        leagueId,
        Array.from(
          new Set([...playerIds.yellows, ...playerIds.reds].filter(Boolean)),
        ),
        matchId,
      ),

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suspensions'] });
    },
    onError: (error: Error) => {
      toast({
        title: 'Suspension sync failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });
}

// ─────────────────────────────────────────────
// Admin recompute — rebuild every suspension in the league
// ─────────────────────────────────────────────
export function useReconcileSuspensions() {
  const queryClient = useQueryClient();
  const { leagueId } = useAuthContext();
  const { toast } = useToast();

  return useMutation({
    mutationFn: () => queueSuspensionReconcile(leagueId),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['suspensions'] });
      toast({
        title: 'Suspensions recomputed',
        description: `${result?.created ?? 0} created · ${result?.updated ?? 0} updated · ${result?.voided ?? 0} voided.`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Recompute failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });
}

// ─────────────────────────────────────────────
// Admin override mutation
// ─────────────────────────────────────────────
export function useOverrideSuspension() {
  const queryClient = useQueryClient();
  const { user } = useAuthContext();
  const { toast } = useToast();

  return useMutation({
    mutationFn: ({
      suspensionId,
      note,
    }: {
      suspensionId: string;
      note: string;
    }) => overrideSuspension(suspensionId, user!.uid, note),

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suspensions'] });
      toast({ title: 'Suspension lifted', description: 'The suspension has been overridden.' });
    },
    onError: () => {
      toast({ title: 'Error', description: 'Failed to override suspension.', variant: 'destructive' });
    },
  });
}

export type { Suspension, SuspensionCheck };
