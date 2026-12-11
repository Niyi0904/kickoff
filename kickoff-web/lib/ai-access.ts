// lib/ai-access.ts
// AI data-access layer — trusted server-side reads via the Firebase Admin SDK.
//
// Hardening rules enforced here:
//   1. Soft-deleted records (deletedAt set) are never returned (activeRecords).
//   2. Every stats/result read is scoped to ONE season (default = the league's
//      current season). Legacy records without a seasonId count as CURRENT and
//      are never dropped. An unknown/archived request never widens to all data.
//   3. Standings and top scorers are computed with the SAME pure helpers the
//      Standings and Stats pages use (lib/standingsCalc.ts, lib/teamForm.ts).
//   4. Every read is scoped to the requested league (legacy untagged rows are
//      treated as belonging to the single current league, mirroring the app's
//      own backfill rules).
//   5. No query-level limit can silently drop records; limits are applied in
//      memory after filtering.
//
// Firebase Admin is imported lazily inside getAdminDb() so the pure resolvers
// below can be unit-tested with plain fixtures and no network/Firebase.

import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { filterBySeason } from './seasonScope.ts';
import { computeStandingsTable } from './standingsCalc.ts';
import {
  toMatchLite,
  getAllHeadToHead,
  getLatestForm,
  formSummary,
  type RawMatchLike,
  type HeadToHead,
} from './teamForm.ts';

// ─────────────────────────────────────────────
// Public result types
// ─────────────────────────────────────────────

export type SeasonKind = 'current' | 'archived' | 'all';

/** Which season a payload covers. `status: 'all'` only when the league has no seasons. */
export interface SeasonInfo {
  id: string | null;
  name: string | null;
  status: SeasonKind;
}

export interface LeagueSummary {
  name: string;
  season: string;
  teamCount: number;
  playerCount: number;
  seasonInfo: SeasonInfo;
  generatedAt?: string;
}

export interface StandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  logo?: string | null;
  color: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  pts: number;
}

export interface MatchSummary {
  id: string;
  matchDay: number;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  scheduledDate?: string;
  time?: string;
}

export interface TopScorerEntry {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  goals: number;
}

export interface PlayerInfo {
  id: string;
  name: string;
  position: string;
  number: number;
  isManager: boolean;
  photo?: string | null;
}

/** Every async payload carries an ISO timestamp so the AI knows data freshness. */
export interface Timestamped {
  generatedAt?: string;
}

export interface StandingsResult extends Timestamped {
  season: SeasonInfo;
  standings: StandingRow[];
}

export interface ResultsResult extends Timestamped {
  season: SeasonInfo;
  results: MatchSummary[];
}

export interface FixturesResult extends Timestamped {
  season: SeasonInfo;
  fixtures: MatchSummary[];
}

export interface ScorersResult extends Timestamped {
  season: SeasonInfo;
  scorers: TopScorerEntry[];
}

export interface RosterResult extends Timestamped {
  season: SeasonInfo;
  roster: PlayerInfo[];
}

export interface LiveMatchSummary extends MatchSummary {
  matchPhase?: string | null;
  matchTimer?: number | null;
  stoppageTime?: number | null;
  homePossession?: number | null;
  awayPossession?: number | null;
  homeShots?: number | null;
  awayShots?: number | null;
  homeShotsOnTarget?: number | null;
  awayShotsOnTarget?: number | null;
  homeCorners?: number | null;
  awayCorners?: number | null;
  homeFouls?: number | null;
  awayFouls?: number | null;
}

export interface LiveMatchesResult extends Timestamped {
  season: SeasonInfo;
  matches: LiveMatchSummary[];
}

export type MatchEventType = 'goal' | 'assist' | 'yellow_card' | 'red_card';

export interface MatchEventDetail {
  type: MatchEventType;
  playerId: string;
  playerName: string;
  teamId: string;
  minute: number | null;
}

export interface MatchDetail {
  id: string;
  matchDay: number;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  scheduledDate?: string;
  time?: string;
  kickoffMs: number | null;
  events: MatchEventDetail[];
  live: {
    matchPhase: string | null;
    matchTimer: number | null;
    stoppageTime: number | null;
    homePossession: number | null;
    awayPossession: number | null;
    homeShots: number | null;
    awayShots: number | null;
    homeCorners: number | null;
    awayCorners: number | null;
    homeFouls: number | null;
    awayFouls: number | null;
  } | null;
}

export interface MatchDetailResult extends Timestamped {
  season: SeasonInfo;
  match: MatchDetail;
}

export interface DisciplineLeaderEntry {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  yellowCards: number;
  redCards: number;
  totalCards: number;
}

export interface CardLeadersResult extends Timestamped {
  season: SeasonInfo;
  leaders: DisciplineLeaderEntry[];
}

export interface SuspensionEntry {
  playerId: string;
  playerName: string;
  teamId: string | null;
  teamName: string | null;
  reason: 'red_card' | 'yellow_accumulation';
  matchesBanned: number;
  matchesServed: number;
  matchesRemaining: number;
  triggerMatchId: string | null;
  triggerMatchDay: number | null;
}

export interface SuspensionsResult extends Timestamped {
  season: SeasonInfo;
  suspensions: SuspensionEntry[];
}

export interface TransferEntry {
  id: string;
  playerId: string;
  playerName: string;
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string;
  toTeamName: string;
  transferDate: string | null;
}

export interface TransfersResult extends Timestamped {
  season: SeasonInfo;
  transfers: TransferEntry[];
}

export interface SeasonListEntry {
  id: string;
  name: string;
  status: 'active' | 'closed' | 'unknown';
  isCurrent: boolean;
}

export interface SeasonsResult extends Timestamped {
  currentSeasonId: string | null;
  seasons: SeasonListEntry[];
}

export interface PlayerStatBlock {
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  appearances: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  position: string;
  number: number;
  isManager: boolean;
  teamId: string;
  teamName: string;
  photo: string | null;
  seasonStats: PlayerStatBlock;
  careerStats: PlayerStatBlock;
}

export interface PlayerResult extends Timestamped {
  season: SeasonInfo;
  player: PlayerProfile;
}

export interface FormMatchEntry {
  matchId: string;
  result: 'W' | 'D' | 'L';
  goalsFor: number;
  goalsAgainst: number;
  opponentId: string;
  opponentName: string;
  wasHome: boolean;
}

export interface TeamFormResult extends Timestamped {
  season: SeasonInfo;
  teamId: string;
  teamName: string;
  form: FormMatchEntry[];
  summary: { wins: number; draws: number; losses: number };
}

