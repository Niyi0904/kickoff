'use client';

import { use, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  type DocumentData,
  type DocumentSnapshot,
  type QueryConstraint,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  MatchPageView,
  MatchPageLoading,
  MatchPageNotFound,
} from "@/components/matches/MatchPageView";
import type { LineupSideData } from "@/components/matches/MatchLineupsSection";
import { DEFAULT_SETTINGS } from "@/app/hooks/use-leagueSettings";
import { DEFAULT_FORMATION, FORMATIONS } from "@/lib/formation";
import {
  buildTimeline,
  MATCH_TIMELINE_EVENT_COLLECTIONS,
  type TimelineEvent,
  type UnmatchedAssist,
} from "@/lib/matchTimeline";
import { matchLineupId, type MatchLineup } from "@/lib/matchLineups";
import { recordsInSameSeasonAs } from "@/lib/seasonScope";
import type { Match, Player, Team, PlayerEvent } from "@/app/hooks/useAppData";

interface PublicMatchDetail {
  match: Match | null;
  homeTeam: Team | null;
  awayTeam: Team | null;
  venue: string;
  leagueName: string;
  currentSeasonId: string | null;
  timelineEvents: TimelineEvent[];
  unmatchedAssists: UnmatchedAssist[];
  timelineError: boolean;
  lineups: { home: MatchLineup | null; away: MatchLineup | null };
  lineupPlayers: Player[];
  leagueMatches?: Match[];
}

function mapTeam(snap: DocumentSnapshot<DocumentData> | null): Team | null {
  if (!snap || !snap.exists()) return null;
  const data = snap.data();
  if (data.deletedAt) return null;
  return {
    id: snap.id,
    name: data.name ?? "Unknown team",
    abbreviation: data.abbreviation ?? data.name?.substring(0, 3).toUpperCase() ?? "",
    approved: data.approved ?? true,
    logo: data.logo ?? null,
    primaryColor: data.primary_color ?? data.primaryColor ?? "",
    founded: data.founded ?? "",
    stadium: data.stadium ?? "",
    formation: data.formation ?? null,
    lineup: data.lineup ?? null,
  };
}

function mapPlayer(snap: DocumentSnapshot<DocumentData> | null): { id: string; name: string } | null {
  if (!snap || !snap.exists()) return null;
  const data = snap.data();
  if (data.deletedAt) return null;
  return { id: snap.id, name: data.name ?? "Unknown player" };
}

function teamCurrentFromTeam(team: Team | null): LineupSideData | null {
  if (!team || !team.lineup || team.lineup.length === 0) return null;
  const formation =
    team.formation && FORMATIONS[team.formation] ? team.formation : DEFAULT_FORMATION;
  return { formation, lineup: team.lineup };
}

/**
 * Read the two team lineups for a match. Only 'confirmed' lineups and those
 * matching the resolved league are surfaced; drafts and pending lineups never
 * leave this function, so the public UI cannot reveal that one exists.
 */
async function fetchConfirmedLineups(
  match: Match,
  resolvedLeagueId: string | null,
): Promise<{ home: MatchLineup | null; away: MatchLineup | null }> {
  const sides: Array<{ side: "home" | "away"; teamId?: string }> = [
    { side: "home", teamId: match.homeTeamId },
    { side: "away", teamId: match.awayTeamId },
  ];
  const result: { home: MatchLineup | null; away: MatchLineup | null } = {
    home: null,
    away: null,
  };

  await Promise.all(
    sides.map(async ({ side, teamId }) => {
      if (!teamId) return;
      const snap = await getDoc(doc(db, "match_lineups", matchLineupId(match.id, teamId)));
      if (!snap.exists()) return;
      const data = snap.data() as MatchLineup;
      if (data.status !== "confirmed") return;
      if (resolvedLeagueId && data.leagueId !== resolvedLeagueId) return;
      result[side] = data;
    }),
  );

  return result;
}

/** Fetch only the players referenced by the confirmed lineups. */
async function fetchLineupPlayers(
  lineups: { home: MatchLineup | null; away: MatchLineup | null },
): Promise<Player[]> {
  const ids = new Set<string>();
  for (const lineup of [lineups.home, lineups.away]) {
    if (!lineup || !lineup.lineup) continue;
    lineup.lineup.forEach((playerId) => {
      if (playerId) ids.add(playerId);
    });
  }

  const snaps = await Promise.all(
    Array.from(ids).map((playerId) => getDoc(doc(db, "players", playerId))),
  );

  const players: Player[] = [];
  snaps.forEach((snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.deletedAt) return;
    players.push({
      id: snap.id,
      name: data.name ?? "Unknown player",
      position: data.position ?? "",
      number: data.number ?? 0,
      teamId: data.teamId ?? data.team_id ?? "",
      isManager: data.is_manager ?? false,
    });
  });
  return players;
}

