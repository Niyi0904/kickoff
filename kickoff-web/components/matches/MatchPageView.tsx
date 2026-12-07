'use client';

import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CalendarDays,
  Clock,
  MapPin,
  RefreshCw,
  Trophy,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatTime12h } from "@/lib/fixtures";
import { MatchTimeline } from "@/components/matches/MatchTimeline";
import { MatchFormSection } from "@/components/matches/MatchFormSection";
import { MatchLineupsSection, type LineupSideData } from "@/components/matches/MatchLineupsSection";
import type { TimelineEvent, UnmatchedAssist } from "@/lib/matchTimeline";
import type { FrozenLineups, MatchLineup } from "@/lib/matchLineups";
import type { MatchLineupRole } from "@/lib/matchLineupPermissions";
import type { Match, Player, Team } from "@/app/hooks/useAppData";

const UNKNOWN_TEAM_COLOR = "#52525b";

export interface MatchLineupsSectionConfig {
  lineups: { home: MatchLineup | null; away: MatchLineup | null };
  players: Player[];
  viewer: { role: MatchLineupRole; teamId: string | null } | null;
  lockedSides: { home: boolean; away: boolean };
  teamCurrentSides: { home: LineupSideData | null; away: LineupSideData | null };
  onEdit: (teamId: string) => void;
  onSubmit?: (teamId: string) => void | Promise<void>;
  onReview?: (teamId: string) => void | Promise<void>;
  onConfirmDraft?: (teamId: string) => void | Promise<void>;
  onCopyNote?: (teamId: string) => void | Promise<void>;
  busyTeamId?: string | null;
}

interface MatchPageViewProps {
  match: Match;
  homeTeam?: Team | null;
  awayTeam?: Team | null;
  venue?: string;
  leagueName?: string;
  backHref?: string;
  timelineEvents?: TimelineEvent[];
  unmatchedAssists?: UnmatchedAssist[];
  timelineError?: boolean;
  lineupsSection?: MatchLineupsSectionConfig;
  frozenLineups?: FrozenLineups | null;
  leagueMatches?: Match[];
}

function statusPresentation(status: Match["status"]): { label: string; className: string } {
  switch (status) {
    case "played":
      return { label: "Full Time", className: "border-border bg-secondary/60 text-foreground" };
    case "live":
      return { label: "Live", className: "border-red-500/30 bg-red-500/15 text-red-400" };
    default:
      return { label: "Upcoming", className: "border-primary/25 bg-primary/10 text-primary" };
  }
}

function TeamBlock({ team }: { team?: Team | null }) {
  const name = team?.name ?? "Unknown team";
  const color = team?.primaryColor || UNKNOWN_TEAM_COLOR;
  const initials = team?.name ? team.name.substring(0, 2).toUpperCase() : "??";

  return (
    <div className="flex min-w-0 flex-col items-center gap-2 text-center">
      <Avatar className="h-14 w-14 rounded-xl border-2 border-background shadow-sm sm:h-16 sm:w-16">
        <AvatarImage src={team?.logo || undefined} />
        <AvatarFallback style={{ backgroundColor: color }} className="font-bold text-white">
          {initials}
        </AvatarFallback>
      </Avatar>
      <span className="max-w-full break-words text-sm font-bold leading-tight sm:text-base">
        {name}
      </span>
    </div>
  );
}

