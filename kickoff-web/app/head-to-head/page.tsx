"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import {
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import { motion } from "framer-motion";
import {
  ArrowDownUp,
  CalendarDays,
  RefreshCw,
  Swords,
} from "lucide-react";
import { useAppContext } from "@/app/context/AppDataContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Match, Team } from "@/app/hooks/useAppData";
import {
  getAllHeadToHead,
  toMatchLite,
  type HeadToHead,
} from "@/lib/teamForm";

const EMPTY_VALUE = "__none__";
const UNKNOWN_TEAM_NAME = "Unknown team";
const UNKNOWN_TEAM_COLOR = "#52525b";

function teamName(team: Team | undefined): string {
  return team?.name?.trim() || UNKNOWN_TEAM_NAME;
}

function teamInitials(team: Team | undefined): string {
  return team?.name?.trim()
    ? team.name.trim().substring(0, 2).toUpperCase()
    : "??";
}

function teamColor(team: Team | undefined): string {
  return team?.primaryColor || UNKNOWN_TEAM_COLOR;
}

function TeamAvatar({ team }: { team: Team | undefined }) {
  return (
    <Avatar className="h-8 w-8 shrink-0 rounded-lg border border-border">
      <AvatarImage src={team?.logo || undefined} alt="" />
      <AvatarFallback
        style={{ backgroundColor: teamColor(team) }}
        className="text-[10px] font-bold text-white"
      >
        {teamInitials(team)}
      </AvatarFallback>
    </Avatar>
  );
}

