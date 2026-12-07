"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  CalendarClock,
  CheckCircle2,
  Clock3,
  Inbox,
  RefreshCw,
  Shield,
  XCircle,
} from "lucide-react";
import { useAppContext } from "@/app/context/AppDataContext";
import { useAuthContext } from "@/app/context/AuthContext";
import {
  useLineupApprovalActions,
  usePendingLineups,
  useRecentLineupDecisions,
  type PendingLineup,
  type RecentLineupDecision,
} from "@/app/hooks/useLineupApprovals";
import { useLeagueSettings } from "@/app/hooks/use-leagueSettings";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { LineupReviewDialog } from "@/components/matches/LineupReviewDialog";
import { describeLockCountdown, sortPendingByKickoff } from "@/lib/lineupApprovals";
import { diffLineups } from "@/lib/lineupDiff";
import { resolveKickoffAt } from "@/lib/kickoff";
import type { Match, Team } from "@/app/hooks/useAppData";

interface PendingLineupRow {
  lineup: PendingLineup;
  kickoffAt: Date | null;
}

function relativeTime(date: Date | null): string {
  if (!date) return "Submission time unavailable";
  const deltaSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absoluteSeconds = Math.abs(deltaSeconds);
  const units: Array<[number, string]> = [
    [60 * 60 * 24 * 365, "y"],
    [60 * 60 * 24 * 30, "mo"],
    [60 * 60 * 24, "d"],
    [60 * 60, "h"],
    [60, "m"],
  ];
  const unit = units.find(([seconds]) => absoluteSeconds >= seconds);
  if (!unit) return "just now";
  const value = Math.floor(absoluteSeconds / unit[0]);
  return deltaSeconds > 0 ? `in ${value}${unit[1]}` : `${value}${unit[1]} ago`;
}

function fixtureName(match: Match | undefined, teams: Team[]): string {
  if (!match) return "Match unavailable";
  const home = teams.find((team) => team.id === match.homeTeamId)?.name ?? "Home";
  const away = teams.find((team) => team.id === match.awayTeamId)?.name ?? "Away";
  return `${home} vs ${away}`;
}

function kickoffLabel(match: Match | undefined, kickoffAt: Date | null): string {
  if (!match || !kickoffAt) return "Kickoff time unavailable";
  const formatter = new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return formatter.format(kickoffAt);
}

function changeSummary(
  lineup: PendingLineup,
  team: Team | undefined,
  playerNameById: ReadonlyMap<string, string>,
): string | null {
  if (!team) return null;
  try {
    const diff = diffLineups(
      { formation: team.formation, lineup: team.lineup },
      { formation: lineup.formation, lineup: lineup.lineup },
      playerNameById,
    );
    if (diff.identical) return null;

    const changedPlayers = diff.added.length + diff.removed.length + diff.moved.length;
    const parts: string[] = [];
    if (diff.formationChanged) {
      parts.push(
        `Formation ${diff.formationFrom || "Not set"} to ${diff.formationTo || "Not set"}`,
      );
    }
    if (changedPlayers > 0) {
      parts.push(`${changedPlayers} player${changedPlayers === 1 ? "" : "s"} changed`);
    }
    return parts.join(", ") || null;
  } catch {
    return null;
  }
}

function decisionLabel(decision: RecentLineupDecision): string {
  return decision.decision === "approved" ? "Approved" : "Rejected";
}

