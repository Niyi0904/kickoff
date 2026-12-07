"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import type { Match, Team } from "@/app/hooks/useAppData";
import {
  getHeadToHead,
  getTeamForm,
  toMatchLite,
  type FormEntry,
  type FormResult,
  type HeadToHead,
} from "@/lib/teamForm";

const UNKNOWN_TEAM_COLOR = "#52525b";
const EMPTY_HEAD_TO_HEAD: HeadToHead = {
  played: 0,
  teamAWins: 0,
  draws: 0,
  teamBWins: 0,
  teamAGoals: 0,
  teamBGoals: 0,
  meetings: [],
};

function teamName(team?: Team | null): string {
  return team?.name?.trim() || "Unknown team";
}

function teamInitials(team?: Team | null): string {
  return team?.name?.trim()
    ? team.name.trim().substring(0, 2).toUpperCase()
    : "??";
}

function resultColor(result: FormResult): string {
  if (result === "W") return "bg-green-500";
  if (result === "L") return "bg-destructive";
  return "bg-yellow-500";
}

function opponentName(
  opponentId: string,
  names: ReadonlyMap<string, string>,
): string {
  return names.get(opponentId) || "Unknown team";
}

function formEntryLabel(
  entry: FormEntry,
  names: ReadonlyMap<string, string>,
): string {
  const opponent = opponentName(entry.opponentId, names);
  const venue = entry.wasHome ? "home" : "away";
  return `${entry.result} ${entry.goalsFor}-${entry.goalsAgainst} vs ${opponent} (${venue})`;
}

function FormRow({
  team,
  entries,
  names,
}: {
  team?: Team | null;
  entries: FormEntry[];
  names: ReadonlyMap<string, string>;
}) {
  const name = teamName(team);
  const color = team?.primaryColor || UNKNOWN_TEAM_COLOR;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Avatar className="h-9 w-9 rounded-lg border border-background/60">
          <AvatarImage src={team?.logo || undefined} />
          <AvatarFallback
            style={{ backgroundColor: color }}
            className="text-[10px] font-black text-white"
          >
            {teamInitials(team)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 truncate text-sm font-bold">{name}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {entries.length === 0 ? (
          <span
            className="px-1 text-xs text-muted-foreground"
            aria-label={`No previous matches for ${name}`}
          >
            -
          </span>
        ) : (
          entries.map((entry, index) => {
            const newest = index === entries.length - 1;
            const label = formEntryLabel(entry, names);
            return (
              <span
                key={entry.matchId}
                role="img"
                tabIndex={0}
                aria-label={label}
                title={label}
                className={cn(
                  "inline-flex shrink-0 items-center justify-center rounded-md font-black text-white shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  resultColor(entry.result),
                  newest ? "h-8 w-8 text-[11px]" : "h-7 w-7 text-[10px]",
                )}
              >
                {entry.result}
              </span>
            );
          })
        )}
      </div>
    </div>
  );
}

function percentage(value: number, total: number): string {
  if (total <= 0) return "0%";
  return `${(value / total) * 100}%`;
}