function TeamSelector({
  label,
  value,
  teams,
  excludeId,
  onChange,
}: {
  label: string;
  value: string;
  teams: Team[];
  excludeId: string | null;
  onChange: (value: string | null) => void;
}) {
  const selectedTeam = teams.find((team) => team.id === value);
  const options = teams.filter((team) => team.id !== excludeId);

  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <label className="text-xs font-semibold text-muted-foreground">{label}</label>
      <Select
        value={selectedTeam?.id ?? EMPTY_VALUE}
        onValueChange={(next) => onChange(next === EMPTY_VALUE ? null : next)}
      >
        <SelectTrigger className="h-12 w-full min-w-0 border-border bg-background/60">
          <SelectValue placeholder={`Choose ${label}`} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={EMPTY_VALUE}>
            <span className="text-muted-foreground">Choose {label}</span>
          </SelectItem>
          {options.map((team) => (
            <SelectItem key={team.id} value={team.id}>
              <span className="flex min-w-0 items-center gap-2">
                <TeamAvatar team={team} />
                <span className="truncate">{teamName(team)}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <RefreshCw className="h-7 w-7 animate-spin text-primary" />
    </div>
  );
}

function matchDate(kickoffMs: number | null): string {
  const date = kickoffMs === null ? null : new Date(kickoffMs);
  if (!date || Number.isNaN(date.getTime())) return "Date TBD";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function resultText(
  headToHead: HeadToHead,
  teamA: Team | undefined,
  teamB: Team | undefined,
): string {
  const last = headToHead.meetings[0];
  if (!last) return "No previous meetings";

  const winner =
    last.teamAGoals > last.teamBGoals
      ? teamName(teamA)
      : last.teamAGoals < last.teamBGoals
        ? teamName(teamB)
        : "Draw";
  const date = matchDate(last.kickoffMs);
  return `Last meeting: ${teamName(teamA)} ${last.teamAGoals}–${last.teamBGoals} ${teamName(teamB)} · ${winner} · ${date}`;
}

function SummaryCard({
  headToHead,
  teamA,
  teamB,
}: {
  headToHead: HeadToHead;
  teamA: Team | undefined;
  teamB: Team | undefined;
}) {
  return (
    <section className="glass-card min-w-0 space-y-5 rounded-xl border border-border p-4 sm:p-6">
      <div className="grid min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <TeamAvatar team={teamA} />
          <span className="truncate text-sm font-bold sm:text-base">
            {teamName(teamA)}
          </span>
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: teamColor(teamA) }}
          />
        </div>
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {headToHead.played} played
        </span>
        <div className="flex min-w-0 items-center justify-end gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: teamColor(teamB) }}
          />
          <span className="truncate text-right text-sm font-bold sm:text-base">
            {teamName(teamB)}
          </span>
          <TeamAvatar team={teamB} />
        </div>
      </div>

      {headToHead.played === 0 ? (
        <p className="text-center text-sm text-muted-foreground">
          These teams haven&apos;t played each other yet.
        </p>
      ) : (
        <>
          <div className="space-y-2">
            <div
              aria-label={`${teamName(teamA)} wins ${headToHead.teamAWins}, draws ${headToHead.draws}, ${teamName(teamB)} wins ${headToHead.teamBWins}`}
              className="flex h-3 overflow-hidden rounded-full bg-secondary"
            >
              <div
                className="bg-green-500"
                style={{
                  width: `${(headToHead.teamAWins / headToHead.played) * 100}%`,
                }}
              />
              <div
                className="bg-yellow-500"
                style={{ width: `${(headToHead.draws / headToHead.played) * 100}%` }}
              />
              <div
                className="bg-destructive"
                style={{
                  width: `${(headToHead.teamBWins / headToHead.played) * 100}%`,
                }}
              />
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs font-semibold">
              <span className="text-green-500">
                {teamName(teamA)} wins: {headToHead.teamAWins}
              </span>
              <span className="text-yellow-500">Draws: {headToHead.draws}</span>
              <span className="text-destructive">
                {teamName(teamB)} wins: {headToHead.teamBWins}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{teamName(teamA)} goals: {headToHead.teamAGoals}</span>
            <span>{teamName(teamB)} goals: {headToHead.teamBGoals}</span>
          </div>
          <p className="break-words text-xs text-muted-foreground">
            {resultText(headToHead, teamA, teamB)}
          </p>
        </>
      )}
    </section>
  );
}

function MeetingRow({
  match,
  homeTeam,
  awayTeam,
  homeScore,
  awayScore,
  date,
}: {
  match: Match;
  homeTeam: Team | undefined;
  awayTeam: Team | undefined;
  homeScore: number;
  awayScore: number;
  date: string;
}) {
  return (
    <Link
      href={`/matches/${match.id}`}
      className="glass-card flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border p-3 transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
      aria-label={`Open ${teamName(homeTeam)} ${homeScore} to ${awayScore} ${teamName(awayTeam)}, match day ${match.matchDay}`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <TeamAvatar team={homeTeam} />
        <span className="truncate text-sm font-semibold">{teamName(homeTeam)}</span>
      </span>
      <span className="shrink-0 rounded-lg bg-secondary/60 px-3 py-1.5 font-mono text-lg font-black tabular-nums">
        {homeScore} <span className="text-muted-foreground">–</span> {awayScore}
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-2">
        <span className="truncate text-right text-sm font-semibold">
          {teamName(awayTeam)}
        </span>
        <TeamAvatar team={awayTeam} />
      </span>
      <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground sm:w-auto sm:shrink-0">
        <CalendarDays className="h-3.5 w-3.5" />
        {date}
        <span className="ml-auto sm:ml-0">· Match Day {match.matchDay}</span>
      </span>
    </Link>
  );
}

function HeadToHeadContent() {
  const { teams, matches, loading } = useAppContext();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const requestedA = searchParams.get("a");
  const requestedB = searchParams.get("b");
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const teamAId =
    requestedA && teamById.has(requestedA) ? requestedA : null;
  const candidateB =
    requestedB && teamById.has(requestedB) ? requestedB : null;
  const teamBId = candidateB !== teamAId ? candidateB : null;
  const teamA = teamAId ? teamById.get(teamAId) : undefined;
  const teamB = teamBId ? teamById.get(teamBId) : undefined;

  const allMatches = matches.map(toMatchLite);
  const headToHead =
    teamAId && teamBId
      ? getAllHeadToHead({ teamAId, teamBId, allMatches })
      : null;
  const matchesById = new Map(matches.map((match) => [match.id, match]));
  const [expanded, setExpanded] = useState(false);

  const writeSelection = (a: string | null, b: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (a) params.set("a", a);
    else params.delete("a");
    if (b) params.set("b", b);
    else params.delete("b");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    setExpanded(false);
  };

  if (loading) return <LoadingState />;

  const meetings = headToHead?.meetings ?? [];
  const visibleMeetings = expanded ? meetings : meetings.slice(0, 10);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      <motion.header
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <h1 className="text-3xl font-bold text-foreground lg:text-4xl">
          Head-to-Head
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Compare how two teams have fared against each other
        </p>
      </motion.header>

      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card flex min-w-0 flex-col items-stretch gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-end sm:gap-4"
      >
        <TeamSelector
          label="Team A"
          value={teamAId ?? ""}
          teams={teams}
          excludeId={teamBId}
          onChange={(value) => writeSelection(value, teamBId)}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Swap teams"
          title="Swap teams"
          className="shrink-0 self-center sm:mb-0.5"
          onClick={() => writeSelection(teamBId, teamAId)}
        >
          <ArrowDownUp className="h-4 w-4" />
        </Button>
        <TeamSelector
          label="Team B"
          value={teamBId ?? ""}
          teams={teams}
          excludeId={teamAId}
          onChange={(value) => writeSelection(teamAId, value)}
        />
      </motion.section>

      {!teamAId || !teamBId ? (
        <div className="rounded-xl border-2 border-dashed border-border bg-secondary/5 px-5 py-12 text-center">
          <Swords className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
          {teamAId || teamBId ? (
            <p className="text-sm text-muted-foreground">
              Choose two teams to compare them.{" "}
              <span className="font-semibold text-foreground">
                {teamName(teamAId ? teamA : teamB)}
              </span>{" "}
              is selected.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Choose two teams to compare them.
            </p>
          )}
        </div>
      ) : headToHead ? (
        <>
          <SummaryCard
            headToHead={headToHead}
            teamA={teamA}
            teamB={teamB}
          />
          {headToHead.played > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">All meetings</h2>
              <div className="space-y-2">
                {visibleMeetings.map((meeting) => {
                  const match = matchesById.get(meeting.matchId);
                  if (!match) return null;

                  const homeTeam = teamById.get(match.homeTeamId);
                  const awayTeam = teamById.get(match.awayTeamId);
                  const homeScore = meeting.teamAWasHome
                    ? meeting.teamAGoals
                    : meeting.teamBGoals;
                  const awayScore = meeting.teamAWasHome
                    ? meeting.teamBGoals
                    : meeting.teamAGoals;

                  return (
                    <MeetingRow
                      key={meeting.matchId}
                      match={match}
                      homeTeam={homeTeam}
                      awayTeam={awayTeam}
                      homeScore={homeScore}
                      awayScore={awayScore}
                      date={matchDate(meeting.kickoffMs)}
                    />
                  );
                })}
              </div>
              {!expanded && meetings.length > 10 && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => setExpanded(true)}
                >
                  Show all {meetings.length} meetings
                </Button>
              )}
              {expanded && meetings.length > 10 && (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => setExpanded(false)}
                >
                  Show latest 10
                </Button>
              )}
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

export default function HeadToHeadPage() {
  return (
    <ProtectedRoute>
      <Suspense fallback={<LoadingState />}>
        <HeadToHeadContent />
      </Suspense>
    </ProtectedRoute>
  );
}
