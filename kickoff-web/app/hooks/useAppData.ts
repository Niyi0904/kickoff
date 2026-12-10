'use client';

import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { db } from "@/lib/firebase";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  doc,
  query,
  where,
  writeBatch,
  orderBy,
  limit,
  serverTimestamp,
  getDoc,
  runTransaction,
  deleteField,
  Timestamp,
} from "firebase/firestore";
import type { DocumentSnapshot } from "firebase/firestore";
import { useToast } from "@/app/hooks/use-toast";
import { useLeagueSettings } from "@/app/hooks/use-leagueSettings";
import { useSeason } from "@/app/context/SeasonContext";
import { filterBySeason, seasonIdOf } from "@/lib/seasonScope";
import { withSeasonId } from "@/lib/seasons";
import { combineKickoff } from "@/lib/kickoff";
import { getAuth } from "firebase/auth";
import {
  transferPlayer as transferPlayerLib,
  getTransfers,
  type Transfer,
  type TeamHistoryEntry,
} from "@/lib/transfers";
import { queueSuspensionReconcile } from "@/lib/suspensionClient";
import {
  buildFrozenTeamLineup,
  matchLineupId,
  shouldFreeze,
  type FrozenLineupPlayer,
  type FrozenLineups,
  type LineupStatus,
} from "@/lib/matchLineups";

/**
 * Fire-and-forget: ask the server to recompute derived suspensions after cards,
 * match status or kickoff data change. Enforcement does not depend on this —
 * the lineup-save route derives from source cards at save time — but it keeps
 * the stored suspensions collection (badges + admin panel) in sync.
 */
async function requestSuspensionReconcile(
  leagueId: string | null | undefined,
  playerIds?: string[],
) {
  if (!leagueId) return;
  try {
    await queueSuspensionReconcile(leagueId, playerIds);
  } catch (error) {
    console.warn("Suspension reconcile request failed:", error);
  }
}

let missingSeasonWarningLogged = false;

/**
 * Resolve the id to stamp on a new season-scoped document. Writes must still
 * succeed when the seasons backfill has not run yet, so a missing id only logs
 * one warning and returns null.
 */
function resolveSeasonId(
  seasonId: string | null | undefined,
): string | null {
  if (typeof seasonId === "string" && seasonId.trim() !== "") return seasonId;
  if (!missingSeasonWarningLogged) {
    missingSeasonWarningLogged = true;
    console.warn("seasonId unavailable: run the seasons backfill");
  }
  return null;
}

/**
 * Second line of defence behind disabled admin buttons: destructive/bulk match
 * operations are only allowed while the current season is being viewed.
 */
function assertViewingCurrentSeason(
  isViewingCurrent: boolean,
  action: string,
): void {
  if (isViewingCurrent) return;
  throw new Error(
    `Cannot ${action} while viewing an archived season. Select the current season first.`,
  );
}

function stringArrayOrNull(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((entry) => (typeof entry === "string" ? entry : ""));
}

function frozenMatchLineupFromSnapshot(snapshot: DocumentSnapshot): {
  formation: string | null;
  lineup: string[] | null;
  status: LineupStatus;
} | null {
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  const status: LineupStatus =
    data.status === "confirmed" || data.status === "pending"
      ? data.status
      : "draft";
  return {
    formation: typeof data.formation === "string" ? data.formation : null,
    lineup: stringArrayOrNull(data.lineup),
    status,
  };
}

function frozenTeamFromSnapshot(snapshot: DocumentSnapshot, teamId: string) {
  if (!snapshot.exists()) {
    throw new Error(`Team ${teamId} was not found while freezing the lineup.`);
  }
  const data = snapshot.data();
  return {
    id: teamId,
    formation: typeof data.formation === "string" ? data.formation : null,
    lineup: stringArrayOrNull(data.lineup),
  };
}

/**
 * Read the players selected by a frozen lineup before the write transaction.
 * Firebase transactions require reads before writes, so this data is
 * prefetched and then passed into the transaction as a plain map.
 */
async function fetchFrozenLineupPlayers(
  teamIds: string[],
  leagueId: string | null | undefined,
): Promise<Map<string, FrozenLineupPlayer>> {
  const uniqueTeamIds = [...new Set(teamIds.filter(Boolean))];
  const snapshots = await Promise.all(
    uniqueTeamIds.flatMap((teamId) =>
      (["teamId", "team_id"] as const).map((field) =>
        getDocs(query(collection(db, "players"), where(field, "==", teamId))),
      ),
    ),
  );

  const players = new Map<string, FrozenLineupPlayer>();
  for (const snapshot of snapshots) {
    for (const playerDoc of snapshot.docs) {
      const data = playerDoc.data();
      if (data.deletedAt != null) continue;
      if (
        leagueId &&
        typeof data.leagueId === "string" &&
        data.leagueId &&
        data.leagueId !== leagueId
      ) {
        continue;
      }

      const name =
        typeof data.name === "string" && data.name.trim()
          ? data.name
          : "Unknown player";
      const player: FrozenLineupPlayer = { name };
      if (
        typeof data.number === "number" ||
        typeof data.number === "string"
      ) {
        player.number = data.number;
      }
      if (
        typeof data.position === "string" &&
        data.position.trim()
      ) {
        player.position = data.position;
      }
      players.set(playerDoc.id, player);
    }
  }
  return players;
}

// ─────────────────────────────────────────────
// Interfaces
// ─────────────────────────────────────────────
export interface Player {
  id: string;
  name: string;
  position: string;
  number: number;
  teamId: string;
  isManager: boolean;
  photo?: string | null;
  linkedUserId?: string | null;
  leagueId?: string | null;
  deletedAt?: Timestamp | null;
  /** Ordered stints at teams. Open stint has left_at === null. */
  teamHistory?: TeamHistoryEntry[];
}

export interface Team {
  id: string;
  name: string;
  abbreviation: string;
  approved: boolean;
  logo?: string | null;
  primaryColor: string;
  founded: string;
  stadium: string;
  /** Preferred formation, e.g. "4-3-3". Null → auto-derived default. */
  formation?: string | null;
  /** Player id per formation slot (index-aligned). Null → auto-derived XI. */
  lineup?: string[] | null;
}

export interface MatchRecord {
  id: string;
  playerId: string;
  matchId?: string;
  matchDate: string;
  opponent: string;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  minutesPlayed: number;
  /** Team the player represented in this match (time-locked). */
  teamId?: string;
}

