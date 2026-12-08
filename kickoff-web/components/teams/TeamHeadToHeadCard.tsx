"use client";

import { useMemo } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ChevronRight, Swords } from "lucide-react";
import type { Match, Team } from "@/app/hooks/useAppData";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  getOpponentRecords,
  toMatchLite,
  type OpponentRecord,
} from "@/lib/teamForm";

const UNKNOWN_TEAM_COLOR = "#52525b";

interface OpponentRow {
  opponentId: string;
  team: Team | undefined;
  record: OpponentRecord | undefined;
}

function teamName(team: Team | undefined): string {
  return team?.name?.trim() || "Unknown team";
}

function teamInitials(team: Team | undefined): string {
  return team?.name?.trim()
    ? team.name.trim().substring(0, 2).toUpperCase()
    : "??";
}

function resultColor(result: NonNullable<OpponentRecord["lastResult"]>): string {
  if (result === "W") return "bg-green-500";
  if (result === "L") return "bg-destructive";
  return "bg-yellow-500";
}

function ResultChip({
  result,
  count,
}: {
  result: NonNullable<OpponentRecord["lastResult"]>;
  count?: number;
}) {
  return (
    <span
      className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1 text-[10px] font-black text-white shadow-sm ${resultColor(result)}`}
    >
      {count === undefined ? result : `${result} ${count}`}
    </span>
  );
}

function OpponentRowView({
  teamId,
  row,
}: {
  teamId: string;
  row: OpponentRow;
}) {
  const isPlayed = row.record !== undefined;
  return (
    <Link
      href={`/head-to-head?a=${encodeURIComponent(teamId)}&b=${encodeURIComponent(row.opponentId)}`}
      className="group flex min-w-0 flex-col gap-2 rounded-lg border border-border/50 bg-secondary/15 p-3 transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:gap-3"
    >
      <div className="flex min-w-0 items-center gap-2.5 sm:min-w-[9rem] sm:flex-1">
        <Avatar className="h-8 w-8 shrink-0 rounded-md border border-border">
          <AvatarImage src={row.team?.logo || undefined} alt="" />
          <AvatarFallback
            style={{
              backgroundColor: row.team?.primaryColor || UNKNOWN_TEAM_COLOR,
            }}
            className="text-[9px] font-bold text-white"
          >
            {teamInitials(row.team)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 truncate text-sm font-semibold">
          {teamName(row.team)}
        </span>
        <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary sm:hidden" />
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:justify-end">
        {isPlayed && row.record ? (
          <>
            <span className="w-9 text-center text-[10px] font-semibold tabular-nums text-muted-foreground">
              P {row.record.played}
            </span>
            <ResultChip result="W" count={row.record.wins} />
            <ResultChip result="D" count={row.record.draws} />
            <ResultChip result="L" count={row.record.losses} />
            <span className="min-w-12 text-center text-[10px] font-semibold tabular-nums text-muted-foreground">
              {row.record.goalsFor}-{row.record.goalsAgainst}
            </span>
            {row.record.lastResult && <ResultChip result={row.record.lastResult} />}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">Not played yet</span>
        )}
        <ChevronRight className="hidden h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary sm:block" />
      </div>
    </Link>
  );
}

export function TeamHeadToHeadCard({
  teamId,
  teams,
  matches,
}: {
  teamId: string;
  teams: Team[];
  matches: Match[];
}) {
  const opponents = useMemo(() => {
    const records = getOpponentRecords({
      teamId,
      allMatches: matches.map(toMatchLite),
    });
    const recordsByOpponent = new Map(
      records.map((record) => [record.opponentId, record]),
    );
    const knownRecordRows = records
      .filter((record) => record.opponentId !== teamId)
      .map((record) => ({
        opponentId: record.opponentId,
        team: teams.find((candidate) => candidate.id === record.opponentId),
        record,
      }));
    const unplayedRows = teams
      .filter(
        (team) => team.id !== teamId && !recordsByOpponent.has(team.id),
      )
      .sort((a, b) => teamName(a).localeCompare(teamName(b)))
      .map((team) => ({
        opponentId: team.id,
        team,
        record: undefined,
      }));

    return {
      hasPlayedMatches: records.length > 0,
      rows: [...knownRecordRows, ...unplayedRows],
    };
  }, [matches, teamId, teams]);

  if (teams.length === 0) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card min-w-0 space-y-3 rounded-xl border border-border p-4"
    >
      <header>
        <h2 className="text-sm font-bold uppercase">Head-to-Head</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Record against each team
        </p>
      </header>

      {!opponents.hasPlayedMatches ? (
        <div className="rounded-xl border-2 border-dashed border-border bg-secondary/5 px-4 py-8 text-center">
          <Swords className="mx-auto mb-2 h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">No matches played yet.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {opponents.rows.map((row) => (
            <OpponentRowView
              key={row.opponentId}
              teamId={teamId}
              row={row}
            />
          ))}
        </div>
      )}
    </motion.section>
  );
}
