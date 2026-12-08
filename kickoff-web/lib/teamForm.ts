import { resolveKickoffAt } from "./kickoff.ts";

export type FormResult = "W" | "D" | "L";

export interface MatchLite {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  matchDay?: number | null;
  order?: number | null;
  kickoffMs?: number | null;
  deleted?: boolean;
}

export interface FormEntry {
  matchId: string;
  result: FormResult;
  goalsFor: number;
  goalsAgainst: number;
  opponentId: string;
  wasHome: boolean;
}

export interface HeadToHead {
  played: number;
  teamAWins: number;
  draws: number;
  teamBWins: number;
  teamAGoals: number;
  teamBGoals: number;
  meetings: {
    matchId: string;
    teamAGoals: number;
    teamBGoals: number;
    teamAWasHome: boolean;
    kickoffMs: number | null;
  }[];
}

export interface RawMatchLike {
  id: string;
  homeTeamId?: string | null;
  awayTeamId?: string | null;
  homeScore?: unknown;
  awayScore?: unknown;
  status?: string | null;
  matchDay?: number | null;
  order?: number | null;
  kickoffAt?: Date | { toDate(): Date } | string | null;
  scheduledDate?: string | null;
  time?: string | null;
  deletedAt?: unknown;
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function toMatchLite(raw: RawMatchLike): MatchLite {
  const kickoff = resolveKickoffAt({
    kickoffAt: raw.kickoffAt ?? null,
    scheduledDate: raw.scheduledDate ?? null,
    time: raw.time ?? null,
  });

  return {
    id: raw.id,
    homeTeamId: typeof raw.homeTeamId === "string" ? raw.homeTeamId : "",
    awayTeamId: typeof raw.awayTeamId === "string" ? raw.awayTeamId : "",
    homeScore: finiteNumberOrNull(raw.homeScore),
    awayScore: finiteNumberOrNull(raw.awayScore),
    status: typeof raw.status === "string" ? raw.status : "",
    matchDay: finiteNumberOrNull(raw.matchDay),
    order: finiteNumberOrNull(raw.order),
    kickoffMs: kickoff ? kickoff.getTime() : null,
    deleted: raw.deletedAt != null,
  };
}

export function compareChronological(a: MatchLite, b: MatchLite): number {
  if (
    a.kickoffMs != null &&
    b.kickoffMs != null &&
    a.kickoffMs !== b.kickoffMs
  ) {
    return a.kickoffMs - b.kickoffMs;
  }

  const matchDayDiff = (a.matchDay ?? 0) - (b.matchDay ?? 0);
  if (matchDayDiff !== 0) return matchDayDiff;

  const orderDiff = (a.order ?? 0) - (b.order ?? 0);
  if (orderDiff !== 0) return orderDiff;

  return a.id.localeCompare(b.id);
}

export function isBefore(candidate: MatchLite, current: MatchLite): boolean {
  if (candidate.kickoffMs != null && current.kickoffMs != null) {
    return candidate.kickoffMs < current.kickoffMs;
  }

  if (candidate.matchDay != null && current.matchDay != null) {
    return candidate.matchDay < current.matchDay;
  }

  return false;
}

function hasBothScores(
  match: MatchLite,
): match is MatchLite & { homeScore: number; awayScore: number } {
  return match.homeScore !== null && match.awayScore !== null;
}

export function isCountablePlayed(match: MatchLite): boolean {
  return (
    match.status === "played" &&
    !match.deleted &&
    hasBothScores(match)
  );
}

function eligibleMatches(
  currentMatch: MatchLite,
  allMatches: readonly MatchLite[],
): MatchLite[] {
  return allMatches.filter(
    (match) =>
      isCountablePlayed(match) &&
      match.id !== currentMatch.id &&
      isBefore(match, currentMatch),
  );
}

function toFormEntry(teamId: string, match: MatchLite): FormEntry | null {
  const wasHome = match.homeTeamId === teamId;
  const goalsFor = wasHome ? match.homeScore : match.awayScore;
  const goalsAgainst = wasHome ? match.awayScore : match.homeScore;

  if (goalsFor === null || goalsAgainst === null) return null;

  const result: FormResult =
    goalsFor > goalsAgainst ? "W" : goalsFor < goalsAgainst ? "L" : "D";

  return {
    matchId: match.id,
    result,
    goalsFor,
    goalsAgainst,
    opponentId: wasHome ? match.awayTeamId : match.homeTeamId,
    wasHome,
  };
}

export interface TeamFormInput {
  teamId: string;
  currentMatch: MatchLite;
  allMatches: readonly MatchLite[];
  limit?: number;
}

export function getTeamForm({
  teamId,
  currentMatch,
  allMatches,
  limit = 5,
}: TeamFormInput): FormEntry[] {
  if (!Number.isFinite(limit) || limit <= 0) return [];

  const entries = eligibleMatches(currentMatch, allMatches)
    .filter(
      (match) => match.homeTeamId === teamId || match.awayTeamId === teamId,
    )
    .sort(compareChronological)
    .map((match) => toFormEntry(teamId, match))
    .filter((entry): entry is FormEntry => entry !== null);

  return entries.slice(-Math.floor(limit));
}

export interface LatestFormInput {
  teamId: string;
  allMatches: readonly MatchLite[];
  limit?: number;
  venue?: "all" | "home" | "away";
}

export function getLatestForm({
  teamId,
  allMatches,
  limit = 5,
  venue = "all",
}: LatestFormInput): FormEntry[] {
  if (!Number.isFinite(limit) || limit <= 0) return [];

  const entries = allMatches
    .filter(
      (match) =>
        isCountablePlayed(match) &&
          (match.homeTeamId === teamId || match.awayTeamId === teamId) &&
          (venue === "all" ||
            (venue === "home" && match.homeTeamId === teamId) ||
            (venue === "away" && match.awayTeamId === teamId)),
    )
    .sort(compareChronological)
    .map((match) => toFormEntry(teamId, match))
    .filter((entry): entry is FormEntry => entry !== null);

  return entries.slice(-Math.floor(limit));
}

export interface HeadToHeadInput {
  teamAId: string;
  teamBId: string;
  currentMatch: MatchLite;
  allMatches: readonly MatchLite[];
  lastMeetings?: number;
}

export function getHeadToHead({
  teamAId,
  teamBId,
  currentMatch,
  allMatches,
  lastMeetings = 5,
}: HeadToHeadInput): HeadToHead {
  const meetings = eligibleMatches(currentMatch, allMatches)
    .filter(
      (match) =>
        (match.homeTeamId === teamAId && match.awayTeamId === teamBId) ||
        (match.homeTeamId === teamBId && match.awayTeamId === teamAId),
    )
    .sort(compareChronological);

  const result: HeadToHead = {
    played: 0,
    teamAWins: 0,
    draws: 0,
    teamBWins: 0,
    teamAGoals: 0,
    teamBGoals: 0,
    meetings: [],
  };

  for (const match of meetings) {
    const teamAWasHome = match.homeTeamId === teamAId;
    const teamAGoals = teamAWasHome ? match.homeScore : match.awayScore;
    const teamBGoals = teamAWasHome ? match.awayScore : match.homeScore;

    if (teamAGoals === null || teamBGoals === null) continue;

    result.played += 1;
    result.teamAGoals += teamAGoals;
    result.teamBGoals += teamBGoals;

    if (teamAGoals > teamBGoals) result.teamAWins += 1;
    else if (teamAGoals < teamBGoals) result.teamBWins += 1;
    else result.draws += 1;
  }

  const meetingLimit =
    Number.isFinite(lastMeetings) && lastMeetings > 0
      ? Math.floor(lastMeetings)
      : 0;

  result.meetings =
    meetingLimit === 0
      ? []
      : meetings
          .slice(-meetingLimit)
          .reverse()
          .map((match) => {
            const teamAWasHome = match.homeTeamId === teamAId;
            return {
              matchId: match.id,
              teamAGoals: teamAWasHome
                ? (match.homeScore as number)
                : (match.awayScore as number),
              teamBGoals: teamAWasHome
                ? (match.awayScore as number)
                : (match.homeScore as number),
              teamAWasHome,
              kickoffMs: match.kickoffMs ?? null,
            };
          });

  return result;
}

export interface AllHeadToHeadInput {
  teamAId: string;
  teamBId: string;
  allMatches: readonly MatchLite[];
}

export interface OpponentRecord {
  opponentId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  lastResult: FormResult | null;
  lastMeetingMs: number | null;
}

function emptyHeadToHead(): HeadToHead {
  return {
    played: 0,
    teamAWins: 0,
    draws: 0,
    teamBWins: 0,
    teamAGoals: 0,
    teamBGoals: 0,
    meetings: [],
  };
}

export function getAllHeadToHead({
  teamAId,
  teamBId,
  allMatches,
}: AllHeadToHeadInput): HeadToHead {
  if (teamAId === teamBId) return emptyHeadToHead();

  const eligible = allMatches
    .filter(
      (match) =>
        isCountablePlayed(match) &&
        ((match.homeTeamId === teamAId && match.awayTeamId === teamBId) ||
          (match.homeTeamId === teamBId && match.awayTeamId === teamAId)),
    )
    .filter(hasBothScores);
  const chronological = [...eligible].sort(compareChronological);
  const result = emptyHeadToHead();

  for (const match of chronological) {
    const teamAWasHome = match.homeTeamId === teamAId;
    const teamAGoals = teamAWasHome ? match.homeScore : match.awayScore;
    const teamBGoals = teamAWasHome ? match.awayScore : match.homeScore;
    result.played += 1;
    result.teamAGoals += teamAGoals;
    result.teamBGoals += teamBGoals;
    if (teamAGoals > teamBGoals) result.teamAWins += 1;
    else if (teamAGoals < teamBGoals) result.teamBWins += 1;
    else result.draws += 1;
  }

  result.meetings = chronological.reverse().map((match) => {
    const teamAWasHome = match.homeTeamId === teamAId;
    return {
      matchId: match.id,
      teamAGoals: teamAWasHome ? match.homeScore : match.awayScore,
      teamBGoals: teamAWasHome ? match.awayScore : match.homeScore,
      teamAWasHome,
      kickoffMs: match.kickoffMs ?? null,
    };
  });
  return result;
}

export function getOpponentRecords({
  teamId,
  allMatches,
}: {
  teamId: string;
  allMatches: readonly MatchLite[];
}): OpponentRecord[] {
  const records = new Map<string, OpponentRecord>();
  const matches = allMatches
    .filter(
      (match) =>
        isCountablePlayed(match) &&
        (match.homeTeamId === teamId || match.awayTeamId === teamId),
    )
    .sort(compareChronological);

  for (const match of matches) {
    const entry = toFormEntry(teamId, match);
    if (!entry) continue;

    const record = records.get(entry.opponentId) ?? {
      opponentId: entry.opponentId,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      lastResult: null,
      lastMeetingMs: null,
    };
    record.played += 1;
    record.goalsFor += entry.goalsFor;
    record.goalsAgainst += entry.goalsAgainst;
    if (entry.result === "W") record.wins += 1;
    else if (entry.result === "D") record.draws += 1;
    else record.losses += 1;
    record.lastResult = entry.result;
    record.lastMeetingMs = match.kickoffMs ?? null;
    records.set(entry.opponentId, record);
  }

  return [...records.values()].sort(
    (a, b) => b.played - a.played || a.opponentId.localeCompare(b.opponentId),
  );
}

export function formSummary(entries: readonly FormEntry[]): {
  w: number;
  d: number;
  l: number;
} {
  return entries.reduce(
    (summary, entry) => {
      if (entry.result === "W") summary.w += 1;
      else if (entry.result === "D") summary.d += 1;
      else summary.l += 1;
      return summary;
    },
    { w: 0, d: 0, l: 0 },
  );
}
