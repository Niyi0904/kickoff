import {
  isCountablePlayed,
  type MatchLite,
} from "./teamForm.ts";

export type StandingsVenue = "all" | "home" | "away";

export interface StandingsCalcRow {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

export interface PositionMovement {
  movement: number;
  previousPosition: number | null;
  weekLabel: number;
}

export interface NextFixture {
  matchId: string;
  opponentId: string;
  wasHome: boolean;
  kickoffMs: number | null;
  matchDay: number | null;
}

export function computeStandingsTable({
  teamIds,
  matches,
  points,
  venue,
}: {
  teamIds: readonly string[];
  matches: readonly MatchLite[];
  points: { win: number; draw: number; loss: number };
  venue: StandingsVenue;
}): StandingsCalcRow[] {
  const rows = new Map<string, StandingsCalcRow>();
  for (const teamId of teamIds) {
    rows.set(teamId, {
      teamId,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
    });
  }

  for (const match of matches) {
    if (!isCountablePlayed(match)) continue;

    const home = rows.get(match.homeTeamId);
    const away = rows.get(match.awayTeamId);
    if (!home || !away) continue;

    const processTeam = (
      team: StandingsCalcRow,
      goalsFor: number,
      goalsAgainst: number,
    ) => {
      team.played++;
      team.goalsFor += goalsFor;
      team.goalsAgainst += goalsAgainst;
      if (goalsFor > goalsAgainst) {
        team.wins++;
        team.points += points.win;
      } else if (goalsFor < goalsAgainst) {
        team.losses++;
        team.points += points.loss;
      } else {
        team.draws++;
        team.points += points.draw;
      }
    };

    if (venue === "all" || venue === "home") {
      processTeam(home, match.homeScore as number, match.awayScore as number);
    }
    if (venue === "all" || venue === "away") {
      processTeam(away, match.awayScore as number, match.homeScore as number);
    }
  }

  const teamIndex = new Map(teamIds.map((teamId, index) => [teamId, index]));
  // Replicates the existing live All standings tiebreak:
  // points, goal difference, goals scored, then stable team input order.
  return Array.from(rows.values()).map((row) => ({
    ...row,
    goalDifference: row.goalsFor - row.goalsAgainst,
  })).sort((a, b) =>
    b.points - a.points ||
    b.goalDifference - a.goalDifference ||
    b.goalsFor - a.goalsFor ||
    (teamIndex.get(a.teamId) ?? 0) - (teamIndex.get(b.teamId) ?? 0),
  );
}

export function latestPlayedMatchDay(matches: readonly MatchLite[]): number | null {
  let latest: number | null = null;
  for (const match of matches) {
    if (!isCountablePlayed(match)) continue;
    if (
      typeof match.matchDay === "number" &&
      Number.isFinite(match.matchDay) &&
      (latest === null || match.matchDay > latest)
    ) {
      latest = match.matchDay;
    }
  }
  return latest;
}

export function computePositionMovement({
  teamIds,
  matches,
  points,
}: {
  teamIds: readonly string[];
  matches: readonly MatchLite[];
  points: { win: number; draw: number; loss: number };
}): Record<string, PositionMovement | null> {
  const latest = latestPlayedMatchDay(matches);
  const result: Record<string, PositionMovement | null> = {};
  for (const teamId of teamIds) result[teamId] = null;
  if (latest === null) return result;

  const previousMatches = matches.filter(
    (match) =>
      isCountablePlayed(match) &&
      typeof match.matchDay === "number" &&
      Number.isFinite(match.matchDay) &&
      match.matchDay < latest,
  );
  if (previousMatches.length === 0) return result;

  const current = computeStandingsTable({
    teamIds,
    matches,
    points,
    venue: "all",
  });
  const previous = computeStandingsTable({
    teamIds,
    matches: previousMatches,
    points,
    venue: "all",
  });
  const currentPositions = new Map(
    current.map((row, index) => [row.teamId, index + 1]),
  );
  const previousPositions = new Map(
    previous.map((row, index) => [row.teamId, index + 1]),
  );
  const teamsWithPreviousMatches = new Set<string>();
  for (const match of previousMatches) {
    teamsWithPreviousMatches.add(match.homeTeamId);
    teamsWithPreviousMatches.add(match.awayTeamId);
  }
  for (const teamId of teamIds) {
    const previousPosition = teamsWithPreviousMatches.has(teamId)
      ? previousPositions.get(teamId) ?? null
      : null;
    const currentPosition = currentPositions.get(teamId);
    if (previousPosition === null || currentPosition == null) continue;
    result[teamId] = {
      movement: previousPosition - currentPosition,
      previousPosition,
      weekLabel: latest,
    };
  }
  return result;
}

export function getNextFixture({
  teamId,
  matches,
}: {
  teamId: string;
  matches: readonly MatchLite[];
}): NextFixture | null {
  const candidates = matches.filter(
    (match) =>
      !match.deleted &&
      match.status === "upcoming" &&
      (match.homeTeamId === teamId || match.awayTeamId === teamId) &&
      Boolean(match.homeTeamId) &&
      Boolean(match.awayTeamId),
  );

  candidates.sort((a, b) => {
    if (a.kickoffMs != null && b.kickoffMs != null) {
      if (a.kickoffMs !== b.kickoffMs) return a.kickoffMs - b.kickoffMs;
    } else if (a.kickoffMs != null) {
      return -1;
    } else if (b.kickoffMs != null) {
      return 1;
    } else {
      const aDay = a.matchDay ?? Number.MAX_SAFE_INTEGER;
      const bDay = b.matchDay ?? Number.MAX_SAFE_INTEGER;
      if (aDay !== bDay) return aDay - bDay;
      const aOrder = a.order ?? Number.MAX_SAFE_INTEGER;
      const bOrder = b.order ?? Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) return aOrder - bOrder;
    }
    return a.id.localeCompare(b.id);
  });

  const match = candidates[0];
  if (!match) return null;
  const wasHome = match.homeTeamId === teamId;
  return {
    matchId: match.id,
    opponentId: wasHome ? match.awayTeamId : match.homeTeamId,
    wasHome,
    kickoffMs: match.kickoffMs ?? null,
    matchDay: match.matchDay ?? null,
  };
}