export interface HeadToHeadMeeting {
  matchId: string;
  teamAGoals: number;
  teamBGoals: number;
  teamAWasHome: boolean;
  kickoffMs: number | null;
}

export interface HeadToHeadResult extends Timestamped {
  season: SeasonInfo;
  teamAId: string;
  teamAName: string;
  teamBId: string;
  teamBName: string;
  played: number;
  teamAWins: number;
  draws: number;
  teamBWins: number;
  teamAGoals: number;
  teamBGoals: number;
  meetings: HeadToHeadMeeting[];
}

// ─────────────────────────────────────────────
// Plain record shapes (used by the pure resolvers)
// ─────────────────────────────────────────────

export interface TeamRecord {
  id: string;
  name?: string;
  logo?: string | null;
  primaryColor?: string;
  leagueId?: string | null;
  deletedAt?: unknown;
}

export interface PlayerRecord {
  id: string;
  name?: string;
  position?: string;
  number?: number;
  teamId?: string;
  isManager?: boolean;
  photo?: string | null;
  leagueId?: string | null;
  deletedAt?: unknown;
}

export interface MatchRecordRaw extends RawMatchLike {
  leagueId?: string | null;
  seasonId?: string | null;
  deletedAt?: unknown;
  matchPhase?: string | null;
  matchTimer?: number | null;
  stoppageTime?: number | null;
  homePossession?: number | null;
  awayPossession?: number | null;
  homeShots?: number | null;
  awayShots?: number | null;
  homeShotsOnTarget?: number | null;
  awayShotsOnTarget?: number | null;
  homeCorners?: number | null;
  awayCorners?: number | null;
  homeFouls?: number | null;
  awayFouls?: number | null;
}

export interface EventRecord {
  id: string;
  playerId?: string;
  teamId?: string;
  team_id_at_match?: string;
  matchId?: string;
  minute?: number | null;
  seasonId?: string | null;
  leagueId?: string | null;
  deletedAt?: unknown;
}

export interface SeasonRecord {
  id: string;
  name?: string;
  status?: string;
  leagueId?: string | null;
  deletedAt?: unknown;
}

export interface SuspensionRecord {
  id: string;
  playerId?: string;
  leagueId?: string | null;
  reason?: 'red_card' | 'yellow_accumulation';
  triggerMatchId?: string | null;
  triggerMatchDay?: number | null;
  triggerTeamId?: string | null;
  matchesBanned?: number;
  matchesServed?: number;
  active?: boolean;
  status?: 'active' | 'served' | 'overridden' | 'voided';
  deletedAt?: unknown;
}

export interface TransferRecord {
  id: string;
  playerId?: string;
  fromTeamId?: string;
  toTeamId?: string;
  leagueId?: string | null;
  transferDate?: unknown;
  notes?: string;
  deletedAt?: unknown;
}

// ─────────────────────────────────────────────
// Small value helpers (no `any`)
// ─────────────────────────────────────────────

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function clampLimit(value: number, fallback = 10): number {
  if (!Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  return Math.min(Math.max(truncated, 1), 50);
}

// ─────────────────────────────────────────────
// Pure filters
// ─────────────────────────────────────────────

/** Drop anything carrying a `deletedAt`. Soft-deleted rows never count. */
export function activeRecords<T extends { deletedAt?: unknown }>(
  records: readonly T[],
): T[] {
  return records.filter((record) => record.deletedAt == null);
}

/**
 * A record belongs to the requested league when it is untagged (legacy rows in
 * the single-league era belong to the current league) or its `leagueId` is one
 * of the accepted ids for this request.
 */
export function belongsToLeague(
  record: { leagueId?: unknown },
  acceptedLeagueIds: ReadonlySet<string>,
): boolean {
  const raw = record.leagueId;
  if (typeof raw !== 'string' || raw.trim() === '') return true;
  return acceptedLeagueIds.has(raw.trim());
}

export function filterLeague<T extends { leagueId?: unknown }>(
  records: readonly T[],
  acceptedLeagueIds: ReadonlySet<string>,
): T[] {
  return records.filter((record) => belongsToLeague(record, acceptedLeagueIds));
}

/**
 * Resolve the season a request should cover.
 *
 * - No request → the league's current season (status `current`).
 * - Request by id or name → that season if it exists in the league.
 * - Unknown request → fall back to the current season, NEVER to all seasons.
 * - League with no currentSeasonId → no filter (status `all`).
 */
export function resolveSeason(input: {
  requestedSeason?: string | null;
  currentSeasonId: string | null;
  seasons: readonly SeasonRecord[];
}): SeasonInfo {
  const seasons = activeRecords(input.seasons);
  const currentSeasonId = input.currentSeasonId;
  const requested = nonEmptyString(input.requestedSeason);

  const infoFor = (id: string | null): SeasonInfo => {
    if (id === null) return { id: null, name: null, status: 'all' };
    const season = seasons.find((candidate) => candidate.id === id);
    return {
      id,
      name: season?.name ?? null,
      status: id === currentSeasonId ? 'current' : 'archived',
    };
  };

  if (requested) {
    const byId = seasons.find((season) => season.id === requested);
    const byName = seasons.find(
      (season) => nonEmptyString(season.name)?.toLowerCase() === requested.toLowerCase(),
    );
    const match = byId ?? byName;
    if (match) return infoFor(match.id);
    // Unknown season → current season (never widen to all seasons).
    return infoFor(currentSeasonId);
  }

  return infoFor(currentSeasonId);
}

// ─────────────────────────────────────────────
// Pure resolvers (unit-testable, no Firebase)
// ─────────────────────────────────────────────

export function buildLeagueSummary(input: {
  settingsName: string;
  teams: readonly TeamRecord[];
  players: readonly PlayerRecord[];
  season: SeasonInfo;
}): LeagueSummary {
  const teams = activeRecords(input.teams);
  const players = activeRecords(input.players);
  return {
    name: input.settingsName || 'Current Season',
    season: input.season.name ?? input.settingsName ?? 'Current Season',
    teamCount: teams.length,
    playerCount: players.length,
    seasonInfo: input.season,
  };
}

export function buildStandings(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  points: { win: number; draw: number; loss: number };
  season: SeasonInfo;
  currentSeasonId: string | null;
  venue?: 'all' | 'home' | 'away';
}): StandingsResult {
  const teams = activeRecords(input.teams);
  const matches = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  );
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const lites = matches.map((match) => toMatchLite(match));

  const rows = computeStandingsTable({
    teamIds: teams.map((team) => team.id),
    matches: lites,
    points: input.points,
    venue: input.venue ?? 'all',
  });

  const standings: StandingRow[] = rows.map((row, index) => {
    const team = teamById.get(row.teamId);
    return {
      rank: index + 1,
      teamId: row.teamId,
      teamName: team?.name ?? 'Unknown',
      logo: team?.logo ?? null,
      color: team?.primaryColor ?? '',
      played: row.played,
      won: row.wins,
      drawn: row.draws,
      lost: row.losses,
      gf: row.goalsFor,
      ga: row.goalsAgainst,
      gd: row.goalDifference,
      pts: row.points,
    };
  });

  return { season: input.season, standings };
}