function LineupApprovalsContent() {
  const { isLeagueManager } = useAuthContext();
  const { matches, teams, players, loading: appLoading } = useAppContext();
  const { settings } = useLeagueSettings();
  const pendingQuery = usePendingLineups();
  const recentQuery = useRecentLineupDecisions(10);
  const actions = useLineupApprovalActions();
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  const [reviewDismissed, setReviewDismissed] = useState(false);
  const requestedReviewKey =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("review");
  const activeReviewKey = reviewKey ?? (reviewDismissed ? null : requestedReviewKey);

  const playerNameById = useMemo(
    () => new Map(players.map((player) => [player.id, player.name])),
    [players],
  );
  const pendingRows = useMemo(() => {
    const rows = (pendingQuery.data ?? []).map((lineup) => {
      const match = matches.find((entry) => entry.id === lineup.matchId);
      return {
        lineup,
        kickoffAt: match ? resolveKickoffAt(match) : null,
      };
    });
    return sortPendingByKickoff(rows);
  }, [matches, pendingQuery.data]);
  const selectedLineup = pendingRows.find(
    ({ lineup }) => `${lineup.matchId}_${lineup.teamId}` === activeReviewKey,
  )?.lineup;
  const selectedTeam = selectedLineup
    ? teams.find((team) => team.id === selectedLineup.teamId)
    : undefined;

  if (!isLeagueManager) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="rounded-2xl border bg-card p-10 text-center">
          <Shield className="mx-auto mb-4 h-10 w-10 text-destructive" />
          <p className="font-bold">Admin access required.</p>
        </div>
      </div>
    );
  }

  const loading = appLoading || pendingQuery.isLoading || recentQuery.isLoading;
  const hasError = pendingQuery.isError || recentQuery.isError;
  const recent = recentQuery.data ?? [];
  const refresh = () => {
    void pendingQuery.refetch();
    void recentQuery.refetch();
  };

  const handleApprove = async () => {
    if (!selectedLineup) return;
    await actions.approve(selectedLineup);
    setReviewKey(null);
    setReviewDismissed(true);
  };

  const handleReject = async (reason: string) => {
    if (!selectedLineup) return;
    await actions.reject(selectedLineup, reason);
    setReviewKey(null);
    setReviewDismissed(true);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-20">
      <motion.header
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <h1 className="text-3xl font-bold tracking-tight text-foreground lg:text-4xl">
          Lineup Approvals
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lineups waiting for your decision
        </p>
      </motion.header>

      <section className="space-y-4">
        <h2 className="text-xl font-bold">Pending</h2>

        {loading && (
          <div className="flex items-center justify-center py-16">
            <RefreshCw className="h-6 w-6 animate-spin text-primary" />
          </div>
        )}

        {!loading && hasError && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">Couldn&apos;t load lineups</p>
            <Button variant="outline" onClick={refresh}>
              Retry
            </Button>
          </div>
        )}

        {!loading && !hasError && pendingRows.length === 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border-2 border-dashed border-border bg-secondary/5 px-5 py-12 text-center"
          >
            <Inbox className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="font-bold text-foreground">
              No lineups waiting for approval.
            </p>
          </motion.div>
        )}

        {!loading && !hasError && pendingRows.length > 0 && (
          <div className="space-y-3">
            {pendingRows.map(({ lineup, kickoffAt }: PendingLineupRow) => {
              const team = teams.find((entry) => entry.id === lineup.teamId);
              const match = matches.find((entry) => entry.id === lineup.matchId);
              const lock = describeLockCountdown(
                kickoffAt,
                new Date(),
                settings.lineupLockHours,
              );
              const summary = changeSummary(lineup, team, playerNameById);

              return (
                <motion.article
                  key={`${lineup.matchId}_${lineup.teamId}`}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass-card space-y-4 rounded-xl border border-border p-4 sm:p-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="h-11 w-11 shrink-0 rounded-xl">
                      <AvatarImage src={team?.logo ?? undefined} alt="" />
                      <AvatarFallback
                        style={{ backgroundColor: team?.primaryColor ?? "#52525b" }}
                        className="font-bold text-white"
                      >
                        {team?.name?.slice(0, 2).toUpperCase() ?? "??"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{team?.name ?? "Unknown team"}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {fixtureName(match, teams)}
                      </p>
                    </div>
                    <span
                      className={
                        lock.locked
                          ? "shrink-0 text-right text-xs text-muted-foreground"
                          : lock.urgent
                            ? "shrink-0 text-right text-xs font-semibold text-amber-500"
                            : "shrink-0 text-right text-xs text-muted-foreground"
                      }
                      title={lock.locked ? "The lineup deadline has passed" : undefined}
                    >
                      {lock.label}
                    </span>
                  </div>

                  <div className="space-y-1 text-sm text-muted-foreground">
                    <p className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 shrink-0" />
                      <span>{kickoffLabel(match, kickoffAt)}</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Clock3 className="h-4 w-4 shrink-0" />
                      <span>Submitted {relativeTime(lineup.submittedAt)}</span>
                    </p>
                    {summary && <p className="line-clamp-2 text-xs">{summary}</p>}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() =>
                        {
                          setReviewDismissed(false);
                          setReviewKey(`${lineup.matchId}_${lineup.teamId}`);
                        }
                      }
                    >
                      Review
                    </Button>
                    <Button variant="outline" asChild>
                      <Link href={`/matches/${lineup.matchId}`}>Open match</Link>
                    </Button>
                  </div>
                </motion.article>
              );
            })}
          </div>
        )}
      </section>

      {!loading && !hasError && recent.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold">Recent decisions</h2>
          <div className="space-y-2">
            {recent.map((decision) => {
              const team = teams.find((entry) => entry.id === decision.teamId);
              const match = matches.find((entry) => entry.id === decision.matchId);
              const approved = decision.decision === "approved";

              return (
                <motion.article
                  key={`${decision.matchId}_${decision.teamId}_${decision.decision}`}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass-card flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {team?.name ?? "Unknown team"}
                      <span className="px-1.5 text-muted-foreground">·</span>
                      {fixtureName(match, teams)}
                    </p>
                    {!approved && decision.reason && (
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        {decision.reason}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={
                        approved
                          ? "inline-flex items-center gap-1 rounded-full border border-green-500/30 bg-green-500/10 px-2 py-1 text-xs font-semibold text-green-600"
                          : "inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs font-semibold text-destructive"
                      }
                    >
                      {approved ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {decisionLabel(decision)}
                    </span>
                    <time
                      className="text-xs text-muted-foreground"
                      dateTime={decision.decidedAt.toISOString()}
                    >
                      {relativeTime(decision.decidedAt)}
                    </time>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>
      )}

      {selectedLineup && selectedTeam && (
        <LineupReviewDialog
          open={activeReviewKey !== null}
          onOpenChange={(open) => {
            if (!open) {
              setReviewKey(null);
              setReviewDismissed(true);
            }
          }}
          teamName={selectedTeam.name}
          current={{
            formation: selectedTeam.formation ?? null,
            lineup: selectedTeam.lineup ?? null,
          }}
          proposed={selectedLineup}
          playerNameById={playerNameById}
          onApprove={handleApprove}
          onReject={handleReject}
          busy={actions.busy}
        />
      )}
    </div>
  );
}

export default function LineupApprovalsPage() {
  return (
    <ProtectedRoute>
      <LineupApprovalsContent />
    </ProtectedRoute>
  );
}