async function fetchMatchTimeline(
  match: Match,
  leagueIdFilter: QueryConstraint[],
): Promise<{ events: TimelineEvent[]; unmatchedAssists: UnmatchedAssist[] }> {
  const eventsByCol = {
    goals: [] as PlayerEvent[],
    assists: [] as PlayerEvent[],
    yellows: [] as PlayerEvent[],
    reds: [] as PlayerEvent[],
  };
  const collectionToKey: Record<
    (typeof MATCH_TIMELINE_EVENT_COLLECTIONS)[number],
    keyof typeof eventsByCol
  > = {
    goals: "goals",
    assists: "assists",
    yellow_cards: "yellows",
    red_cards: "reds",
  };

  // Fetch only the events for this match, scoped to the league when a
  // leagueId is resolved.
  await Promise.all(
    MATCH_TIMELINE_EVENT_COLLECTIONS.map(async (col) => {
      const snap = await getDocs(query(collection(db, col), ...leagueIdFilter));
      eventsByCol[collectionToKey[col]] = snap.docs.map((d) => ({ id: d.id, ...d.data() } as PlayerEvent));
    }),
  );

  // Our players fetcher follows this file's existing getDoc-by-id approach,
  // fetching only the player documents this match's events actually reference
  // (narrower than downloading the whole collection).
  const playerIds = new Set<string>();
  Object.values(eventsByCol).forEach((records) =>
    records.forEach((event) => event.playerId && playerIds.add(event.playerId)),
  );
  const playerSnaps = await Promise.all(
    Array.from(playerIds).map((playerId) => getDoc(doc(db, "players", playerId))),
  );
  const playerNameById = new Map<string, string>();
  playerSnaps.forEach((snap) => {
    const player = mapPlayer(snap);
    if (player) playerNameById.set(player.id, player.name);
  });

  return buildTimeline({
    match,
    goals: eventsByCol.goals,
    assists: eventsByCol.assists,
    yellows: eventsByCol.yellows,
    reds: eventsByCol.reds,
    playerName: (playerId: string) => playerNameById.get(playerId),
  });
}

async function fetchLeaguePlayedMatches(leagueId: string): Promise<Match[]> {
  const snap = await getDocs(
    query(collection(db, "matches"), where("leagueId", "==", leagueId)),
  );
  return snap.docs
    .filter((document) => {
      const data = document.data();
      return !data.deletedAt && data.status === "played";
    })
    .map((document) => ({ id: document.id, ...document.data() } as Match));
}