function toMatchSummary(
  match: MatchRecordRaw,
  teamNames: ReadonlyMap<string, string>,
): MatchSummary {
  const homeTeamId = typeof match.homeTeamId === 'string' ? match.homeTeamId : '';
  const awayTeamId = typeof match.awayTeamId === 'string' ? match.awayTeamId : '';
  return {
    id: match.id,
    matchDay: asNumber(match.matchDay) ?? 0,
    homeTeamId,
    homeTeamName: teamNames.get(homeTeamId) ?? 'Unknown',
    awayTeamId,
    awayTeamName: teamNames.get(awayTeamId) ?? 'Unknown',
    homeScore: asNumber(match.homeScore) ?? null,
    awayScore: asNumber(match.awayScore) ?? null,
    status: asString(match.status) ?? '',
    scheduledDate: match.scheduledDate ?? undefined,
    time: match.time ?? undefined,
  };
}

export function buildRecentResults(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): ResultsResult {
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const entries = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  )
    .filter((match) => match.status === 'played')
    .map((match) => ({ match, lite: toMatchLite(match) }));

  entries.sort(
    (a, b) =>
      (b.lite.matchDay ?? 0) - (a.lite.matchDay ?? 0) ||
      (b.lite.kickoffMs ?? 0) - (a.lite.kickoffMs ?? 0) ||
      b.lite.id.localeCompare(a.lite.id),
  );

  const results = entries
    .slice(0, clampLimit(input.limit))
    .map((entry) => toMatchSummary(entry.match, teamNames));

  return { season: input.season, results };
}

export function buildUpcomingFixtures(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): FixturesResult {
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const entries = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  )
    .filter((match) => match.status === 'upcoming')
    .map((match) => ({ match, lite: toMatchLite(match) }));

  entries.sort((a, b) => {
    const aKick = a.lite.kickoffMs;
    const bKick = b.lite.kickoffMs;
    if (aKick != null && bKick != null && aKick !== bKick) return aKick - bKick;
    if (aKick != null && bKick == null) return -1;
    if (aKick == null && bKick != null) return 1;
    return (
      (a.lite.matchDay ?? 0) - (b.lite.matchDay ?? 0) ||
      (a.lite.order ?? 0) - (b.lite.order ?? 0) ||
      a.lite.id.localeCompare(b.lite.id)
    );
  });

  const fixtures = entries
    .slice(0, clampLimit(input.limit))
    .map((entry) => toMatchSummary(entry.match, teamNames));

  return { season: input.season, fixtures };
}

export function buildTopScorers(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  goals: readonly EventRecord[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): ScorersResult {
  const players = activeRecords(input.players);
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const goals = filterBySeason(
    activeRecords(input.goals),
    input.season.id,
    input.currentSeasonId,
  );

  const goalCounts = new Map<string, number>();
  for (const goal of goals) {
    const playerId = asString(goal.playerId);
    if (!playerId) continue;
    goalCounts.set(playerId, (goalCounts.get(playerId) ?? 0) + 1);
  }

  const scorers = players
    .map((player) => {
      const teamId = asString(player.teamId) ?? '';
      return {
        playerId: player.id,
        playerName: player.name ?? 'Unknown',
        teamId,
        teamName: teamId ? teamNames.get(teamId) ?? 'Unknown' : 'Unknown',
        goals: goalCounts.get(player.id) ?? 0,
      };
    })
    .filter((entry) => entry.goals > 0)
    .sort(
      (a, b) =>
        b.goals - a.goals ||
        a.playerName.localeCompare(b.playerName) ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, clampLimit(input.limit));

  return { season: input.season, scorers };
}

export function buildTeamRoster(input: {
  players: readonly PlayerRecord[];
  teamId: string;
  season: SeasonInfo;
}): RosterResult {
  const roster = activeRecords(input.players)
    .filter((player) => (asString(player.teamId) ?? '') === input.teamId)
    .map((player) => ({
      id: player.id,
      name: player.name ?? 'Unknown',
      position: player.position ?? '',
      number: asNumber(player.number) ?? 0,
      isManager: player.isManager ?? false,
      photo: player.photo ?? null,
    }));

  return { season: input.season, roster };
}

export function buildLiveMatches(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): LiveMatchesResult {
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const entries = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  )
    .filter((match) => match.status === 'live')
    .map((match) => ({ match, lite: toMatchLite(match) }));

  entries.sort(
    (a, b) =>
      (a.lite.matchDay ?? 0) - (b.lite.matchDay ?? 0) ||
      (a.lite.order ?? 0) - (b.lite.order ?? 0) ||
      a.lite.id.localeCompare(b.lite.id),
  );

  const matches = entries.slice(0, clampLimit(input.limit)).map(({ match }) => {
    const summary = toMatchSummary(match, teamNames);
    return {
      ...summary,
      matchPhase: match.matchPhase ?? null,
      matchTimer: match.matchTimer ?? null,
      stoppageTime: match.stoppageTime ?? null,
      homePossession: match.homePossession ?? null,
      awayPossession: match.awayPossession ?? null,
      homeShots: match.homeShots ?? null,
      awayShots: match.awayShots ?? null,
      homeShotsOnTarget: match.homeShotsOnTarget ?? null,
      awayShotsOnTarget: match.awayShotsOnTarget ?? null,
      homeCorners: match.homeCorners ?? null,
      awayCorners: match.awayCorners ?? null,
      homeFouls: match.homeFouls ?? null,
      awayFouls: match.awayFouls ?? null,
    };
  });

  return { season: input.season, matches };
}

