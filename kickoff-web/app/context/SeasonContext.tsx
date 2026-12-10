'use client';

/**
 * app/context/SeasonContext.tsx
 *
 * Owns the season the logged-in app is viewing. Sits above DataProvider so the
 * data layer can filter once for every page. Reads seasons via the 14a hooks and
 * persists the selection per league in localStorage (best-effort).
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useAuthContext } from './AuthContext';
import { useLeagueSettings } from '@/app/hooks/use-leagueSettings';
import { useSeasons } from '@/app/hooks/useSeasons';
import { pickInitialSeasonId } from '@/lib/seasonScope';
import type { Season } from '@/lib/seasons';

function storageKeyFor(leagueId: string | null): string | null {
  return leagueId ? `kickoff:season:${leagueId}` : null;
}

function readStoredSeasonId(key: string | null): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredSeasonId(key: string | null, value: string | null): void {
  if (!key) return;
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage is optional; the in-memory selection still applies.
  }
}

export interface SeasonContextValue {
  seasons: Season[];
  currentSeasonId: string | null;
  selectedSeasonId: string | null;
  selectedSeason: Season | null;
  setSelectedSeasonId: (seasonId: string | null) => void;
  isViewingCurrent: boolean;
  loading: boolean;
}

const SeasonContext = createContext<SeasonContextValue | null>(null);

export function SeasonProvider({ children }: { children: ReactNode }) {
  const { leagueId } = useAuthContext();
  const seasons = useSeasons();
  const { currentSeasonId, isLoading: settingsLoading } = useLeagueSettings();
  const seasonsFetching = useIsFetching({ queryKey: ['seasons'] });

  const storageKey = useMemo(() => storageKeyFor(leagueId), [leagueId]);
  const [storedId, setStoredId] = useState<string | null>(null);

  // Re-read the saved selection whenever the signed-in league changes.
  useEffect(() => {
    setStoredId(readStoredSeasonId(storageKey));
  }, [storageKey]);

  const selectedSeasonId = useMemo(
    () => pickInitialSeasonId({ seasons, currentSeasonId, storedId }),
    [seasons, currentSeasonId, storedId],
  );

  const setSelectedSeasonId = useCallback(
    (seasonId: string | null) => {
      setStoredId(seasonId);
      writeStoredSeasonId(storageKey, seasonId);
    },
    [storageKey],
  );

  const selectedSeason = useMemo(
    () =>
      selectedSeasonId
        ? seasons.find((season) => season.id === selectedSeasonId) ?? null
        : null,
    [seasons, selectedSeasonId],
  );

  const isViewingCurrent =
    selectedSeasonId === null || selectedSeasonId === currentSeasonId;
  const loading = settingsLoading || seasonsFetching > 0;

  const value = useMemo<SeasonContextValue>(
    () => ({
      seasons,
      currentSeasonId,
      selectedSeasonId,
      selectedSeason,
      setSelectedSeasonId,
      isViewingCurrent,
      loading,
    }),
    [
      seasons,
      currentSeasonId,
      selectedSeasonId,
      selectedSeason,
      setSelectedSeasonId,
      isViewingCurrent,
      loading,
    ],
  );

  return (
    <SeasonContext.Provider value={value}>{children}</SeasonContext.Provider>
  );
}

export function useSeason(): SeasonContextValue {
  const ctx = useContext(SeasonContext);
  if (!ctx) throw new Error('useSeason must be used within SeasonProvider');
  return ctx;
}
