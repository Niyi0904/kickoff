'use client';

import { useQuery } from "@tanstack/react-query";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface LeagueSettings {
  seasonName:     string;
  /** Season document the league is currently running, set by the backfill. */
  currentSeasonId?: string | null;
  inviteDeadline: string;
  leagueVenue:    string;
  matchDay:       string;
  defaultTime:    string;
  pointsWin:      number;
  pointsDraw:     number;
  pointsLoss:     number;
  yellowsPerBan:  number;
  /** Hours before kickoff that team-manager lineup edits close. */
  lineupLockHours: number;
  standingsTopZoneCount: number;
  standingsTopZoneLabel: string;
  standingsBottomZoneCount: number;
  standingsBottomZoneLabel: string;
}

export const DEFAULT_SETTINGS: LeagueSettings = {
  seasonName:     'Current Season',
  currentSeasonId: null,
  inviteDeadline: '2099-12-31T23:59:59',
  leagueVenue:    '',
  matchDay:       'Tuesday',
  defaultTime:    '10:00',
  pointsWin:      3,
  pointsDraw:     1,
  pointsLoss:     0,
  yellowsPerBan:  3,
  lineupLockHours: 24,
  standingsTopZoneCount: 1,
  standingsTopZoneLabel: 'Champion',
  standingsBottomZoneCount: 0,
  standingsBottomZoneLabel: 'Relegation',
};

async function fetchLeagueSettings(): Promise<LeagueSettings> {
  const snap = await getDoc(doc(db, 'settings', 'league'));
  if (!snap.exists()) return DEFAULT_SETTINGS;
  const d = snap.data();

  // Handle Firestore Timestamp vs ISO String
  const inviteDeadline = d.inviteDeadline?.toDate
    ? d.inviteDeadline.toDate().toISOString()
    : d.inviteDeadline || DEFAULT_SETTINGS.inviteDeadline;

  return {
    seasonName:     d.seasonName     ?? DEFAULT_SETTINGS.seasonName,
    currentSeasonId:
      typeof d.currentSeasonId === 'string' && d.currentSeasonId
        ? d.currentSeasonId
        : DEFAULT_SETTINGS.currentSeasonId,
    inviteDeadline,
    leagueVenue:    d.leagueVenue    ?? DEFAULT_SETTINGS.leagueVenue,
    matchDay:       d.matchDay       ?? DEFAULT_SETTINGS.matchDay,
    defaultTime:    d.defaultTime    ?? DEFAULT_SETTINGS.defaultTime,
    pointsWin:      d.pointsWin      ?? DEFAULT_SETTINGS.pointsWin,
    pointsDraw:     d.pointsDraw     ?? DEFAULT_SETTINGS.pointsDraw,
    pointsLoss:     d.pointsLoss     ?? DEFAULT_SETTINGS.pointsLoss,
    yellowsPerBan:  d.yellowsPerBan  ?? DEFAULT_SETTINGS.yellowsPerBan,
    lineupLockHours: d.lineupLockHours ?? DEFAULT_SETTINGS.lineupLockHours,
    standingsTopZoneCount:
      d.standingsTopZoneCount ?? DEFAULT_SETTINGS.standingsTopZoneCount,
    standingsTopZoneLabel:
      d.standingsTopZoneLabel ?? DEFAULT_SETTINGS.standingsTopZoneLabel,
    standingsBottomZoneCount:
      d.standingsBottomZoneCount ?? DEFAULT_SETTINGS.standingsBottomZoneCount,
    standingsBottomZoneLabel:
      d.standingsBottomZoneLabel ?? DEFAULT_SETTINGS.standingsBottomZoneLabel,
  };
}

export function useLeagueSettings() {
  const { data, isLoading } = useQuery({
    queryKey: ['settings', 'league'],
    queryFn: fetchLeagueSettings,
    staleTime: 1000 * 60 * 10,
  });

  const settings = data ?? DEFAULT_SETTINGS;
  const deadlineMs = new Date(settings.inviteDeadline).getTime();
  const isDeadlinePassed = Date.now() > deadlineMs;

  return {
    settings,
    isLoading,
    deadlineMs,
    isDeadlinePassed,
    seasonName:    settings.seasonName,
    currentSeasonId: settings.currentSeasonId ?? null,
    matchDay:      settings.matchDay,
    defaultTime:   settings.defaultTime,
    yellowsPerBan: settings.yellowsPerBan,
    lineupLockHours: settings.lineupLockHours,
  };
}