export function buildMatchDetail(input: {
  teams: readonly TeamRecord[];
  players: readonly PlayerRecord[];
  match: MatchRecordRaw;
  goals: readonly EventRecord[];
  assists: readonly EventRecord[];
  yellowCards: readonly EventRecord[];
  redCards: readonly EventRecord[];
  season: SeasonInfo;
  currentSeasonId: string | null;
}): MatchDetailResult {
  const match = input.match;
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const playerNames = new Map(
    activeRecords(input.players).map((player) => [player.id, player.name ?? 'Unknown']),
  );
  const homeTeamId = typeof match.homeTeamId === 'string' ? match.homeTeamId : '';
  const awayTeamId = typeof match.awayTeamId === 'string' ? match.awayTeamId : '';
  const summary = toMatchSummary(match, teamNames);

  const eventOf = (type: MatchEventType, event: EventRecord): MatchEventDetail => ({
    type,
    playerId: event.playerId ?? '',
    playerName: playerNames.get(event.playerId ?? '') ?? 'Unknown',
    teamId: event.teamId ?? event.team_id_at_match ?? '',
    minute: asNumber(event.minute) ?? null,
  });

  const inMatch = (event: EventRecord) => (event.matchId ?? '') === match.id;
  const seasonEvents = (events: readonly EventRecord[]) =>
    filterBySeason(activeRecords(events), input.season.id, input.currentSeasonId).filter(inMatch);

  const events: MatchEventDetail[] = [
    ...seasonEvents(input.goals).map((event) => eventOf('goal', event)),
    ...seasonEvents(input.assists).map((event) => eventOf('assist', event)),
    ...seasonEvents(input.yellowCards).map((event) => eventOf('yellow_card', event)),
    ...seasonEvents(input.redCards).map((event) => eventOf('red_card', event)),
  ].sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0) || a.type.localeCompare(b.type));

  return {
    season: input.season,
    match: {
      ...summary,
      homeTeamId,
      awayTeamId,
      kickoffMs: toMatchLite(match).kickoffMs ?? null,
      events,
      live:
        match.status === 'live'
          ? {
              matchPhase: match.matchPhase ?? null,
              matchTimer: match.matchTimer ?? null,
              stoppageTime: match.stoppageTime ?? null,
              homePossession: match.homePossession ?? null,
              awayPossession: match.awayPossession ?? null,
              homeShots: match.homeShots ?? null,
              awayShots: match.awayShots ?? null,
              homeCorners: match.homeCorners ?? null,
              awayCorners: match.awayCorners ?? null,
              homeFouls: match.homeFouls ?? null,
              awayFouls: match.awayFouls ?? null,
            }
          : null,
    },
  };
}

