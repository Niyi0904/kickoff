'use client';

/**
 * app/hooks/useSeasonRollover.ts
 *
 * Preflight + one-transaction season rollover. The transaction only touches
 * the closing season, the new season and league settings; any optional cleanup
 * of unplayed fixtures runs AFTER the transaction has committed.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { useAuthContext } from '@/app/context/AuthContext';
import { db } from '@/lib/firebase';
import {
  hasNonEmptySeasonId,
  unlabelledBlockers,
  type UnlabelledCount,
} from '@/lib/seasonRollover';
import {
  SEASON_SCOPED_COLLECTIONS,
  type Season,
  type SeasonScopedCollection,
  type SeasonSummary,
} from '@/lib/seasons';
import { useToast } from './use-toast';

export const SEASON_ROLLOVER_KEYS = {
  preflight: (leagueId: string) =>
    ['seasons', 'rollover-preflight', leagueId] as const,
};

const CHILD_COLLECTIONS = [
  'match_lineups',
  'match_attendance',
  'goals',
  'assists',
  'yellow_cards',
  'red_cards',
] as const;

const BATCH_LIMIT = 400;

async function countUnlabelledForLeague(
  collectionName: SeasonScopedCollection,
  leagueId: string,
): Promise<number> {
  const snapshot = await getDocs(collection(db, collectionName));
  let count = 0;
  snapshot.docs.forEach((document) => {
    const data = document.data();
    const docLeagueId = data.leagueId;
    // Rows explicitly belonging to another league are not our concern. Rows
    // with no leagueId are legacy rows for this (single-league) app.
    if (
      typeof docLeagueId === 'string' &&
      docLeagueId &&
      docLeagueId !== leagueId
    ) {
      return;
    }
    if (!hasNonEmptySeasonId(data)) count += 1;
  });
  return count;
}

export interface SeasonRolloverPreflight {
  blockers: UnlabelledCount[];
  ready: boolean;
}

export function useSeasonRolloverPreflight(enabled = true) {
  const { leagueId } = useAuthContext();

  return useQuery({
    queryKey: SEASON_ROLLOVER_KEYS.preflight(leagueId ?? ''),
    queryFn: async (): Promise<SeasonRolloverPreflight> => {
      if (!leagueId) throw new Error('League not found.');
      const counts: Partial<Record<SeasonScopedCollection, number>> = {};
      await Promise.all(
        SEASON_SCOPED_COLLECTIONS.map(async (collectionName) => {
          counts[collectionName] = await countUnlabelledForLeague(
            collectionName,
            leagueId,
          );
        }),
      );
      const blockers = unlabelledBlockers(counts);
      return { blockers, ready: blockers.length === 0 };
    },
    enabled: enabled && Boolean(leagueId),
    staleTime: 0,
  });
}

export interface RolloverInput {
  currentSeason: Season;
  nextSeason: {
    name: string;
    startDate: string | null;
    endDate: string | null;
  };
  summary: SeasonSummary;
  removeUnplayedFixtures: boolean;
}

export interface RolloverResult {
  newSeasonId: string;
  cleanedMatches: number;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function deleteUnplayedFixtures(
  leagueId: string,
  seasonId: string,
): Promise<number> {
  const matchSnap = await getDocs(
    query(collection(db, 'matches'), where('leagueId', '==', leagueId)),
  );
  const doomed = matchSnap.docs.filter((matchDoc) => {
    const data = matchDoc.data();
    const docSeasonId = hasNonEmptySeasonId(data) ? data.seasonId : seasonId;
    return docSeasonId === seasonId && data.status !== 'played';
  });
  if (doomed.length === 0) return 0;

  const matchIds = new Set(doomed.map((matchDoc) => matchDoc.id));
  const refs: DocumentReference[] = doomed.map((matchDoc) => matchDoc.ref);

  for (const collectionName of CHILD_COLLECTIONS) {
    const childSnap = await getDocs(collection(db, collectionName));
    childSnap.docs.forEach((childDoc) => {
      if (matchIds.has(childDoc.data().matchId)) refs.push(childDoc.ref);
    });
  }

  for (const part of chunk(refs, BATCH_LIMIT)) {
    const batch = writeBatch(db);
    part.forEach((ref) => batch.delete(ref));
    await batch.commit();
  }

  return doomed.length;
}

export function useSeasonRollover() {
  const { user, leagueId } = useAuthContext();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (input: RolloverInput): Promise<RolloverResult> => {
      if (!leagueId) throw new Error('League not found.');
      if (!user) throw new Error('Not authenticated.');

      const { currentSeason, nextSeason } = input;
      const newSeasonRef = doc(collection(db, 'seasons'));
      const settingsRef = doc(db, 'settings', 'league');
      const closingRef = doc(db, 'seasons', currentSeason.id);

      await runTransaction(db, async (transaction) => {
        const settingsSnap = await transaction.get(settingsRef);
        const closingSnap = await transaction.get(closingRef);

        if (!closingSnap.exists()) {
          throw new Error('The current season no longer exists.');
        }
        const closing = closingSnap.data();
        if (closing.status === 'closed') {
          throw new Error('This season is already closed.');
        }
        const activeSeasonId = settingsSnap.data()?.currentSeasonId;
        if (activeSeasonId !== currentSeason.id) {
          throw new Error('The current season changed. Reload and try again.');
        }

        transaction.set(newSeasonRef, {
          leagueId,
          name: nextSeason.name.trim(),
          status: 'active',
          startDate: nextSeason.startDate,
          endDate: nextSeason.endDate,
          createdAt: serverTimestamp(),
          createdBy: user.uid,
          closedAt: null,
          closedBy: null,
        });

        transaction.update(closingRef, {
          status: 'closed',
          closedAt: serverTimestamp(),
          closedBy: user.uid,
          summary: {
            ...input.summary,
            completedAt: serverTimestamp(),
          },
        });

        transaction.set(
          settingsRef,
          {
            currentSeasonId: newSeasonRef.id,
            seasonName: nextSeason.name.trim(),
          },
          { merge: true },
        );
      });

      let cleanedMatches = 0;
      if (input.removeUnplayedFixtures) {
        cleanedMatches = await deleteUnplayedFixtures(
          leagueId,
          currentSeason.id,
        );
      }

      return { newSeasonId: newSeasonRef.id, cleanedMatches };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries();
      toast({
        title: 'Season closed',
        description:
          result.cleanedMatches > 0
            ? `New season started. Removed ${result.cleanedMatches} unplayed fixture(s) from the closed season.`
            : 'The new season is now current.',
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Could not end the season',
        description: error.message,
        variant: 'destructive',
      });
    },
  });
}
