'use client';

import { useMemo } from "react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Match, Player, Team } from "@/app/hooks/useAppData";
import type { LineupStatus, MatchLineup } from "@/lib/matchLineups";
import {
  canEditLineup,
  resolveLineupView,
  type MatchLineupRole,
  type LineupView,
} from "@/lib/matchLineupPermissions";

export interface LineupSideData {
  formation: string;
  lineup: string[];
}

interface MatchLineupsSectionProps {
  match: Match;
  homeTeam?: Team | null;
  awayTeam?: Team | null;
  players: Player[];
  lineups: { home: MatchLineup | null; away: MatchLineup | null };
  viewer: { role: MatchLineupRole; teamId: string | null } | null;
  lockedSides: { home: boolean; away: boolean };
  teamCurrentSides: { home: LineupSideData | null; away: LineupSideData | null };
  onEdit: (teamId: string) => void;
}

const STATUS_LABEL: Record<LineupStatus, string> = {
  draft: "Draft",
  pending: "Pending",
  confirmed: "Confirmed",
};

const STATUS_STYLE: Record<LineupStatus, string> = {
  draft: "border-border bg-secondary/60 text-foreground",
  pending: "border-amber-500/30 bg-amber-500/15 text-amber-400",
  confirmed: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400",
};

interface LineupCardProps {
  team?: Team | null;
  view: LineupView;
  matchLineup: MatchLineup | null;
  teamCurrent: LineupSideData | null;
  playerById: Map<string, Player>;
  canEdit: boolean;
  onEdit: (teamId: string) => void;
  index: number;
}

function LineupCard({
  team,
  view,
  matchLineup,
  teamCurrent,
  playerById,
  canEdit,
  onEdit,
  index,
}: LineupCardProps) {
  if (view === "none" || !team) return null;

  const isMatchLineup = view === "match-lineup";
  const formation = isMatchLineup
    ? matchLineup?.formation ?? null
    : teamCurrent?.formation ?? null;
  const lineup = isMatchLineup
    ? matchLineup?.lineup ?? null
    : teamCurrent?.lineup ?? null;
  const showEdit = canEdit;

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: index * 0.04 }}
      className="glass-card min-w-0 rounded-xl border border-border p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-bold leading-tight">{team.name}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {formation ?? "Formation not set"}
          </p>
          {!isMatchLineup && (
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
              Team&apos;s current lineup
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {isMatchLineup && matchLineup && (
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider",
                STATUS_STYLE[matchLineup.status],
              )}
            >
              {STATUS_LABEL[matchLineup.status]}
            </span>
          )}
          {showEdit && (
            <Button size="sm" variant="outline" onClick={() => onEdit(team.id)}>
              {isMatchLineup ? "Edit Lineup" : "Create Lineup"}
            </Button>
          )}
        </div>
      </div>

      {lineup && lineup.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {lineup.map((playerId, slotIndex) => {
            if (!playerId) return null;
            const player = playerById.get(playerId);
            return (
              <li
                key={`${playerId}-${slotIndex}`}
                className="flex min-w-0 items-center gap-2 text-sm"
              >
                <span className="w-7 shrink-0 text-right text-xs font-bold tabular-nums text-muted-foreground">
                  {player?.number ?? "-"}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {player?.name ?? "Unknown player"}
                </span>
                <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground">
                  {player?.position ?? ""}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        isMatchLineup && (
          <p className="mt-3 text-sm text-muted-foreground">Lineup not submitted yet.</p>
        )
      )}
    </motion.div>
  );
}

export function MatchLineupsSection({
  match,
  homeTeam,
  awayTeam,
  players,
  lineups,
  viewer,
  lockedSides,
  teamCurrentSides,
  onEdit,
}: MatchLineupsSectionProps) {
  const isPlayed = match.status === "played";
  const isUpcoming = match.status === "upcoming";

  const playerById = useMemo(() => {
    const map = new Map<string, Player>();
    players.forEach((player) => map.set(player.id, player));
    return map;
  }, [players]);

  const role = viewer?.role ?? null;
  const userTeamId = viewer?.teamId ?? null;

  const resolveSide = (
    team: Team | null | undefined,
    matchLineup: MatchLineup | null,
    teamCurrent: LineupSideData | null,
    locked: boolean,
  ): { view: LineupView; canEdit: boolean } => {
    if (!team) return { view: "none", canEdit: false };
    return {
      view: resolveLineupView({
        role,
        userTeamId,
        targetTeamId: team.id,
        matchStatus: match.status,
        matchLineup,
        hasTeamCurrentLineup: !!teamCurrent,
      }),
      canEdit: canEditLineup({
        role,
        userTeamId,
        targetTeamId: team.id,
        matchStatus: match.status,
        locked,
      }),
    };
  };

  const home = resolveSide(homeTeam, lineups.home, teamCurrentSides.home, lockedSides.home);
  const away = resolveSide(awayTeam, lineups.away, teamCurrentSides.away, lockedSides.away);

  if (!isUpcoming && !isPlayed) return null;
  if (home.view === "none" && away.view === "none") return null;

  return (
    <section className="min-w-0 space-y-3">
      <h2 className="text-sm font-black uppercase tracking-widest text-muted-foreground">
        Lineups
      </h2>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <LineupCard
          team={homeTeam}
          view={home.view}
          matchLineup={lineups.home}
          teamCurrent={teamCurrentSides.home}
          playerById={playerById}
          canEdit={home.canEdit}
          onEdit={onEdit}
          index={0}
        />
        <LineupCard
          team={awayTeam}
          view={away.view}
          matchLineup={lineups.away}
          teamCurrent={teamCurrentSides.away}
          playerById={playerById}
          canEdit={away.canEdit}
          onEdit={onEdit}
          index={1}
        />
      </div>
    </section>
  );
}