export function buildTopAssists(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  assists: readonly EventRecord[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): ScorersResult {
  const players = activeRecords(input.players);
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const assists = filterBySeason(
    activeRecords(input.assists),
    input.season.id,
    input.currentSeasonId,
  );

  const counts = new Map<string, number>();
  for (const assist of assists) {
    const playerId = asString(assist.playerId);
    if (!playerId) continue;
    counts.set(playerId, (counts.get(playerId) ?? 0) + 1);
  }

  const scorers = players
    .map((player) => {
      const teamId = asString(player.teamId) ?? '';
      return {
        playerId: player.id,
        playerName: player.name ?? 'Unknown',
        teamId,
        teamName: teamNames.get(teamId) ?? 'Unknown',
        goals: counts.get(player.id) ?? 0,
      };
    })
    .filter((entry) => entry.goals > 0)
    .sort(
      (a, b) =>
        b.goals - a.goals ||
        a.playerName.localeCompare(b.playerName) ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, clampLimit(input.limit));

  return { season: input.season, scorers };
}

export function buildCardLeaders(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  yellowCards: readonly EventRecord[];
  redCards: readonly EventRecord[];
  limit: number;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): CardLeadersResult {
  const players = activeRecords(input.players);
  const teams = activeRecords(input.teams);
  const teamNames = new Map(teams.map((team) => [team.id, team.name ?? 'Unknown']));
  const yellows = filterBySeason(
    activeRecords(input.yellowCards),
    input.season.id,
    input.currentSeasonId,
  );
  const reds = filterBySeason(
    activeRecords(input.redCards),
    input.season.id,
    input.currentSeasonId,
  );

  const count = (events: readonly EventRecord[]): Map<string, number> => {
    const map = new Map<string, number>();
    for (const event of events) {
      const playerId = asString(event.playerId);
      if (!playerId) continue;
      map.set(playerId, (map.get(playerId) ?? 0) + 1);
    }
    return map;
  };
  const yellowCounts = count(yellows);
  const redCounts = count(reds);
  const playerIds = new Set([...yellowCounts.keys(), ...redCounts.keys()]);

  const leaders = players
    .filter((player) => playerIds.has(player.id))
    .map((player) => {
      const teamId = asString(player.teamId) ?? '';
      const yellowCards = yellowCounts.get(player.id) ?? 0;
      const redCards = redCounts.get(player.id) ?? 0;
      return {
        playerId: player.id,
        playerName: player.name ?? 'Unknown',
        teamId,
        teamName: teamNames.get(teamId) ?? 'Unknown',
        yellowCards,
        redCards,
        totalCards: yellowCards + redCards,
      };
    })
    .sort(
      (a, b) =>
        b.totalCards - a.totalCards ||
        b.redCards - a.redCards ||
        b.yellowCards - a.yellowCards ||
        a.playerName.localeCompare(b.playerName),
    )
    .slice(0, clampLimit(input.limit));

  return { season: input.season, leaders };
}

export function buildSuspensions(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  suspensions: readonly SuspensionRecord[];
  season: SeasonInfo;
}): SuspensionsResult {
  const teamNames = new Map(
    activeRecords(input.teams).map((team) => [team.id, team.name ?? 'Unknown']),
  );
  const players = new Map(activeRecords(input.players).map((player) => [player.id, player]));

  const suspensions = activeRecords(input.suspensions)
    .filter((suspension) => {
      if (suspension.status === 'overridden' || suspension.status === 'voided') return false;
      if (suspension.active === false) return false;
      const served = asNumber(suspension.matchesServed) ?? 0;
      const banned = asNumber(suspension.matchesBanned) ?? 0;
      return served < banned;
    })
    .map((suspension) => {
      const playerId = asString(suspension.playerId) ?? '';
      const player = players.get(playerId);
      const teamId = suspension.triggerTeamId ?? asString(player?.teamId) ?? null;
      const banned = asNumber(suspension.matchesBanned) ?? 0;
      const served = asNumber(suspension.matchesServed) ?? 0;
      return {
        playerId,
        playerName: player?.name ?? 'Unknown',
        teamId,
        teamName: teamId ? teamNames.get(teamId) ?? 'Unknown' : null,
        reason: (suspension.reason ?? 'red_card') as 'red_card' | 'yellow_accumulation',
        matchesBanned: banned,
        matchesServed: served,
        matchesRemaining: Math.max(banned - served, 0),
        triggerMatchId: suspension.triggerMatchId ?? null,
        triggerMatchDay: asNumber(suspension.triggerMatchDay) ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.matchesRemaining - a.matchesRemaining ||
        a.playerName.localeCompare(b.playerName),
    );

  return { season: input.season, suspensions };
}

export function buildTransfers(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  transfers: readonly TransferRecord[];
  limit: number;
  season: SeasonInfo;
}): TransfersResult {
  const teamNames = new Map(
    activeRecords(input.teams).map((team) => [team.id, team.name ?? 'Unknown']),
  );
  const playerNames = new Map(
    activeRecords(input.players).map((player) => [player.id, player.name ?? 'Unknown']),
  );

  const transfers = activeRecords(input.transfers)
    .map((transfer) => ({ transfer, date: timestampToIso(transfer.transferDate) }))
    .sort((a, b) => {
      const aKey = a.date ?? '';
      const bKey = b.date ?? '';
      if (aKey !== bKey) return bKey > aKey ? 1 : -1;
      return a.transfer.id.localeCompare(b.transfer.id);
    })
    .slice(0, clampLimit(input.limit))
    .map(({ transfer, date }) => {
      const fromTeamId = transfer.fromTeamId ?? '';
      const toTeamId = transfer.toTeamId ?? '';
      return {
        id: transfer.id,
        playerId: transfer.playerId ?? '',
        playerName: playerNames.get(transfer.playerId ?? '') ?? 'Unknown',
        fromTeamId,
        fromTeamName: teamNames.get(fromTeamId) ?? 'Unknown',
        toTeamId,
        toTeamName: teamNames.get(toTeamId) ?? 'Unknown',
        transferDate: date,
      };
    });

  return { season: input.season, transfers };
}

export function buildSeasons(input: {
  seasons: readonly SeasonRecord[];
  currentSeasonId: string | null;
}): SeasonsResult {
  const seasons = activeRecords(input.seasons)
    .map((season) => {
      const status =
        season.status === 'active' || season.status === 'closed' ? season.status : 'unknown';
      return {
        id: season.id,
        name: season.name ?? 'Unknown',
        status: status as 'active' | 'closed' | 'unknown',
        isCurrent: season.id === input.currentSeasonId,
      };
    })
    .sort((a, b) => b.id.localeCompare(a.id));

  return { currentSeasonId: input.currentSeasonId, seasons };
}

export function buildPlayerStats(input: {
  players: readonly PlayerRecord[];
  teams: readonly TeamRecord[];
  playerId: string;
  goals: readonly EventRecord[];
  assists: readonly EventRecord[];
  yellowCards: readonly EventRecord[];
  redCards: readonly EventRecord[];
  season: SeasonInfo;
  currentSeasonId: string | null;
}): PlayerResult {
  const player = activeRecords(input.players).find((entry) => entry.id === input.playerId);
  if (!player) {
    throw new Error(`Player ${input.playerId} not found in league`);
  }
  const teamNames = new Map(
    activeRecords(input.teams).map((team) => [team.id, team.name ?? 'Unknown']),
  );
  const teamId = asString(player.teamId) ?? '';

  const block = (events: readonly EventRecord[], scoped: boolean): PlayerStatBlock => {
    const source = scoped
      ? filterBySeason(activeRecords(events), input.season.id, input.currentSeasonId)
      : activeRecords(events);
    const mine = source.filter((event) => (event.playerId ?? '') === input.playerId);
    return {
      goals: mine.length,
      assists: 0,
      yellowCards: 0,
      redCards: 0,
      appearances: new Set(mine.map((event) => event.matchId ?? '').filter(Boolean)).size,
    };
  };

  const seasonGoals = block(input.goals, true);
  const seasonAssists = block(input.assists, true);
  const seasonYellows = block(input.yellowCards, true);
  const seasonReds = block(input.redCards, true);
  const careerGoals = block(input.goals, false);
  const careerAssists = block(input.assists, false);
  const careerYellows = block(input.yellowCards, false);
  const careerReds = block(input.redCards, false);

  const combine = (
    goals: PlayerStatBlock,
    assists: PlayerStatBlock,
    yellows: PlayerStatBlock,
    reds: PlayerStatBlock,
    appearances: number,
  ): PlayerStatBlock => ({
    goals: goals.goals,
    assists: assists.goals,
    yellowCards: yellows.goals,
    redCards: reds.goals,
    appearances,
  });

  const appearancesOf = (...blocks: PlayerStatBlock[]): number => {
    let max = 0;
    for (const item of blocks) max = Math.max(max, item.appearances);
    return max;
  };

  return {
    season: input.season,
    player: {
      id: player.id,
      name: player.name ?? 'Unknown',
      position: player.position ?? '',
      number: asNumber(player.number) ?? 0,
      isManager: player.isManager ?? false,
      teamId,
      teamName: teamNames.get(teamId) ?? 'Unknown',
      photo: player.photo ?? null,
      seasonStats: combine(
        seasonGoals,
        seasonAssists,
        seasonYellows,
        seasonReds,
        appearancesOf(seasonGoals, seasonAssists, seasonYellows, seasonReds),
      ),
      careerStats: combine(
        careerGoals,
        careerAssists,
        careerYellows,
        careerReds,
        appearancesOf(careerGoals, careerAssists, careerYellows, careerReds),
      ),
    },
  };
}

export function buildTeamForm(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  teamId: string;
  limit: number;
  venue?: 'all' | 'home' | 'away';
  season: SeasonInfo;
  currentSeasonId: string | null;
}): TeamFormResult {
  const team = activeRecords(input.teams).find((entry) => entry.id === input.teamId);
  if (!team) {
    throw new Error(`Team ${input.teamId} not found in league`);
  }
  const teamNames = new Map(
    activeRecords(input.teams).map((entry) => [entry.id, entry.name ?? 'Unknown']),
  );
  const lites = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  ).map((match) => toMatchLite(match));

  const entries = getLatestForm({
    teamId: input.teamId,
    allMatches: lites,
    limit: clampLimit(input.limit),
    venue: input.venue ?? 'all',
  });
  const summary = formSummary(entries);
  const form = entries.map((entry) => ({
    matchId: entry.matchId,
    result: entry.result,
    goalsFor: entry.goalsFor,
    goalsAgainst: entry.goalsAgainst,
    opponentId: entry.opponentId,
    opponentName: teamNames.get(entry.opponentId) ?? 'Unknown',
    wasHome: entry.wasHome,
  }));

  return {
    season: input.season,
    teamId: team.id,
    teamName: team.name ?? teamNames.get(team.id) ?? 'Unknown',
    form,
    summary: { wins: summary.w, draws: summary.d, losses: summary.l },
  };
}

