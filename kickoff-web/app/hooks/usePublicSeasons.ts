'use client';

/**
 * app/hooks/usePublicSeasons.ts
 *
 * Logged-out season reads for the public league pages. Nothing here touches the
 * authenticated context. The public site resolves its real league id from the
 * singleton settings document, because it has no slug yet.
 */

import { useCallback, useMemo } from 'react';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { pickInitialSeasonId } from '@/lib/seasonScope';
import type { Season, SeasonStatus } from '@/lib/seasons';

export const PUBLIC_SEASON_SETTINGS_DOC_ID = 'league';
const STALE_TIME = 1000 * 60 * 10;

const PUBLIC_SEASON_QUERY_KEYS = {
  list: (leagueId: string) => ['public-seasons', 'list', leagueId] as const,
  settings: (leagueId: string) => ['public-settings', leagueId] as const,
  season: (seasonId: string) => ['public-season', 'detail', seasonId] as const,
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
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
    createdBy: asNullableString(data.createdBy) ?? undefined,
    closedAt: data.closedAt,
    closedBy: asNullableString(data.closedBy),
  };
}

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
  if (typeof record.seconds === 'number') return record.seconds * 1000;
  return 0;
}

/** All seasons for a league, newest first. Returns [] when no league id. */
export function usePublicSeasons(leagueId: string | null): Season[] {
  const { data = [] } = useQuery({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.list(leagueId ?? ''),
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
    staleTime: STALE_TIME,
  });
  return data;
}

/** The current season id stored on the public settings document. */
export function usePublicCurrentSeasonId(leagueId: string | null): string | null {
  const { data = null } = useQuery({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.settings(leagueId ?? ''),
    queryFn: async (): Promise<string | null> => {
      if (!leagueId) return null;
      const snapshot = await getDoc(doc(db, 'settings', leagueId));
      return snapshot.exists()
        ? asNullableString(snapshot.data().currentSeasonId)
        : null;
    },
    enabled: Boolean(leagueId),
    staleTime: STALE_TIME,
  });
  return data;
}

/**
 * Resolve the real league id from the current season document. Older public
 * routes only know the singleton settings doc id, which is not the league id
 * used on seasons and season-scoped records.
 */
function useResolvedLeagueId(currentSeasonId: string | null): string | null {
  const { data = null } = useQuery({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.season(currentSeasonId ?? ''),
    queryFn: async (): Promise<string | null> => {
      if (!currentSeasonId) return null;
      const snapshot = await getDoc(doc(db, 'seasons', currentSeasonId));
      return snapshot.exists()
        ? asNullableString(snapshot.data().leagueId)
        : null;
    },
    enabled: Boolean(currentSeasonId),
    staleTime: STALE_TIME,
  });
  return data;
}

export interface PublicSeasonState {
  seasons: Season[];
  currentSeasonId: string | null;
  selectedSeasonId: string | null;
  selectedSeason: Season | null;
  isViewingCurrent: boolean;
  setSelectedSeasonId: (seasonId: string | null) => void;
  loading: boolean;
}

/**
 * Season state for the public pages. The URL's ?season= wins when it still
 * matches a season; otherwise fall back to the current season, then newest.
 */
export function usePublicSeason(
  leagueId: string | null = PUBLIC_SEASON_SETTINGS_DOC_ID,
): PublicSeasonState {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const currentSeasonId = usePublicCurrentSeasonId(leagueId);
  const resolvedLeagueId = useResolvedLeagueId(currentSeasonId);
  const seasons = usePublicSeasons(resolvedLeagueId);

  const urlSeasonId = searchParams.get('season');

  const selectedSeasonId = useMemo(
    () =>
      pickInitialSeasonId({
        seasons,
        currentSeasonId,
        storedId: urlSeasonId,
      }),
    [seasons, currentSeasonId, urlSeasonId],
  );

  const selectedSeason = useMemo(
    () =>
      selectedSeasonId
        ? seasons.find((season) => season.id === selectedSeasonId) ?? null
        : null,
    [seasons, selectedSeasonId],
  );

  const setSelectedSeasonId = useCallback(
    (seasonId: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (!seasonId || seasonId === currentSeasonId) {
        params.delete('season');
      } else {
        params.set('season', seasonId);
      }
      const queryString = params.toString();
      const hash = typeof window === 'undefined' ? '' : window.location.hash;
      router.replace(
        `${pathname}${queryString ? `?${queryString}` : ''}${hash}`,
        { scroll: false },
      );
    },
    [currentSeasonId, pathname, router, searchParams],
  );

  const settingsFetching = useIsFetching({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.settings(leagueId ?? ''),
  });
  const seasonFetching = useIsFetching({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.season(currentSeasonId ?? ''),
  });
  const listFetching = useIsFetching({
    queryKey: PUBLIC_SEASON_QUERY_KEYS.list(resolvedLeagueId ?? ''),
  });

  return {
    seasons,
    currentSeasonId,
    selectedSeasonId,
    selectedSeason,
    isViewingCurrent:
      selectedSeasonId === null || selectedSeasonId === currentSeasonId,
    setSelectedSeasonId,
    loading:
      settingsFetching > 0 || seasonFetching > 0 || listFetching > 0,
  };
}