export function MatchPageView({
  match,
  homeTeam,
  awayTeam,
  venue,
  leagueName,
  backHref = "/matches",
  timelineEvents,
  unmatchedAssists,
  timelineError,
  lineupsSection,
  frozenLineups,
  leagueMatches,
}: MatchPageViewProps) {
  const isPlayed = match.status === "played";
  const status = statusPresentation(match.status);
  const formattedTime = match.time ? formatTime12h(match.time) : "";
  const formattedDate = match.scheduledDate
    ? new Date(match.scheduledDate).toLocaleDateString(undefined, {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;
  const league = leagueName || match.league;
  const teamNameById = new Map<string, string>();
  if (homeTeam?.name) teamNameById.set(homeTeam.id, homeTeam.name);
  if (awayTeam?.name) teamNameById.set(awayTeam.id, awayTeam.name);

  return (
    <div className="mx-auto max-w-3xl min-w-0 space-y-6 px-4 py-6 sm:py-10">
      <Link
        href={backHref}
        className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to matches
      </Link>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card rounded-xl border border-border p-4 sm:p-8"
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-6">
          <TeamBlock team={homeTeam} />

          <div className="flex flex-col items-center gap-2 sm:gap-3">
            {isPlayed ? (
              <div className="flex items-center gap-2 rounded-2xl border border-border/50 bg-secondary/40 px-3 py-2 sm:gap-3 sm:px-6">
                <span className="text-2xl font-black tabular-nums sm:text-3xl">{match.homeScore}</span>
                <span className="text-xl font-light text-muted-foreground/50 sm:text-2xl">:</span>
                <span className="text-2xl font-black tabular-nums sm:text-3xl">{match.awayScore}</span>
              </div>
            ) : (
              <span className="flex items-center gap-1.5 text-lg font-bold text-foreground sm:text-xl">
                <Clock className="h-4 w-4 text-primary" />
                {formattedTime || "TBD"}
              </span>
            )}
            <Badge
              variant="outline"
              className={cn(
                "px-3 py-1 text-[10px] font-black uppercase tracking-widest",
                status.className,
              )}
            >
              {status.label}
            </Badge>
          </div>

          <TeamBlock team={awayTeam} />
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-border/50 pt-4 text-xs text-muted-foreground sm:text-sm">
          {formattedDate && (
            <span className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              {formattedDate}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 text-primary" />
            Match Day {match.matchDay}
          </span>
          {league && (
            <span className="flex items-center gap-1.5">
              <Trophy className="h-3.5 w-3.5 text-primary" />
              {league}
            </span>
          )}
          {venue && (
            <span className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              {venue}
            </span>
          )}
        </div>
      </motion.div>

      {leagueMatches && (
        <MatchFormSection
          match={match}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          allMatches={leagueMatches}
          teamNameById={teamNameById}
        />
      )}

      {lineupsSection && (
        <MatchLineupsSection
          match={match}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          players={lineupsSection.players}
          lineups={lineupsSection.lineups}
          frozenLineups={frozenLineups}
          viewer={lineupsSection.viewer}
          lockedSides={lineupsSection.lockedSides}
          teamCurrentSides={lineupsSection.teamCurrentSides}
          exportMeta={{
            fixtureTitle: `${homeTeam?.name ?? "Home"} vs ${awayTeam?.name ?? "Away"}`,
            kickoffText: [formattedDate, formattedTime].filter(Boolean).join(" • "),
            matchDayText: `Match Day ${match.matchDay}`,
            leagueName: league,
          }}
          onEdit={lineupsSection.onEdit}
          onSubmit={lineupsSection.onSubmit}
          onReview={lineupsSection.onReview}
          onConfirmDraft={lineupsSection.onConfirmDraft}
          onCopyNote={lineupsSection.onCopyNote}
          busyTeamId={lineupsSection.busyTeamId}
        />
      )}

      {isPlayed &&
        (timelineError ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Couldn&apos;t load match events.
          </p>
        ) : (
          <MatchTimeline
            events={timelineEvents ?? []}
            unmatchedAssists={unmatchedAssists ?? []}
            homeName={homeTeam?.name ?? "Unknown team"}
            awayName={awayTeam?.name ?? "Unknown team"}
          />
        ))}
    </div>
  );
}

export function MatchPageLoading({ backHref = "/matches" }: { backHref?: string }) {
  return (
    <div className="mx-auto max-w-3xl min-w-0 space-y-6 px-4 py-6 sm:py-10">
      <Link
        href={backHref}
        className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to matches
      </Link>

      <div className="glass-card flex flex-col items-center justify-center gap-3 rounded-xl border border-border p-12">
        <RefreshCw className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Loading match…</p>
      </div>
    </div>
  );
}

export function MatchPageNotFound({ backHref = "/matches" }: { backHref?: string }) {
  return (
    <div className="mx-auto max-w-3xl min-w-0 space-y-6 px-4 py-6 sm:py-10">
      <Link
        href={backHref}
        className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to matches
      </Link>

      <div className="glass-card flex flex-col items-center justify-center gap-3 rounded-xl border border-border p-12 text-center">
        <AlertCircle className="h-10 w-10 text-muted-foreground/40" />
        <h2 className="text-lg font-bold">Match not found</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          We couldn&apos;t find this match. It may have been removed or the link is incorrect.
        </p>
        <Button asChild variant="outline" size="sm" className="mt-2">
          <Link href={backHref}>Back to matches</Link>
        </Button>
      </div>
    </div>
  );
}