export function buildHeadToHead(input: {
  teams: readonly TeamRecord[];
  matches: readonly MatchRecordRaw[];
  teamAId: string;
  teamBId: string;
  season: SeasonInfo;
  currentSeasonId: string | null;
}): HeadToHeadResult {
  const teams = activeRecords(input.teams);
  const teamA = teams.find((entry) => entry.id === input.teamAId);
  const teamB = teams.find((entry) => entry.id === input.teamBId);
  if (!teamA) throw new Error(`Team ${input.teamAId} not found in league`);
  if (!teamB) throw new Error(`Team ${input.teamBId} not found in league`);

  const lites = filterBySeason(
    activeRecords(input.matches),
    input.season.id,
    input.currentSeasonId,
  ).map((match) => toMatchLite(match));

  const result: HeadToHead = getAllHeadToHead({
    teamAId: input.teamAId,
    teamBId: input.teamBId,
    allMatches: lites,
  });

  return {
    season: input.season,
    teamAId: teamA.id,
    teamAName: teamA.name ?? 'Unknown',
    teamBId: teamB.id,
    teamBName: teamB.name ?? 'Unknown',
    played: result.played,
    teamAWins: result.teamAWins,
    draws: result.draws,
    teamBWins: result.teamBWins,
    teamAGoals: result.teamAGoals,
    teamBGoals: result.teamBGoals,
    meetings: result.meetings,
  };
}

// ─────────────────────────────────────────────
// API-key check (unchanged contract)
// ─────────────────────────────────────────────

const AI_ACCESS_API_KEY_VAR = 'AI_ACCESS_API_KEY';

export function checkApiKey(authHeader: string | null): void {
  const expected = process.env[AI_ACCESS_API_KEY_VAR];
  if (!expected) {
    throw new Error('AI_ACCESS_API_KEY is not configured on the server.');
  }
  if (!authHeader) {
    throw new Error('Missing Authorization header.');
  }
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (token !== expected) {
    throw new Error('Invalid API key.');
  }
}

// ─────────────────────────────────────────────
// Firebase Admin (lazy, so pure resolvers stay importable in tests)
// ─────────────────────────────────────────────

async function getAdminDb(): Promise<Firestore> {
  const adminApp = await import('firebase-admin/app');
  const adminFirestore = await import('firebase-admin/firestore');

  const existing = adminApp.getApps()[0];
  if (existing) return adminFirestore.getFirestore(existing);

  const rawKey = process.env.FIREBASE_PRIVATE_KEY;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

  const app =
    rawKey && clientEmail && projectId
      ? adminApp.initializeApp({
          credential: adminApp.cert({
            projectId,
            clientEmail,
            privateKey: rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
          }),
        })
      : adminApp.initializeApp();

  return adminFirestore.getFirestore(app);
}

// ─────────────────────────────────────────────
// League validation
// ─────────────────────────────────────────────

async function validateLeague(db: Firestore, leagueId: string): Promise<void> {
  // The app singleton is settings/league. A dedicated leagues/{id} doc is
  // accepted for forward-compatibility with multi-league deployments.
  const snap = await db.collection('settings').doc('league').get();
  if (!snap.exists) {
    throw new Error(`League "${leagueId}" not found.`);
  }
  if (leagueId !== 'league') {
    const leagueSnap = await db.collection('leagues').doc(leagueId).get();
    if (!leagueSnap.exists) {
      throw new Error(`League with id "${leagueId}" not found.`);
    }
  }
}

// ─────────────────────────────────────────────
// Firestore document mappers (no `any`)
// ─────────────────────────────────────────────

function mapTeam(doc: QueryDocumentSnapshot): TeamRecord {
  const data = doc.data() as Record<string, unknown>;
  return {
    id: doc.id,
    name: asString(data.name),
    logo: asString(data.logo) ?? null,
    primaryColor: asString(data.primary_color) ?? asString(data.primaryColor) ?? '',
    leagueId: nonEmptyString(data.leagueId),
    deletedAt: data.deletedAt ?? null,
  };
}

function mapPlayer(doc: QueryDocumentSnapshot): PlayerRecord {
  const data = doc.data() as Record<string, unknown>;
  const isManager =
    typeof data.is_manager === 'boolean'
      ? data.is_manager
      : typeof data.isManager === 'boolean'
        ? data.isManager
        : false;
  return {
    id: doc.id,
    name: asString(data.name),
    position: asString(data.position),
    number: asNumber(data.number),
    teamId: asString(data.team_id) ?? asString(data.teamId),
    isManager,
    photo: asString(data.photo) ?? null,
    leagueId: nonEmptyString(data.leagueId),
    deletedAt: data.deletedAt ?? null,
  };
}

function mapMatch(doc: QueryDocumentSnapshot): MatchRecordRaw {
  const data = doc.data() as Record<string, unknown>;
  return {
    id: doc.id,
    homeTeamId: asString(data.homeTeamId) ?? null,
    awayTeamId: asString(data.awayTeamId) ?? null,
    homeScore: asNumber(data.homeScore) ?? null,
    awayScore: asNumber(data.awayScore) ?? null,
    status: asString(data.status) ?? '',
    matchDay: asNumber(data.matchDay) ?? null,
    order: asNumber(data.order) ?? null,
    kickoffAt: (data.kickoffAt as RawMatchLike['kickoffAt']) ?? null,
    scheduledDate: asString(data.scheduledDate) ?? null,
    time: asString(data.time) ?? null,
    leagueId: nonEmptyString(data.leagueId),
    seasonId: nonEmptyString(data.seasonId),
    deletedAt: data.deletedAt ?? null,
  };
}

function mapEvent(doc: QueryDocumentSnapshot): EventRecord {
  const data = doc.data() as Record<string, unknown>;
  return {
    id: doc.id,
    playerId: asString(data.playerId),
    teamId: asString(data.teamId),
    team_id_at_match: asString(data.team_id_at_match),
    matchId: asString(data.matchId),
    seasonId: nonEmptyString(data.seasonId),
    leagueId: nonEmptyString(data.leagueId),
    deletedAt: data.deletedAt ?? null,
  };
}

function mapSeason(doc: QueryDocumentSnapshot): SeasonRecord {
  const data = doc.data() as Record<string, unknown>;
  return {
    id: doc.id,
    name: asString(data.name),
    status: asString(data.status),
    leagueId: nonEmptyString(data.leagueId),
    deletedAt: data.deletedAt ?? null,
  };
}