async function fetchPublicMatchDetail(matchId: string): Promise<PublicMatchDetail> {
  const [matchSnap, settingsSnap] = await Promise.all([
    getDoc(doc(db, "matches", matchId)),
    getDoc(doc(db, "settings", "league")),
  ]);

  const settings = settingsSnap.exists()
    ? { ...DEFAULT_SETTINGS, ...settingsSnap.data() }
    : DEFAULT_SETTINGS;
  const venue = settings.leagueVenue ?? DEFAULT_SETTINGS.leagueVenue;
  const leagueName = settings.seasonName ?? DEFAULT_SETTINGS.seasonName;
  const currentSeasonId =
    typeof settings.currentSeasonId === "string" && settings.currentSeasonId
      ? settings.currentSeasonId
      : null;

  if (!matchSnap.exists() || matchSnap.data().deletedAt) {
    return {
      match: null,
      homeTeam: null,
      awayTeam: null,
      venue,
      leagueName,
      currentSeasonId,
      timelineEvents: [],
      unmatchedAssists: [],
      timelineError: false,
      lineups: { home: null, away: null },
      lineupPlayers: [],
    };
  }

  const match = { id: matchSnap.id, ...matchSnap.data() } as Match;

  // Resolve the leagueId from the match itself. Matches without one fall back
  // to a matchId-only query (the rest of this file scopes no further, and
  // legacy records before leagueId backfills carry no leagueId).
  const resolvedLeagueId =
    typeof match.leagueId === "string" && match.leagueId ? match.leagueId : null;

  const leagueMatchesPromise = resolvedLeagueId
    ? fetchLeaguePlayedMatches(resolvedLeagueId).catch(() => undefined)
    : Promise.resolve(undefined);

  const [homeSnap, awaySnap, leagueMatches] = await Promise.all([
    match.homeTeamId ? getDoc(doc(db, "teams", match.homeTeamId)) : Promise.resolve(null),
    match.awayTeamId ? getDoc(doc(db, "teams", match.awayTeamId)) : Promise.resolve(null),
    leagueMatchesPromise,
  ]);

  let timelineEvents: TimelineEvent[] = [];
  let unmatchedAssists: UnmatchedAssist[] = [];
  let timelineError = false;
  let lineups: { home: MatchLineup | null; away: MatchLineup | null } = { home: null, away: null };
  let lineupPlayers: Player[] = [];

  if (match.status === "played") {
    const eventFilters: QueryConstraint[] = [where("matchId", "==", matchId)];
    if (resolvedLeagueId) eventFilters.push(where("leagueId", "==", resolvedLeagueId));

    try {
      const timeline = await fetchMatchTimeline(match, eventFilters);
      timelineEvents = timeline.events;
      unmatchedAssists = timeline.unmatchedAssists;
    } catch {
      // Keep the header; the page shows a "couldn't load events" message.
      timelineError = true;
    }
  }

  // Played matches render the frozen snapshot stored on the match itself.
  // Do not query match_lineups for them.
  if (match.status !== "played") {
    // Confirmed lineups only. Any failure here must not break the page.
    try {
      lineups = await fetchConfirmedLineups(match, resolvedLeagueId);
      lineupPlayers = await fetchLineupPlayers(lineups);
    } catch {
      lineups = { home: null, away: null };
      lineupPlayers = [];
    }
  }

  return {
    match,
    homeTeam: mapTeam(homeSnap),
    awayTeam: mapTeam(awaySnap),
    venue,
    leagueName,
    currentSeasonId,
    timelineEvents,
    unmatchedAssists,
    timelineError,
    lineups,
    lineupPlayers,
    leagueMatches,
  };
}

export default function PublicMatchDetailPage({
  params,
}: {
  params: Promise<{ matchId: string }>;
}) {
  const { matchId } = use(params);

  const { data, isLoading } = useQuery({
    queryKey: ["public-match", matchId],
    queryFn: () => fetchPublicMatchDetail(matchId),
    staleTime: 1000 * 60 * 2,
  });

  const match = data?.match ?? null;
  const currentSeasonId = data?.currentSeasonId ?? null;

  // Form/head-to-head always use the match's own season, never the URL season.
  const leagueMatches = useMemo(
    () =>
      match
        ? recordsInSameSeasonAs(
            match,
            data?.leagueMatches ?? [],
            currentSeasonId,
          )
        : [],
    [match, data?.leagueMatches, currentSeasonId],
  );

  // Keep ?season= on the fixtures back link when the match is not current.
  const backHref = useMemo(() => {
    const matchSeasonId =
      match && typeof match.seasonId === "string" && match.seasonId.trim()
        ? match.seasonId
        : currentSeasonId;
    const keepSeason =
      Boolean(matchSeasonId) &&
      Boolean(currentSeasonId) &&
      matchSeasonId !== currentSeasonId;
    const query = keepSeason
      ? `?season=${encodeURIComponent(matchSeasonId as string)}`
      : "";
    return `/public-league${query}#fixtures`;
  }, [match, currentSeasonId]);

  if (isLoading) {
    return <MatchPageLoading backHref={backHref} />;
  }

  if (!data?.match) {
    return <MatchPageNotFound backHref={backHref} />;
  }

  return (
    <MatchPageView
      match={data.match}
      homeTeam={data.homeTeam}
      awayTeam={data.awayTeam}
      venue={data.venue}
      leagueName={data.leagueName}
      backHref={backHref}
      timelineEvents={data.timelineEvents}
      unmatchedAssists={data.unmatchedAssists}
      timelineError={data.timelineError}
      frozenLineups={data.match.frozenLineups}
      leagueMatches={leagueMatches}
      lineupsSection={{
        lineups: data.lineups,
        players: data.lineupPlayers,
        viewer: null,
        lockedSides: { home: false, away: false },
        teamCurrentSides: {
          home: teamCurrentFromTeam(data.homeTeam),
          away: teamCurrentFromTeam(data.awayTeam),
        },
        onEdit: () => {},
      }}
    />
  );
}