function formatMeetingDate(kickoffMs: number | null): string {
  if (kickoffMs === null) return "Date TBD";
  return new Date(kickoffMs).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function HeadToHeadBlock({
  headToHead,
  homeName,
  awayName,
}: {
  headToHead: HeadToHead;
  homeName: string;
  awayName: string;
}) {
  if (headToHead.played === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No previous meetings this season.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex h-2 overflow-hidden rounded-full bg-secondary">
        <div
          className="bg-green-500"
          style={{ width: percentage(headToHead.teamAWins, headToHead.played) }}
        />
        <div
          className="bg-yellow-500"
          style={{ width: percentage(headToHead.draws, headToHead.played) }}
        />
        <div
          className="bg-destructive"
          style={{ width: percentage(headToHead.teamBWins, headToHead.played) }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-bold">
        <span className="min-w-0 truncate text-green-500">
          {homeName} {headToHead.teamAWins}
        </span>
        <span className="shrink-0 text-yellow-500">
          Draws {headToHead.draws}
        </span>
        <span className="min-w-0 truncate text-right text-destructive">
          {headToHead.teamBWins} {awayName}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="min-w-0 truncate">
          {homeName} goals: {headToHead.teamAGoals}
        </span>
        <span className="min-w-0 truncate text-right">
          {awayName} goals: {headToHead.teamBGoals}
        </span>
      </div>

      <div className="space-y-1.5">
        {headToHead.meetings.slice(0, 3).map((meeting) => {
          const hostName = meeting.teamAWasHome ? homeName : awayName;
          const visitorName = meeting.teamAWasHome ? awayName : homeName;
          const hostGoals = meeting.teamAWasHome
            ? meeting.teamAGoals
            : meeting.teamBGoals;
          const visitorGoals = meeting.teamAWasHome
            ? meeting.teamBGoals
            : meeting.teamAGoals;

          return (
            <div
              key={meeting.matchId}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/50 bg-secondary/20 px-2.5 py-2 text-xs"
            >
              <span className="min-w-0 flex-1 truncate font-semibold">
                {hostName}
              </span>
              <span className="shrink-0 font-black tabular-nums">
                {hostGoals} - {visitorGoals}
              </span>
              <span className="min-w-0 flex-1 truncate text-right font-semibold">
                {visitorName}
              </span>
              <span className="w-full text-[10px] font-semibold text-muted-foreground sm:w-auto sm:text-right">
                {formatMeetingDate(meeting.kickoffMs)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface MatchFormSectionProps {
  match: Match;
  homeTeam?: Team | null;
  awayTeam?: Team | null;
  allMatches: Match[];
  teamNameById?: ReadonlyMap<string, string>;
}

export function MatchFormSection({
  match,
  homeTeam,
  awayTeam,
  allMatches,
  teamNameById,
}: MatchFormSectionProps) {
  const current = useMemo(() => toMatchLite(match), [match]);
  const matches = useMemo(() => allMatches.map(toMatchLite), [allMatches]);

  const homeEntries = useMemo(
    () =>
      getTeamForm({
        teamId: match.homeTeamId,
        currentMatch: current,
        allMatches: matches,
      }),
    [match.homeTeamId, current, matches],
  );
  const awayEntries = useMemo(
    () =>
      getTeamForm({
        teamId: match.awayTeamId,
        currentMatch: current,
        allMatches: matches,
      }),
    [match.awayTeamId, current, matches],
  );
  const headToHead = useMemo(
    () =>
      match.homeTeamId && match.awayTeamId
        ? getHeadToHead({
            teamAId: match.homeTeamId,
            teamBId: match.awayTeamId,
            currentMatch: current,
            allMatches: matches,
          })
        : EMPTY_HEAD_TO_HEAD,
    [match.homeTeamId, match.awayTeamId, current, matches],
  );

  const names = useMemo(() => {
    const lookup = new Map<string, string>(teamNameById);
    if (homeTeam?.name) lookup.set(homeTeam.id, homeTeam.name);
    if (awayTeam?.name) lookup.set(awayTeam.id, awayTeam.name);
    return lookup;
  }, [teamNameById, homeTeam, awayTeam]);

  const hasForm = homeEntries.length > 0 || awayEntries.length > 0;
  const hasTeams = Boolean(homeTeam || awayTeam);

  if (!hasForm && headToHead.played === 0 && match.status === "upcoming" && !hasTeams) {
    return null;
  }

  const homeName = teamName(homeTeam);
  const awayName = teamName(awayTeam);

  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card min-w-0 space-y-5 rounded-xl border border-border p-4 sm:p-6"
    >
      <div className="space-y-3">
        <h2 className="text-sm font-black uppercase tracking-widest text-muted-foreground">
          Form
        </h2>
        <FormRow team={homeTeam} entries={homeEntries} names={names} />
        <FormRow team={awayTeam} entries={awayEntries} names={names} />
      </div>

      <div className="space-y-3 border-t border-border/50 pt-4">
        <h2 className="text-sm font-black uppercase tracking-widest text-muted-foreground">
          Head-to-head
        </h2>
        <HeadToHeadBlock
          headToHead={headToHead}
          homeName={homeName}
          awayName={awayName}
        />
      </div>
    </motion.section>
  );
}