function mapSuspension(doc: QueryDocumentSnapshot): SuspensionRecord {
  const data = doc.data() as Record<string, unknown>;
  const reason =
    data.reason === 'red_card' || data.reason === 'yellow_accumulation'
      ? data.reason
      : undefined;
  const status =
    data.status === 'active' ||
    data.status === 'served' ||
    data.status === 'overridden' ||
    data.status === 'voided'
      ? data.status
      : undefined;
  return {
    id: doc.id,
    playerId: asString(data.playerId),
    leagueId: nonEmptyString(data.leagueId),
    reason,
    triggerMatchId: asString(data.triggerMatchId) ?? null,
    triggerMatchDay: asNumber(data.triggerMatchDay) ?? null,
    triggerTeamId: asString(data.triggerTeamId) ?? null,
    matchesBanned: asNumber(data.matchesBanned) ?? 0,
    matchesServed: asNumber(data.matchesServed) ?? 0,
    active: typeof data.active === 'boolean' ? data.active : undefined,
    status,
    deletedAt: data.deletedAt ?? null,
  };
}

function mapTransfer(doc: QueryDocumentSnapshot): TransferRecord {
  const data = doc.data() as Record<string, unknown>;
  return {
    id: doc.id,
    playerId: asString(data.playerId),
    fromTeamId: asString(data.fromTeamId),
    toTeamId: asString(data.toTeamId),
    leagueId: nonEmptyString(data.leagueId),
    transferDate: data.transferDate ?? null,
    notes: asString(data.notes),
    deletedAt: data.deletedAt ?? null,
  };
}

/** Resolve a Firestore Timestamp-ish value to an ISO string, or null. */
function timestampToIso(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const maybe = value as { toDate?: unknown; seconds?: unknown };
  if (typeof maybe.toDate === 'function') {
    const date = (maybe.toDate as () => Date)();
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof maybe.seconds === 'number') {
    return new Date(maybe.seconds * 1000).toISOString();
  }
  return null;
}

async function readCollection<T>(
  db: Firestore,
  name: string,
  map: (doc: QueryDocumentSnapshot) => T,
): Promise<T[]> {
  const snap = await db.collection(name).get();
  return snap.docs.map(map);
}

// ─────────────────────────────────────────────
// Request context
// ─────────────────────────────────────────────

interface LeagueContext {
  acceptedLeagueIds: ReadonlySet<string>;
  currentSeasonId: string | null;
  settingsName: string;
  points: { win: number; draw: number; loss: number };
  seasons: SeasonRecord[];
}

async function loadContext(db: Firestore, leagueId: string): Promise<LeagueContext> {
  const settingsSnap = await db.collection('settings').doc('league').get();
  const settings = settingsSnap.exists
    ? (settingsSnap.data() as Record<string, unknown>)
    : {};

  const currentSeasonId = nonEmptyString(settings.currentSeasonId);
  const acceptedLeagueIds = new Set<string>();
  acceptedLeagueIds.add(leagueId === 'league' ? 'league' : leagueId);

  const allSeasons = activeRecords(await readCollection(db, 'seasons', mapSeason));

  // Bridge the app's single-league `settings/league` alias to the concrete
  // leagueId stamped on documents. Only infer when exactly one id is present;
  // never accept multiple ids (that would widen scope across leagues).
  if (leagueId === 'league') {
    const explicit = nonEmptyString(settings.leagueId) ?? nonEmptyString(settings.id);
    if (explicit) {
      acceptedLeagueIds.add(explicit);
    } else {
      const fromSeasons = distinctLeagueIds(allSeasons);
      if (fromSeasons.size === 1) {
        acceptedLeagueIds.add([...fromSeasons][0]);
      } else if (fromSeasons.size === 0) {
        const teams = activeRecords(await readCollection(db, 'teams', mapTeam));
        const fromTeams = distinctLeagueIds(teams);
        if (fromTeams.size === 1) acceptedLeagueIds.add([...fromTeams][0]);
      }
    }
  }

  return {
    acceptedLeagueIds,
    currentSeasonId,
    settingsName: nonEmptyString(settings.seasonName) ?? 'Current Season',
    points: {
      win: asNumber(settings.pointsWin) ?? 3,
      draw: asNumber(settings.pointsDraw) ?? 1,
      loss: asNumber(settings.pointsLoss) ?? 0,
    },
    seasons: filterLeague(allSeasons, acceptedLeagueIds),
  };
}

function distinctLeagueIds(records: readonly { leagueId?: unknown }[]): Set<string> {
  const ids = new Set<string>();
  for (const record of records) {
    const raw = record.leagueId;
    if (typeof raw === 'string' && raw.trim() !== '') ids.add(raw.trim());
  }
  return ids;
}

// ─────────────────────────────────────────────
// Public async API (I/O → pure resolver)
// ─────────────────────────────────────────────

