'use client';

import { useQuery } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthContext } from '@/app/context/AuthContext';
import { useLeagueSettings } from './use-leagueSettings';
import type { Season, SeasonStatus, SeasonSummary } from '@/lib/seasons';

const SEASON_STALE_TIME = 1000 * 60 * 10;

export const SEASON_QUERY_KEYS = {
  list: (leagueId: string) => ['seasons', 'list', leagueId] as const,
  detail: (seasonId: string) => ['seasons', 'detail', seasonId] as const,
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toSummary(raw: unknown): SeasonSummary | null {
  const data = asRecord(raw);
  const championRaw = asRecord(data.champion);
  const champion =
    typeof championRaw.teamId === 'string'
      ? {
          teamId: championRaw.teamId,
          teamName:
            typeof championRaw.teamName === 'string'
              ? championRaw.teamName
              : championRaw.teamId,
          points: typeof championRaw.points === 'number' ? championRaw.points : 0,
          played: typeof championRaw.played === 'number' ? championRaw.played : 0,
          goalDifference:
            typeof championRaw.goalDifference === 'number'
              ? championRaw.goalDifference
              : 0,
        }
      : null;
  return {
    completedAt: data.completedAt,
    matches: typeof data.matches === 'number' ? data.matches : 0,
    playedMatches:
      typeof data.playedMatches === 'number' ? data.playedMatches : 0,
    goals: typeof data.goals === 'number' ? data.goals : 0,
    champion,
  };
}

function toSeason(id: string, raw: unknown): Season {
  const data = asRecord(raw);
  const status: SeasonStatus = data.status === 'closed' ? 'closed' : 'active';
  return {
    id,
    leagueId: typeof data.leagueId === 'string' ? data.leagueId : '',
    name: typeof data.name === 'string' ? data.name : '',
    status,
    startDate: asNullableString(data.startDate),
    endDate: asNullableString(data.endDate),
    createdAt: data.createdAt,
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
    closedAt: data.closedAt,
    closedBy: asNullableString(data.closedBy),
    summary: data.summary == null ? null : toSummary(data.summary),
  };
}

/** Best-effort millisecond value for a Firestore Timestamp or date-like value. */
function toMillis(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  const record = asRecord(value);
  if (typeof record.toMillis === 'function') {
    const result = (record.toMillis as () => number)();
    return Number.isFinite(result) ? result : 0;
  }
  if (typeof record.seconds === 'number') {
    return record.seconds * 1000;
  }
  return 0;
}

/** Current season id from the league settings document. */
export function useCurrentSeasonId(): string | null {
  const { settings } = useLeagueSettings();
  return settings.currentSeasonId ?? null;
}

/** All seasons for the current league, newest first by createdAt. */
export function useSeasons(): Season[] {
  const { leagueId } = useAuthContext();
  const { data = [] } = useQuery({
    queryKey: SEASON_QUERY_KEYS.list(leagueId ?? ''),
    queryFn: async (): Promise<Season[]> => {
      if (!leagueId) return [];
      const snapshot = await getDocs(
        query(collection(db, 'seasons'), where('leagueId', '==', leagueId)),
      );
      return snapshot.docs
        .map((seasonDoc) => toSeason(seasonDoc.id, seasonDoc.data()))
        .sort(
          (a, b) =>
            toMillis(b.createdAt) - toMillis(a.createdAt) ||
            b.id.localeCompare(a.id),
        );
    },
    enabled: Boolean(leagueId),
    staleTime: SEASON_STALE_TIME,
  });
  return data;
}

/** The season document that `currentSeasonId` points to, or null. */
export function useCurrentSeason(): Season | null {
  const currentSeasonId = useCurrentSeasonId();
  const { data = null } = useQuery({
    queryKey: SEASON_QUERY_KEYS.detail(currentSeasonId ?? ''),
    queryFn: async (): Promise<Season | null> => {
      if (!currentSeasonId) return null;
      const snapshot = await getDoc(doc(db, 'seasons', currentSeasonId));
      return snapshot.exists() ? toSeason(snapshot.id, snapshot.data()) : null;
    },
    enabled: Boolean(currentSeasonId),
    staleTime: SEASON_STALE_TIME,
  });
  return data;
}