export interface Match {
  id: string;
  matchDay: number;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  homeYellows: number;
  awayYellows: number;
  homeReds: number;
  awayReds: number;
  homePoints: number;
  awayPoints: number;
  minutesPlayed: number;
  league: string;
  leagueId?: string;
  seasonId?: string;
  /** Manual position of this match within its match day (drag-to-reorder). */
  order?: number;
  createdAt: Timestamp | null;
  time?: string;
  status: 'upcoming' | 'live' | 'played';
  scheduledDate?: string;
  /** Kickoff instant (UTC) derived from scheduledDate + time. Null when unknown. */
  kickoffAt?: Timestamp | null;
  report?: string;
  keyMoments?: string;
  /** Lineup snapshots captured on the first transition to played. */
  frozenLineups?: FrozenLineups | null;
  // Live match fields
  matchTimer?: number;
  stoppageTime?: number;
  matchPhase?: 'firstHalf' | 'halftime' | 'secondHalf' | 'fulltime';
  homePossession?: number;
  awayPossession?: number;
  homeShots?: number;
  awayShots?: number;
  homeShotsOnTarget?: number;
  awayShotsOnTarget?: number;
  homeCorners?: number;
  awayCorners?: number;
  homeOffsides?: number;
  awayOffsides?: number;
  homeFouls?: number;
  awayFouls?: number;
}

export interface PlayerEvent {
  id: string;
  playerId: string;
  matchId: string;
  matchDay: number;
  teamId: string;
  /** Time-locked snapshot of the player's team when the event was recorded. */
  team_id_at_match?: string;
  /** Optional minute the event occurred. Null/absent for legacy events. */
  minute?: number | null;
  timestamp: Timestamp | null;
  seasonId?: string;
}

export interface MatchAttendance {
  id: string;
  playerId: string;
  matchId: string;
  matchDay: number;
  teamId: string;
  present: boolean;
  timestamp: Timestamp | null;
  seasonId?: string;
}

// ─────────────────────────────────────────────
// Query Keys — single source of truth
// ─────────────────────────────────────────────

export const QUERY_KEYS = {
  teams:       ['teams']       as const,
  players:     ['players']     as const,
  matches:     ['matches']     as const,
  goals:       ['goals']       as const,
  assists:     ['assists']     as const,
  yellowCards: ['yellowCards'] as const,
  redCards:    ['redCards']    as const,
  attendance:  ['attendance']  as const,
  transfers:   ['transfers']   as const,
};

// ─────────────────────────────────────────────
// Fetchers — pure async functions, no React state
// ─────────────────────────────────────────────

async function fetchTeams(): Promise<Team[]> {
  // Exclude soft-deleted teams (deletedAt != null)
  const snap = await getDocs(query(collection(db, "teams"), where("deletedAt", "==", null)));
  return snap.docs.map((d) => {
    const t = d.data();
    return {
      id: d.id,
      name: t.name,
      abbreviation: t.abbreviation ?? t.name?.substring(0, 3).toUpperCase() ?? "",
      approved: t.approved ?? true, // Fallback: existing teams treated as approved
      logo: t.logo ?? null,
      primaryColor: t.primary_color ?? t.primaryColor ?? "",
      founded: t.founded ?? "",
      stadium: t.stadium ?? "",
      formation: t.formation ?? null,
      lineup: t.lineup ?? null,
    };
  });
}

async function fetchPlayers(): Promise<Player[]> {
  // Exclude soft-deleted players (deletedAt != null)
  const snap = await getDocs(query(collection(db, "players"), where("deletedAt", "==", null)));
  return snap.docs.map((d) => {
    const p = d.data();
    return {
      id: d.id,
      name: p.name,
      position: p.position,
      number: p.number,
      teamId: p.team_id ?? p.teamId,
      isManager: p.is_manager ?? p.isManager ?? false,
      photo: p.photo ?? null,
      linkedUserId: p.linkedUserId ?? null,
      leagueId: p.leagueId ?? null,
      deletedAt: p.deletedAt ?? null,
      teamHistory: Array.isArray(p.team_history) ? p.team_history : [],
    };
  });
}

async function fetchMatches(): Promise<Match[]> {
  // Exclude soft-deleted matches (deletedAt != null)
  const snap = await getDocs(query(collection(db, "matches"), orderBy("matchDay", "desc")));
  return snap.docs
    .filter((d) => !d.data().deletedAt)
    .map((d) => ({ id: d.id, ...d.data() } as Match));
}

async function fetchEvents(colName: string): Promise<PlayerEvent[]> {
  // Exclude soft-deleted event records (deletedAt != null)
  const snap = await getDocs(query(collection(db, colName), where("deletedAt", "==", null)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as PlayerEvent));
}

async function fetchAttendance(): Promise<MatchAttendance[]> {
  // Exclude soft-deleted attendance records (deletedAt != null)
  const snap = await getDocs(query(collection(db, "match_attendance"), where("deletedAt", "==", null)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as MatchAttendance));
}

async function fetchTransfers(): Promise<Transfer[]> {
  return getTransfers();
}

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

/**
 * Calculate points for home and away teams based on scores.
 */
function calculatePoints(match: Partial<Match>) {
  if (match.status !== 'played') return { home: 0, away: 0 };
  const h = match.homeScore ?? 0;
  const a = match.awayScore ?? 0;

  if (h > a) return { home: 3, away: 0 };
  if (h < a) return { home: 0, away: 3 };
  return { home: 1, away: 1 };
}

// Derive the stored kickoff instant from a match's scheduled date + time.
function timestampFromSchedule(
  scheduledDate?: string | null,
  time?: string | null,
): Timestamp | null {
  const kickoff = combineKickoff(scheduledDate, time);
  return kickoff ? Timestamp.fromDate(kickoff) : null;
}

// ─────────────────────────────────────────────
// Main Hook
// ─────────────────────────────────────────────