export async function getLeagueSummary(
  leagueId: string,
  requestedSeason?: string | null,
): Promise<LeagueSummary> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, players] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'players', mapPlayer),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildLeagueSummary({
      settingsName: context.settingsName,
      teams: filterLeague(teams, context.acceptedLeagueIds),
      players: filterLeague(players, context.acceptedLeagueIds),
      season,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getStandings(
  leagueId: string,
  requestedSeason?: string | null,
  venue: 'all' | 'home' | 'away' = 'all',
): Promise<StandingsResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildStandings({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      points: context.points,
      season,
      currentSeasonId: context.currentSeasonId,
      venue,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getRecentResults(
  leagueId: string,
  limit = 10,
  requestedSeason?: string | null,
): Promise<ResultsResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildRecentResults({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getUpcomingFixtures(
  leagueId: string,
  limit = 10,
  requestedSeason?: string | null,
): Promise<FixturesResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildUpcomingFixtures({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getTopScorers(
  leagueId: string,
  limit = 10,
  requestedSeason?: string | null,
): Promise<ScorersResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, goals] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'goals', mapEvent),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildTopScorers({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      goals: filterLeague(goals, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getTeamRoster(
  leagueId: string,
  teamId: string,
  requestedSeason?: string | null,
): Promise<RosterResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, players] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'players', mapPlayer),
  ]);

  const leagueTeams = activeRecords(
    filterLeague(teams, context.acceptedLeagueIds),
  );
  if (!leagueTeams.some((team) => team.id === teamId)) {
    throw new Error(`Team with id "${teamId}" not found.`);
  }

  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildTeamRoster({
      players: filterLeague(players, context.acceptedLeagueIds),
      teamId,
      season,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getLiveMatches(
  leagueId: string,
  limit = 20,
  requestedSeason?: string | null,
): Promise<LiveMatchesResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildLiveMatches({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getMatch(
  leagueId: string,
  matchId: string,
  requestedSeason?: string | null,
): Promise<MatchDetailResult> {
  if (!matchId || matchId.trim() === '') {
    throw new Error('matchId is required.');
  }
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);

  const snapshot = await db.collection('matches').doc(matchId).get();
  if (!snapshot.exists) {
    throw new Error(`Match with id "${matchId}" not found.`);
  }
  const match = mapMatch(snapshot as QueryDocumentSnapshot);
  if (match.deletedAt) {
    throw new Error(`Match with id "${matchId}" not found.`);
  }
  if (!belongsToLeague(match, context.acceptedLeagueIds)) {
    throw new Error(`Match with id "${matchId}" not found.`);
  }

  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  const matchSeasonId = asString(match.seasonId) ?? null;
  const matchesRequestedSeason =
    season.status === 'all' ||
    (season.id !== null &&
      (matchSeasonId === season.id ||
        (matchSeasonId === null && season.id === context.currentSeasonId)));
  if (!matchesRequestedSeason) {
    throw new Error(`Match with id "${matchId}" is not part of the requested season.`);
  }

  const [teams, players, goals, assists, yellowCards, redCards] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'goals', mapEvent),
    readCollection(db, 'assists', mapEvent),
    readCollection(db, 'yellow_cards', mapEvent),
    readCollection(db, 'red_cards', mapEvent),
  ]);

  return {
    ...buildMatchDetail({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      players: filterLeague(players, context.acceptedLeagueIds),
      match,
      goals: filterLeague(goals, context.acceptedLeagueIds),
      assists: filterLeague(assists, context.acceptedLeagueIds),
      yellowCards: filterLeague(yellowCards, context.acceptedLeagueIds),
      redCards: filterLeague(redCards, context.acceptedLeagueIds),
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getTopAssists(
  leagueId: string,
  limit = 10,
  requestedSeason?: string | null,
): Promise<ScorersResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, assists] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'assists', mapEvent),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildTopAssists({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      assists: filterLeague(assists, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getCardLeaders(
  leagueId: string,
  limit = 10,
  requestedSeason?: string | null,
): Promise<CardLeadersResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, yellowCards, redCards] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'yellow_cards', mapEvent),
    readCollection(db, 'red_cards', mapEvent),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildCardLeaders({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      yellowCards: filterLeague(yellowCards, context.acceptedLeagueIds),
      redCards: filterLeague(redCards, context.acceptedLeagueIds),
      limit,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getSuspensions(
  leagueId: string,
  requestedSeason?: string | null,
): Promise<SuspensionsResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, suspensions, matches] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'suspensions', mapSuspension),
    readCollection(db, 'matches', mapMatch),
  ]);

  const leagueMatches = activeRecords(
    filterLeague(matches, context.acceptedLeagueIds),
  );
  const leagueMatchIds = new Set(leagueMatches.map((match) => match.id));
  const scopedSuspensions = activeRecords(suspensions).filter((suspension) => {
    if (suspension.leagueId) return context.acceptedLeagueIds.has(suspension.leagueId);
    return !!suspension.triggerMatchId && leagueMatchIds.has(suspension.triggerMatchId);
  });

  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildSuspensions({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      suspensions: scopedSuspensions,
      season,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getTransfers(
  leagueId: string,
  limit = 20,
  requestedSeason?: string | null,
): Promise<TransfersResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, transfers] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'transfers', mapTransfer),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildTransfers({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      transfers: filterLeague(transfers, context.acceptedLeagueIds),
      limit,
      season,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getSeasons(leagueId: string): Promise<SeasonsResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  return {
    ...buildSeasons({
      seasons: context.seasons,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getPlayer(
  leagueId: string,
  playerId: string,
  requestedSeason?: string | null,
): Promise<PlayerResult> {
  if (!playerId || playerId.trim() === '') {
    throw new Error('playerId is required.');
  }
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [players, teams, goals, assists, yellowCards, redCards] = await Promise.all([
    readCollection(db, 'players', mapPlayer),
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'goals', mapEvent),
    readCollection(db, 'assists', mapEvent),
    readCollection(db, 'yellow_cards', mapEvent),
    readCollection(db, 'red_cards', mapEvent),
  ]);
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildPlayerStats({
      players: filterLeague(players, context.acceptedLeagueIds),
      teams: filterLeague(teams, context.acceptedLeagueIds),
      playerId,
      goals: filterLeague(goals, context.acceptedLeagueIds),
      assists: filterLeague(assists, context.acceptedLeagueIds),
      yellowCards: filterLeague(yellowCards, context.acceptedLeagueIds),
      redCards: filterLeague(redCards, context.acceptedLeagueIds),
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getTeamForm(
  leagueId: string,
  teamId: string,
  limit = 5,
  requestedSeason?: string | null,
  venue: 'all' | 'home' | 'away' = 'all',
): Promise<TeamFormResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const leagueTeams = activeRecords(
    filterLeague(teams, context.acceptedLeagueIds),
  );
  if (!leagueTeams.some((team) => team.id === teamId)) {
    throw new Error(`Team with id "${teamId}" not found.`);
  }
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildTeamForm({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      teamId,
      limit,
      venue,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function getHeadToHead(
  leagueId: string,
  teamAId: string,
  teamBId: string,
  requestedSeason?: string | null,
): Promise<HeadToHeadResult> {
  const db = await getAdminDb();
  await validateLeague(db, leagueId);
  const context = await loadContext(db, leagueId);
  const [teams, matches] = await Promise.all([
    readCollection(db, 'teams', mapTeam),
    readCollection(db, 'matches', mapMatch),
  ]);
  const leagueTeams = activeRecords(
    filterLeague(teams, context.acceptedLeagueIds),
  );
  if (!leagueTeams.some((team) => team.id === teamAId)) {
    throw new Error(`Team with id "${teamAId}" not found.`);
  }
  if (!leagueTeams.some((team) => team.id === teamBId)) {
    throw new Error(`Team with id "${teamBId}" not found.`);
  }
  const season = resolveSeason({
    requestedSeason,
    currentSeasonId: context.currentSeasonId,
    seasons: context.seasons,
  });
  return {
    ...buildHeadToHead({
      teams: filterLeague(teams, context.acceptedLeagueIds),
      matches: filterLeague(matches, context.acceptedLeagueIds),
      teamAId,
      teamBId,
      season,
      currentSeasonId: context.currentSeasonId,
    }),
    generatedAt: new Date().toISOString(),
  };
}