export function useAppData() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { settings } = useLeagueSettings();
  const { selectedSeasonId, currentSeasonId, isViewingCurrent } = useSeason();

  // ── Queries (each collection independent) ──────────────────────────────
  const { data: teams = [], isLoading: teamsLoading } =
    useQuery({ queryKey: QUERY_KEYS.teams, queryFn: fetchTeams, staleTime: 1000 * 60 * 5 });

  const { data: players = [], isLoading: playersLoading } =
    useQuery({ queryKey: QUERY_KEYS.players, queryFn: fetchPlayers, staleTime: 1000 * 60 * 5 });

  const { data: rawMatches = [], isLoading: matchesLoading } =
    useQuery({ queryKey: QUERY_KEYS.matches, queryFn: fetchMatches, staleTime: 1000 * 60 * 2 });

  const { data: rawGoals = [] } =
    useQuery({ queryKey: QUERY_KEYS.goals, queryFn: () => fetchEvents("goals"), staleTime: 1000 * 60 * 2 });

  const { data: rawAssists = [] } =
    useQuery({ queryKey: QUERY_KEYS.assists, queryFn: () => fetchEvents("assists"), staleTime: 1000 * 60 * 2 });

  const { data: rawYellowCards = [] } =
    useQuery({ queryKey: QUERY_KEYS.yellowCards, queryFn: () => fetchEvents("yellow_cards"), staleTime: 1000 * 60 * 2 });

  const { data: rawRedCards = [] } =
    useQuery({ queryKey: QUERY_KEYS.redCards, queryFn: () => fetchEvents("red_cards"), staleTime: 1000 * 60 * 2 });

  const { data: rawAttendance = [] } =
    useQuery({ queryKey: QUERY_KEYS.attendance, queryFn: fetchAttendance, staleTime: 1000 * 60 * 2 });

  const { data: transfers = [] } =
    useQuery({ queryKey: QUERY_KEYS.transfers, queryFn: fetchTransfers, staleTime: 1000 * 60 * 2 });

  // ── Season filtering (in memory, once for the whole app) ───────────────
  // Teams, players, users, roles and suspensions are not season-scoped.
  // Legacy records without a seasonId count as the current season.
  const matches = useMemo(
    () => filterBySeason(rawMatches, selectedSeasonId, currentSeasonId),
    [rawMatches, selectedSeasonId, currentSeasonId],
  );
  const goals = useMemo(
    () => filterBySeason(rawGoals, selectedSeasonId, currentSeasonId),
    [rawGoals, selectedSeasonId, currentSeasonId],
  );
  const assists = useMemo(
    () => filterBySeason(rawAssists, selectedSeasonId, currentSeasonId),
    [rawAssists, selectedSeasonId, currentSeasonId],
  );
  const yellowCards = useMemo(
    () => filterBySeason(rawYellowCards, selectedSeasonId, currentSeasonId),
    [rawYellowCards, selectedSeasonId, currentSeasonId],
  );
  const redCards = useMemo(
    () => filterBySeason(rawRedCards, selectedSeasonId, currentSeasonId),
    [rawRedCards, selectedSeasonId, currentSeasonId],
  );
  const attendance = useMemo(
    () => filterBySeason(rawAttendance, selectedSeasonId, currentSeasonId),
    [rawAttendance, selectedSeasonId, currentSeasonId],
  );

  // For lookups by id and for readers that must see every season.
  const unscoped = useMemo(
    () => ({
      matches: rawMatches,
      goals: rawGoals,
      assists: rawAssists,
      yellowCards: rawYellowCards,
      redCards: rawRedCards,
      attendance: rawAttendance,
    }),
    [
      rawMatches,
      rawGoals,
      rawAssists,
      rawYellowCards,
      rawRedCards,
      rawAttendance,
    ],
  );

  const loading = teamsLoading || playersLoading || matchesLoading;

  // ── Invalidation helpers ───────────────────────────────────────────────
  const invalidate = useCallback((...keys: (keyof typeof QUERY_KEYS)[]) => {
    keys.forEach((k) => queryClient.invalidateQueries({ queryKey: QUERY_KEYS[k] }));
  }, [queryClient]);

  // ── Get current auth role (inlined for use in mutations) ───────────────
  const getCurrentUserRole = useCallback(async (): Promise<{ role: string; uid: string; leagueId?: string } | null> => {
    try {
      const auth = getAuth();
      const currentUser = auth.currentUser;
      if (!currentUser) return null;
      const roleSnap = await getDoc(doc(db, "user_roles", currentUser.uid));
      const data = roleSnap.exists() ? roleSnap.data() : null;
      return { role: data?.role ?? 'player', uid: currentUser.uid, leagueId: data?.leagueId };
    } catch {
      return null;
    }
  }, []);

  // ── Team mutations ─────────────────────────────────────────────────────
  interface AddTeamPayload {
    name: string;
    abbreviation: string;
    stadium: string;
    founded: string;
    primaryColor: string;
    logo?: string | null;
  }

  const addTeam = async (team: AddTeamPayload) => {
    try {
      const userInfo = await getCurrentUserRole();
      const isLeagueManager = userInfo?.role === 'league_manager' || userInfo?.role === 'admin';
      const approved = isLeagueManager || false;
      const leagueId = userInfo?.leagueId ?? null;

      const docRef = await addDoc(collection(db, "teams"), {
        name: team.name,
        abbreviation: team.abbreviation,
        stadium: team.stadium,
        founded: team.founded,
        primary_color: team.primaryColor,
        logo: team.logo ?? null,
        ...(leagueId ? { leagueId } : {}),
        approved: approved,
        createdAt: serverTimestamp(),
      });

      // If the creator is a team_manager, automatically link them as manager
      if (userInfo && !isLeagueManager) {
        // Find the player record for this user
        const playersSnap = await getDocs(
          query(collection(db, "players"), where("linkedUserId", "==", userInfo.uid))
        );
        if (!playersSnap.empty) {
          const playerDoc = playersSnap.docs[0];
          // Update the player's team
          await updateDoc(doc(db, "players", playerDoc.id), {
            team_id: docRef.id,
            is_manager: true,
          });
          // Update user_roles with teamId
          await updateDoc(doc(db, "user_roles", userInfo.uid), {
            teamId: docRef.id,
          });
        }
      }

      invalidate("teams", "players");
      toast({ title: "Success", description: "Team added successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to add team", variant: "destructive" });
      return { error };
    }
  };

  const updateTeam = async (id: string, updates: Partial<Team>) => {
    try {
      const dbUpdates: Record<string, unknown> = { ...updates };
      if (updates.primaryColor) {
        dbUpdates.primary_color = updates.primaryColor;
        delete dbUpdates.primaryColor;
      }
      // Strip id from updates
      delete dbUpdates.id;
      await updateDoc(doc(db, "teams", id), dbUpdates);
      invalidate("teams");
      toast({ title: "Success", description: "Team updated successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to update team", variant: "destructive" });
      return { error };
    }
  };

  const approveTeam = async (teamId: string) => {
    try {
      await updateDoc(doc(db, "teams", teamId), { approved: true });
      invalidate("teams");
      toast({ title: "Success", description: "Team approved successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to approve team", variant: "destructive" });
      return { error };
    }
  };

  const deleteTeam = async (teamId: string) => {
    const hasPlayers = players.some((p) => p.teamId === teamId);
    if (hasPlayers) {
      toast({ title: "Error", description: "Cannot delete team with active players", variant: "destructive" });
      return { error: "Cannot delete team with active players." };
    }
    try {
      // Soft delete: mark with deletedAt instead of removing from database
      await updateDoc(doc(db, "teams", teamId), { deletedAt: serverTimestamp() });
      invalidate("teams");
      toast({ title: "Success", description: "Team deleted successfully" });
      return { error: null };
    } catch {
      toast({ title: "Error", description: "Failed to delete team", variant: "destructive" });
      return { error: "Failed to delete from database" };
    }
  };

  // ── Player mutations ───────────────────────────────────────────────────
  const addPlayer = async (player: Omit<Player, "id">) => {
    try {
      // Resolve leagueId from the current user's session context dynamically
      const userInfo = await getCurrentUserRole();
      const leagueId = userInfo?.leagueId ?? null;

      await addDoc(collection(db, "players"), {
        name: player.name,
        position: player.position,
        number: player.number,
        team_id: player.teamId,
        is_manager: player.isManager,
        photo: player.photo ?? null,
        leagueId,
        deletedAt: null,
      });
      invalidate("players");
      toast({ title: "Success", description: "Player added successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to add player", variant: "destructive" });
      return { error };
    }
  };

  const updatePlayer = async (id: string, updates: Partial<Player>) => {
    try {
      const dbUpdates: Record<string, unknown> = { ...updates };
      if (updates.teamId)              { dbUpdates.team_id    = updates.teamId;    delete dbUpdates.teamId; }
      if (updates.isManager !== undefined) { dbUpdates.is_manager = updates.isManager; delete dbUpdates.isManager; }
      await updateDoc(doc(db, "players", id), dbUpdates);
      invalidate("players");
      toast({ title: "Success", description: "Player updated successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to update player", variant: "destructive" });
      return { error };
    }
  };

  const deletePlayer = async (id: string) => {
    try {
      // Soft delete: mark with deletedAt instead of removing from database
      await updateDoc(doc(db, "players", id), { deletedAt: serverTimestamp() });
      invalidate("players");
      toast({ title: "Success", description: "Player deleted successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to delete player", variant: "destructive" });
      return { error };
    }
  };

  const setManager = async (teamId: string, playerId: string) => {
    try {
      const q = query(collection(db, "players"), where("team_id", "==", teamId));
      const snap = await getDocs(q);
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.update(d.ref, { is_manager: false }));
      batch.update(doc(db, "players", playerId), { is_manager: true });
      await batch.commit();
      invalidate("players");
      toast({ title: "Success", description: "Manager assigned successfully" });
    } catch {
      toast({ title: "Error", description: "Failed to assign manager", variant: "destructive" });
    }
  };

  // ── Transfer a player between teams ────────────────────────────────────
  // Preserves career stats (derived from events), closes/opens team_history,
  // and carries active suspensions over to the new team.
  const transferPlayer = async (payload: {
    playerId: string;
    fromTeamId: string;
    toTeamId: string;
    notes?: string;
  }) => {
    try {
      const userInfo = await getCurrentUserRole();
      if (!userInfo?.uid) {
        toast({ title: "Error", description: "Not authenticated", variant: "destructive" });
        return { error: "Not authenticated" };
      }
      const id = await transferPlayerLib(
        payload.playerId,
        payload.fromTeamId,
        payload.toTeamId,
        userInfo.uid,
        payload.notes,
      );
      invalidate("players", "transfers");
      toast({ title: "Transfer complete", description: "Player moved and career stats preserved." });
      return { id, error: null };
    } catch (error) {
      toast({
        title: "Transfer failed",
        description: error instanceof Error ? error.message : "Failed to transfer player",
        variant: "destructive",
      });
      return { error };
    }
  };

  // ── Match mutations ────────────────────────────────────────────────────
  const addMatch = async (matchData: Partial<Match> & { status: 'upcoming' | 'played' }) => {
    assertViewingCurrentSeason(isViewingCurrent, 'add a match');
    try {
      const matchesRef = collection(db, "matches");

      // Resolve leagueId from the current user's session context dynamically
      const userInfo = await getCurrentUserRole();
      const leagueId = userInfo?.leagueId ?? null;
      const seasonId = resolveSeasonId(settings.currentSeasonId);

      // If matchDay is explicitly provided, skip the auto-calculation entirely
      if (matchData.matchDay) {
        const docRef = await addDoc(matchesRef, withSeasonId({
          ...matchData,
          ...(leagueId ? { leagueId } : {}),
          kickoffAt: matchData.kickoffAt ?? timestampFromSchedule(matchData.scheduledDate, matchData.time),
          deletedAt: null,
          createdAt: serverTimestamp(),
          homePoints: calculatePoints(matchData).home,
          awayPoints: calculatePoints(matchData).away,
        }, seasonId));
        invalidate("matches");
        toast({ title: "Success", description: `Match Day ${matchData.matchDay} added` });
        return { id: docRef.id, matchDay: matchData.matchDay, error: null };
      }

      // Auto-calculate matchDay inside a transaction so no two
      // simultaneous writes can ever produce the same matchDay number.
      let newMatchDay = 1;
      let newDocId    = "";

      await runTransaction(db, async (transaction) => {
        // Read the highest existing matchDay inside the transaction
        const q    = query(matchesRef, orderBy("matchDay", "desc"), limit(1));
        const snap = await getDocs(q); // getDocs is fine inside transaction for queries
        newMatchDay = !snap.empty ? snap.docs[0].data().matchDay + 1 : 1;

        // Write the new match document inside the same transaction
        const newRef = doc(matchesRef);
        newDocId     = newRef.id;

        const homePoints = matchData.homeScore != null && matchData.awayScore != null
          ? matchData.homeScore > matchData.awayScore ? 3
          : matchData.homeScore === matchData.awayScore ? 1 : 0
          : 0;

        const awayPoints = matchData.homeScore != null && matchData.awayScore != null
          ? matchData.awayScore > matchData.homeScore ? 3
          : matchData.awayScore === matchData.homeScore ? 1 : 0
          : 0;

        transaction.set(newRef, withSeasonId({
          ...matchData,
          ...(leagueId ? { leagueId } : {}),
          kickoffAt: matchData.kickoffAt ?? timestampFromSchedule(matchData.scheduledDate, matchData.time),
          matchDay:    newMatchDay,
          homePoints,
          awayPoints,
          deletedAt:   null,
          createdAt:   serverTimestamp(),
        }, seasonId));
      });

      invalidate("matches");
      toast({ title: "Success", description: `Match Day ${newMatchDay} added` });
      return { id: newDocId, matchDay: newMatchDay, error: null };

    } catch (error) {
      toast({ title: "Error", description: "Failed to add match", variant: "destructive" });
      return { error };
    }
  };

  const updateMatch = async (matchId: string, updates: Partial<Match>) => {
    try {
      const dbUpdates: Record<string, unknown> = { ...updates };
      if (updates.homeScore !== undefined || updates.awayScore !== undefined) {
        const current = rawMatches.find((m) => m.id === matchId);
        const h = updates.homeScore ?? current?.homeScore ?? 0;
        const a = updates.awayScore ?? current?.awayScore ?? 0;
        dbUpdates.homePoints = h > a ? 3 : h === a ? 1 : 0;
        dbUpdates.awayPoints = a > h ? 3 : a === h ? 1 : 0;
      }
      if (updates.scheduledDate !== undefined || updates.time !== undefined) {
        const current = rawMatches.find((m) => m.id === matchId);
        const scheduledDate = updates.scheduledDate ?? current?.scheduledDate;
        const time = updates.time ?? current?.time;
        dbUpdates.kickoffAt =
          updates.kickoffAt ?? timestampFromSchedule(scheduledDate, time);
      }

      // Editing a match must never change its season.
      delete dbUpdates.seasonId;

      let prefetchedPlayers: Map<string, FrozenLineupPlayer> | null = null;
      if (updates.status === "played") {
        const currentSnapshot = await getDoc(doc(db, "matches", matchId));
        if (!currentSnapshot.exists()) {
          throw new Error("Match not found.");
        }
        const current = currentSnapshot.data();
        const preparingFirstFreeze =
          current.status !== "played" && current.frozenLineups == null;
        if (preparingFirstFreeze) {
          const homeTeamId =
            typeof current.homeTeamId === "string" ? current.homeTeamId : "";
          const awayTeamId =
            typeof current.awayTeamId === "string" ? current.awayTeamId : "";
          const leagueId =
            typeof current.leagueId === "string" && current.leagueId
              ? current.leagueId
              : updates.leagueId;
          prefetchedPlayers = await fetchFrozenLineupPlayers(
            [homeTeamId, awayTeamId],
            leagueId,
          );
        }
      }

      await runTransaction(db, async (transaction) => {
        const matchRef = doc(db, "matches", matchId);
        const matchSnapshot = await transaction.get(matchRef);
        if (!matchSnapshot.exists()) {
          throw new Error("Match not found.");
        }
        const current = matchSnapshot.data();
        const previousStatus =
          typeof current.status === "string" ? current.status : null;
        const nextStatus = updates.status ?? previousStatus;
        const alreadyFrozen = current.frozenLineups != null;
        const decision = shouldFreeze({
          previousStatus,
          nextStatus,
          alreadyFrozen,
        });
        const transactionUpdates: Record<string, unknown> = { ...dbUpdates };

        if (decision === "clear") {
          transactionUpdates.frozenLineups = deleteField();
        } else if (decision === "freeze") {
          if (!prefetchedPlayers) {
            throw new Error("Frozen lineup data was not prepared.");
          }

          const homeTeamId =
            typeof current.homeTeamId === "string" ? current.homeTeamId : "";
          const awayTeamId =
            typeof current.awayTeamId === "string" ? current.awayTeamId : "";
          if (!homeTeamId || !awayTeamId) {
            throw new Error("Cannot freeze a lineup without both teams.");
          }

          const homeTeamRef = doc(db, "teams", homeTeamId);
          const awayTeamRef = doc(db, "teams", awayTeamId);
          const homeLineupRef = doc(
            db,
            "match_lineups",
            matchLineupId(matchId, homeTeamId),
          );
          const awayLineupRef = doc(
            db,
            "match_lineups",
            matchLineupId(matchId, awayTeamId),
          );

          const [
            homeTeamSnapshot,
            awayTeamSnapshot,
            homeLineupSnapshot,
            awayLineupSnapshot,
          ] = await Promise.all([
            transaction.get(homeTeamRef),
            transaction.get(awayTeamRef),
            transaction.get(homeLineupRef),
            transaction.get(awayLineupRef),
          ]);

          const frozenAt = new Date().toISOString();
          const frozenLineups: FrozenLineups = {
            home: buildFrozenTeamLineup({
              team: frozenTeamFromSnapshot(homeTeamSnapshot, homeTeamId),
              matchLineup: frozenMatchLineupFromSnapshot(homeLineupSnapshot),
              playersById: prefetchedPlayers,
              frozenAt,
            }),
            away: buildFrozenTeamLineup({
              team: frozenTeamFromSnapshot(awayTeamSnapshot, awayTeamId),
              matchLineup: frozenMatchLineupFromSnapshot(awayLineupSnapshot),
              playersById: prefetchedPlayers,
              frozenAt,
            }),
          };
          transactionUpdates.frozenLineups = frozenLineups;
        }

        transaction.update(matchRef, transactionUpdates);
      });

      invalidate("matches");
      if (
        updates.status !== undefined ||
        updates.scheduledDate !== undefined ||
        updates.time !== undefined ||
        updates.kickoffAt !== undefined
      ) {
        const currentLeagueId =
          updates.leagueId ?? rawMatches.find((m) => m.id === matchId)?.leagueId;
        void requestSuspensionReconcile(currentLeagueId);
      }
      toast({ title: "Success", description: "Match updated successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to update match", variant: "destructive" });
      return { error };
    }
  };

  const deleteMatch = async (matchId: string) => {
    try {
      const batch = writeBatch(db);
      const deletedAt = serverTimestamp();

      // Soft delete: mark the match with deletedAt instead of removing from database
      batch.update(doc(db, "matches", matchId), { deletedAt });

      // Soft delete all related event records for this match
      const eventCollections = ["goals", "assists", "yellow_cards", "red_cards", "match_attendance"];
      const snaps = await Promise.all(
        eventCollections.map((col) => getDocs(query(collection(db, col), where("matchId", "==", matchId))))
      );
      snaps.forEach((snap) => snap.docs.forEach((d) => batch.update(d.ref, { deletedAt })));

      await batch.commit();
      invalidate("matches", "goals", "assists", "yellowCards", "redCards", "attendance");
      void requestSuspensionReconcile(
        rawMatches.find((m) => m.id === matchId)?.leagueId,
      );
      toast({ title: "Success", description: "Match deleted" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to delete match", variant: "destructive" });
      return { error };
    }
  };

  // ── Batch fixture generation (replaces sequential loop in matches/page.tsx) ──
  const addMatchesBatch = async (fixtures: (Partial<Match> & { status: 'upcoming' | 'played' })[]) => {
    assertViewingCurrentSeason(isViewingCurrent, 'generate fixtures');
    try {
      const userInfo = await getCurrentUserRole();
      const leagueId = userInfo?.leagueId ?? null;
      const seasonId = resolveSeasonId(settings.currentSeasonId);
      const batch = writeBatch(db);
      fixtures.forEach((fixture) => {
        const ref = doc(collection(db, "matches"));
        batch.set(ref, withSeasonId({
          ...fixture,
          ...(leagueId && !fixture.leagueId ? { leagueId } : {}),
          kickoffAt: fixture.kickoffAt ?? timestampFromSchedule(fixture.scheduledDate, fixture.time),
          deletedAt: null,
          createdAt: serverTimestamp(),
        }, seasonId));
      });
      await batch.commit();
      invalidate("matches");
      toast({ title: "Success", description: `${fixtures.length} fixtures generated` });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to generate fixtures", variant: "destructive" });
      return { error };
    }
  };

  // ── Delete all matches in a batch ─────────────────────────────────────
  const deleteAllMatches = async () => {
    assertViewingCurrentSeason(isViewingCurrent, 'clear all matches');
    try {
      const eventCollections = ["goals", "assists", "yellow_cards", "red_cards", "match_attendance"];

      // Fetch only non-deleted matches + event docs, then keep only the current
      // season. Legacy records without a seasonId count as current.
      const [matchSnap, ...eventSnaps] = await Promise.all([
        getDocs(query(collection(db, "matches"), where("deletedAt", "==", null))),
        ...eventCollections.map((col) =>
          getDocs(query(collection(db, col), where("deletedAt", "==", null)))
        ),
      ]);

      const matchesInScope =
        currentSeasonId === null
          ? matchSnap.docs
          : matchSnap.docs.filter(
              (d) => seasonIdOf(d.data(), currentSeasonId) === currentSeasonId,
            );
      const matchIdsInScope = new Set(matchesInScope.map((d) => d.id));

      // Scope events by the matches being cleared, never by their own season
      // field, so an archived match's events can never be touched.
      const eventsInScope = eventSnaps.flatMap((snap) =>
        snap.docs.filter((d) => matchIdsInScope.has(d.data().matchId)),
      );

      // Firestore batch limit is 500 — chunk if needed
      const allRefs = [
        ...matchesInScope.map((d) => d.ref),
        ...eventsInScope.map((d) => d.ref),
      ];

      const BATCH_LIMIT = 490;
      for (let i = 0; i < allRefs.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        // Soft delete: mark each document with deletedAt instead of removing from database
        allRefs.slice(i, i + BATCH_LIMIT).forEach((ref) => batch.update(ref, { deletedAt: serverTimestamp() }));
        await batch.commit();
      }

      invalidate("matches", "goals", "assists", "yellowCards", "redCards", "attendance");
      toast({ title: "Success", description: "All match records cleared" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to clear records", variant: "destructive" });
      return { error };
    }
  };

  // ── Reorder matches within a match day (drag-to-reorder) ───────────────
  const reorderMatches = async (orderedIds: string[]) => {
    const previous = queryClient.getQueryData<Match[]>(QUERY_KEYS.matches);

    // Optimistically apply the new order so the UI doesn't flicker
    if (previous) {
      const orderMap = new Map(orderedIds.map((id, index) => [id, index]));
      queryClient.setQueryData<Match[]>(
        QUERY_KEYS.matches,
        previous.map((m) => (orderMap.has(m.id) ? { ...m, order: orderMap.get(m.id) } : m))
      );
    }

    try {
      const batch = writeBatch(db);
      orderedIds.forEach((id, index) => {
        batch.update(doc(db, "matches", id), { order: index });
      });
      await batch.commit();
      invalidate("matches");
      return { error: null };
    } catch (error) {
      // Roll back the optimistic update on failure
      if (previous) queryClient.setQueryData(QUERY_KEYS.matches, previous);
      toast({ title: "Error", description: "Failed to reorder matches", variant: "destructive" });
      return { error };
    }
  };

  // ── Record match stats ─────────────────────────────────────────────────
  const recordMatchStats = async (
    matchId: string,
    matchDay: number,
    stats: {
      goals:   { playerId: string; teamId: string; minute?: number | null }[];
      assists: { playerId: string; teamId: string; minute?: number | null }[];
      yellows: { playerId: string; teamId: string; minute?: number | null }[];
      reds:    { playerId: string; teamId: string; minute?: number | null }[];
      attendance?: { playerId: string; teamId: string; present: boolean }[];
    }
  ) => {
    try {
      const userInfo = await getCurrentUserRole();
      const matchSnap = await getDoc(doc(db, "matches", matchId));
      const matchLeagueId = matchSnap.exists()
        ? (matchSnap.data().leagueId as string | undefined)
        : undefined;
      const leagueId = matchLeagueId ?? userInfo?.leagueId ?? null;
      // Rewritten events belong to the match's season; only fall back to the
      // league's current season when the match itself has none.
      const matchSeasonId = matchSnap.exists()
        ? (matchSnap.data().seasonId as string | undefined)
        : undefined;
      const seasonId = resolveSeasonId(
        matchSeasonId ?? settings.currentSeasonId,
      );
      const batch = writeBatch(db);
      const ts = serverTimestamp();
      const eventBase = withSeasonId(
        { deletedAt: null, ...(leagueId ? { leagueId } : {}) },
        seasonId,
      );

      stats.goals.forEach((g) =>   batch.set(doc(collection(db, "goals")),        { ...g, minute: g.minute ?? null, matchId, matchDay, team_id_at_match: g.teamId, timestamp: ts, ...eventBase }));
      stats.assists.forEach((a) =>  batch.set(doc(collection(db, "assists")),      { ...a, minute: a.minute ?? null, matchId, matchDay, team_id_at_match: a.teamId, timestamp: ts, ...eventBase }));
      stats.yellows.forEach((y) =>  batch.set(doc(collection(db, "yellow_cards")), { ...y, minute: y.minute ?? null, matchId, matchDay, team_id_at_match: y.teamId, timestamp: ts, ...eventBase }));
      stats.reds.forEach((r) =>     batch.set(doc(collection(db, "red_cards")),    { ...r, minute: r.minute ?? null, matchId, matchDay, team_id_at_match: r.teamId, timestamp: ts, ...eventBase }));
      stats.attendance?.forEach((a) => batch.set(doc(collection(db, "match_attendance")), { ...a, matchId, matchDay, team_id_at_match: a.teamId, timestamp: ts, ...eventBase }));

      await batch.commit();
      invalidate("goals", "assists", "yellowCards", "redCards", "attendance");
      toast({ title: "Success", description: "Match statistics recorded" });
    } catch {
      toast({ title: "Error", description: "Failed to record stats", variant: "destructive" });
    }
  };

  const deleteMatchEvents = async (matchId: string) => {
    try {
      const snaps = await Promise.all(
        ["goals", "assists", "yellow_cards", "red_cards", "match_attendance"].map((col) =>
          getDocs(query(collection(db, col), where("matchId", "==", matchId)))
        )
      );
      const batch = writeBatch(db);
      const affectedPlayerIds = Array.from(
        new Set(
          snaps
            .flatMap((snap) => snap.docs.map((d) => d.data().playerId))
            .filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            ),
        ),
      );
      snaps.forEach((snap) => snap.docs.forEach((d) => batch.delete(d.ref)));
      await batch.commit();
      invalidate("goals", "assists", "yellowCards", "redCards", "attendance");
      void requestSuspensionReconcile(
        rawMatches.find((m) => m.id === matchId)?.leagueId,
        affectedPlayerIds,
      );
      toast({ title: "Success", description: "Match events cleared" });
    } catch {
      toast({ title: "Error", description: "Failed to clear events", variant: "destructive" });
    }
  };

  // ── Legacy addRecord / updateRecord (match_records collection) ────────
  const addRecord = async (record: Omit<MatchRecord, "id">) => {
    try {
      await addDoc(collection(db, "match_records"), {
        player_id:     record.playerId,
        match_date:    record.matchDate,
        opponent:      record.opponent,
        goals:         record.goals,
        assists:       record.assists,
        yellow_cards:  record.yellowCards,
        red_cards:     record.redCards,
        minutes_played: record.minutesPlayed,
      });
      toast({ title: "Success", description: "Record added successfully" });
      return { error: null };
    } catch (error) {
      toast({ title: "Error", description: "Failed to add record", variant: "destructive" });
      return { error };
    }
  };

  const updateRecord = async (id: string, updates: Partial<MatchRecord>) => {
    const dbUpdates: Record<string, unknown> = {};
    if (updates.goals          !== undefined) dbUpdates.goals          = updates.goals;
    if (updates.assists        !== undefined) dbUpdates.assists        = updates.assists;
    if (updates.yellowCards    !== undefined) dbUpdates.yellow_cards   = updates.yellowCards;
    if (updates.redCards       !== undefined) dbUpdates.red_cards      = updates.redCards;
    if (updates.minutesPlayed  !== undefined) dbUpdates.minutes_played = updates.minutesPlayed;
    try {
      await updateDoc(doc(db, "match_records", id), dbUpdates);
      toast({ title: "Success", description: "Record updated" });
    } catch {
      toast({ title: "Error", description: "Failed to update record", variant: "destructive" });
    }
  };

  // ─────────────────────────────────────────────
  // Event index maps — built once per data change, O(1) lookups
  // Instead of scanning the full goals/assists arrays for every
  // player on every render, we pre-group events by playerId once.
  // ─────────────────────────────────────────────

  // Map<playerId, PlayerEvent[]>
  const goalsByPlayer = useMemo(() => {
    const map = new Map<string, PlayerEvent[]>();
    goals.forEach((g) => {
      if (!map.has(g.playerId)) map.set(g.playerId, []);
      map.get(g.playerId)!.push(g);
    });
    return map;
  }, [goals]);

  const assistsByPlayer = useMemo(() => {
    const map = new Map<string, PlayerEvent[]>();
    assists.forEach((a) => {
      if (!map.has(a.playerId)) map.set(a.playerId, []);
      map.get(a.playerId)!.push(a);
    });
    return map;
  }, [assists]);

  const yellowsByPlayer = useMemo(() => {
    const map = new Map<string, PlayerEvent[]>();
    yellowCards.forEach((y) => {
      if (!map.has(y.playerId)) map.set(y.playerId, []);
      map.get(y.playerId)!.push(y);
    });
    return map;
  }, [yellowCards]);

  const redsByPlayer = useMemo(() => {
    const map = new Map<string, PlayerEvent[]>();
    redCards.forEach((r) => {
      if (!map.has(r.playerId)) map.set(r.playerId, []);
      map.get(r.playerId)!.push(r);
    });
    return map;
  }, [redCards]);

  const attendanceByPlayer = useMemo(() => {
    const map = new Map<string, MatchAttendance[]>();
    attendance.forEach((a) => {
      if (!a.present) return;
      if (!map.has(a.playerId)) map.set(a.playerId, []);
      map.get(a.playerId)!.push(a);
    });
    return map;
  }, [attendance]);

  // Map<matchId, Match> — O(1) match lookups instead of .find() per record
  const matchesById = useMemo(() => {
    const map = new Map<string, Match>();
    matches.forEach((m) => map.set(m.id, m));
    return map;
  }, [matches]);

  // Map<teamId, Team> — O(1) team lookups
  const teamsById = useMemo(() => {
    const map = new Map<string, Team>();
    teams.forEach((t) => map.set(t.id, t));
    return map;
  }, [teams]);

  // ─────────────────────────────────────────────
  // Derived / computed helpers
  // ─────────────────────────────────────────────

  const getTeamPlayers = (teamId: string) => players.filter((p) => p.teamId === teamId);
  const getTeamManager = (teamId: string) => players.find((p) => p.teamId === teamId && p.isManager);

  // O(1) per call — reads from pre-indexed maps, no array scanning.
  // Pass a teamId to get per-team stats; omit (or null) for all-time career stats.
  // The team a player represented is read from the time-locked snapshot.
  const getPlayerStats = useCallback((playerId: string, teamId?: string | null) => {
    const belongs = (e: { teamId?: string; team_id_at_match?: string }) =>
      !teamId || (e.team_id_at_match ?? e.teamId) === teamId;

    const playerGoals   = (goalsByPlayer.get(playerId)   ?? []).filter(belongs);
    const playerAssists = (assistsByPlayer.get(playerId) ?? []).filter(belongs);
    const playerYellows = (yellowsByPlayer.get(playerId) ?? []).filter(belongs);
    const playerReds    = (redsByPlayer.get(playerId)    ?? []).filter(belongs);
    const playerAttendance = (attendanceByPlayer.get(playerId) ?? []).filter(belongs);

    const matchIds = new Set([
      ...playerAttendance.map((a) => a.matchId),
      ...playerGoals.map((g) => g.matchId),
      ...playerAssists.map((a) => a.matchId),
      ...playerYellows.map((y) => y.matchId),
      ...playerReds.map((r) => r.matchId),
    ]);

    return {
      goals:       playerGoals.length,
      assists:     playerAssists.length,
      yellowCards: playerYellows.length,
      redCards:    playerReds.length,
      matches:     matchIds.size,
    };
  }, [goalsByPlayer, assistsByPlayer, yellowsByPlayer, redsByPlayer, attendanceByPlayer]);

  // Computed once when players or event maps change — not on every render
  const topScorers = useMemo(() =>
    players
      .map((p) => ({ player: p, stats: getPlayerStats(p.id) }))
      .sort((a, b) => b.stats.goals - a.stats.goals)
      .slice(0, 10),
    [players, getPlayerStats]
  );

  // Stable function reference — returns pre-memoised array
  const getTopScorers = useCallback(() => topScorers, [topScorers]);

  // Standings computed once when teams or matches change
  const standings = useMemo(() => {
    const table: Record<string, {
      id: string; name: string; logo?: string | null; color: string;
      played: number; won: number; drawn: number; lost: number;
      gf: number; ga: number; gd: number; pts: number;
    }> = {};

    teams.forEach((team) => {
      table[team.id] = {
        id: team.id, name: team.name, logo: team.logo, color: team.primaryColor,
        played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, pts: 0,
      };
    });

    matches.forEach((match) => {
      if (match.status !== 'played') return;
      const home = table[match.homeTeamId];
      const away = table[match.awayTeamId];
      if (!home || !away) return;

      home.played++; away.played++;
      home.gf += match.homeScore; home.ga += match.awayScore;
      away.gf += match.awayScore; away.ga += match.homeScore;

      if (match.homeScore > match.awayScore)      { home.won++; home.pts += 3; away.lost++; }
      else if (match.homeScore < match.awayScore) { away.won++; away.pts += 3; home.lost++; }
      else                                         { home.drawn++; away.drawn++; home.pts++; away.pts++; }
    });

    return Object.values(table)
      .map((t) => ({ ...t, gd: t.gf - t.ga }))
      .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf);
  }, [teams, matches]);

  // Stable function reference — returns pre-memoised array
  const getStandings = useCallback(() => standings, [standings]);

  // getPlayerRecords uses the index maps for O(1) lookups per event
  const getPlayerRecords = useCallback((playerId: string): MatchRecord[] => {
    const playerGoals   = goalsByPlayer.get(playerId)   ?? [];
    const playerAssists = assistsByPlayer.get(playerId) ?? [];
    const playerYellows = yellowsByPlayer.get(playerId) ?? [];
    const playerReds    = redsByPlayer.get(playerId)    ?? [];
    const playerAttendance = attendanceByPlayer.get(playerId) ?? [];

    const matchIds = new Set([
      ...playerAttendance.map((a) => a.matchId),
      ...playerGoals.map((g) => g.matchId),
      ...playerAssists.map((a) => a.matchId),
      ...playerYellows.map((y) => y.matchId),
      ...playerReds.map((r) => r.matchId),
    ]);

    // Time-lock: resolve the player's team per match from the event snapshot,
    // not from their current team. This keeps historical matches correct
    // after a transfer (player still shown with their team at match time).
    const teamByMatch = new Map<string, string>();
    const recordTeam = (e: { matchId: string; teamId?: string; team_id_at_match?: string }) => {
      const t = e.team_id_at_match ?? e.teamId;
      if (t && !teamByMatch.has(e.matchId)) teamByMatch.set(e.matchId, t);
    };
    [...playerGoals, ...playerAssists, ...playerYellows, ...playerReds, ...playerAttendance].forEach(recordTeam);

    return Array.from(matchIds).map((mId) => {
      const match = matchesById.get(mId);
      if (!match) return null;

      const playerTeamId = teamByMatch.get(mId)
        ?? players.find((p) => p.id === playerId)?.teamId;
      const opponentId   = match.homeTeamId === playerTeamId ? match.awayTeamId : match.homeTeamId;
      const opponentName = teamsById.get(opponentId)?.name ?? "Unknown Opponent";
      const rawDate      = match.createdAt?.seconds
        ? new Date(match.createdAt.seconds * 1000).toISOString()
        : new Date().toISOString();

      // Count events for this specific match using filtered arrays
      const matchGoals   = playerGoals.filter((g) => g.matchId === mId).length;
      const matchAssists = playerAssists.filter((a) => a.matchId === mId).length;
      const matchYellows = playerYellows.filter((y) => y.matchId === mId).length;
      const matchReds    = playerReds.filter((r) => r.matchId === mId).length;

      return {
        id:            `${playerId}_${mId}`,
        playerId,
        matchId:       mId,
        matchDate:     rawDate,
        opponent:      opponentName,
        goals:         matchGoals,
        assists:       matchAssists,
        yellowCards:   matchYellows,
        redCards:      matchReds,
        minutesPlayed: match.minutesPlayed || 90,
        teamId:        playerTeamId,
      };
    }).filter(Boolean) as MatchRecord[];
  }, [goalsByPlayer, assistsByPlayer, yellowsByPlayer, redsByPlayer, attendanceByPlayer, matchesById, teamsById, players]);

  return {
    // Data
    teams, players, matches, loading,
    goals, assists, yellowCards, redCards, attendance,
    transfers,
    // Unfiltered collections for id lookups and every-season readers
    unscoped,
    // Pre-computed (use these directly in components where possible)
    standings, topScorers,
    // Team
    addTeam, updateTeam, deleteTeam, approveTeam,
    // Player
    addPlayer, updatePlayer, deletePlayer, setManager, transferPlayer,
    // Match
    addMatch, addMatchesBatch, updateMatch, deleteMatch, deleteAllMatches,
    reorderMatches,
    recordMatchStats, deleteMatchEvents,
    // Records (legacy)
    addRecord, updateRecord,
    // Computed helpers (for per-player/per-team lookups)
    getTeamPlayers, getTeamManager,
    getPlayerStats, getTopScorers, getStandings, getPlayerRecords,
    // Manual refetch (escape hatch, rarely needed)
    refetch: () => {
      Object.values(QUERY_KEYS).forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
    },
  };
}