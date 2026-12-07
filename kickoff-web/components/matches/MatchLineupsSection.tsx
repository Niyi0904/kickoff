'use client';

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Match, Player, Team } from "@/app/hooks/useAppData";
import { MatchPitch } from "@/components/matches/MatchPitch";
import {
  buildPitchTeam,
  type PitchFormationSlot,
  type PitchPlayer,
  type PitchSide,
  type PitchTeam,
} from "@/lib/matchPitch";
import { FORMATIONS } from "@/lib/formation";
import type {
  FrozenLineups,
  FrozenTeamLineup,
  LineupStatus,
  MatchLineup,
} from "@/lib/matchLineups";
import {
  lineupActions,
  resolveLineupView,
  type LineupActions,
  type MatchLineupRole,
  type LineupView,
} from "@/lib/matchLineupPermissions";
import { lineupNoteLabel } from "@/lib/exportFormation";

export interface LineupSideData {
  formation: string;
  lineup: string[];
}

type LineupActionKind = "submit" | "confirm-draft";

interface MatchLineupsSectionProps {
  match: Match;
  homeTeam?: Team | null;
  awayTeam?: Team | null;
  players: Player[];
  lineups: { home: MatchLineup | null; away: MatchLineup | null };
  frozenLineups?: FrozenLineups | null;
  viewer: { role: MatchLineupRole; teamId: string | null } | null;
  lockedSides: { home: boolean; away: boolean };
  teamCurrentSides: { home: LineupSideData | null; away: LineupSideData | null };
  exportMeta?: {
    fixtureTitle: string;
    kickoffText: string;
    matchDayText: string;
    leagueName: string;
  };
  onEdit: (teamId: string) => void;
  onSubmit?: (teamId: string) => void | Promise<void>;
  onReview?: (teamId: string) => void | Promise<void>;
  onConfirmDraft?: (teamId: string) => void | Promise<void>;
  onCopyNote?: (teamId: string) => void | Promise<void>;
  busyTeamId?: string | null;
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

const NO_ACTIONS: LineupActions = {
  canEdit: false,
  canSubmit: false,
  canReview: false,
  canConfirmDraft: false,
  canCopyNote: false,
};

function lineupForView(
  view: LineupView,
  matchLineup: MatchLineup | null,
  frozenLineup: FrozenTeamLineup | null,
  teamCurrent: LineupSideData | null,
): { formation: string | null; lineup: string[] | null } {
  if (view === "match-lineup") {
    return {
      formation: matchLineup?.formation ?? null,
      lineup: matchLineup?.lineup ?? null,
    };
  }
  if (view === "frozen") {
    return {
      formation: frozenLineup?.formation ?? null,
      lineup: frozenLineup?.lineup ?? null,
    };
  }
  if (view === "team-current") {
    return {
      formation: teamCurrent?.formation ?? null,
      lineup: teamCurrent?.lineup ?? null,
    };
  }
  return { formation: null, lineup: null };
}

interface LineupCardProps {
  team?: Team | null;
  view: LineupView;
  matchLineup: MatchLineup | null;
  frozenLineup: FrozenTeamLineup | null;
  teamCurrent: LineupSideData | null;
  playerById: Map<string, Player>;
  actions: LineupActions;
  rejectedReason: string | null;
  busy: boolean;
  onEdit: (teamId: string) => void;
  onSubmit?: (teamId: string) => void | Promise<void>;
  onReview?: (teamId: string) => void | Promise<void>;
  onConfirmDraft?: (teamId: string) => void | Promise<void>;
  onCopyNote?: (teamId: string) => void | Promise<void>;
  runAction: (
    teamId: string,
    action: LineupActionKind,
    handler?: (teamId: string) => void | Promise<void>,
  ) => void;
  index: number;
}

function LineupCard({
  team,
  view,
  matchLineup,
  frozenLineup,
  teamCurrent,
  playerById,
  actions,
  rejectedReason,
  busy,
  onEdit,
  onSubmit,
  onReview,
  onConfirmDraft,
  onCopyNote,
  runAction,
  index,
}: LineupCardProps) {
  if (view === "none" || !team) return null;

  const isMatchLineup = view === "match-lineup";
  const isFrozen = view === "frozen";
  const isTeamCurrent = view === "team-current";
  const { formation, lineup } = lineupForView(
    view,
    matchLineup,
    frozenLineup,
    teamCurrent,
  );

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
          {isTeamCurrent && (
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
              Team&apos;s current lineup
            </p>
          )}
          {rejectedReason && (
            <p className="mt-1 text-xs font-medium text-destructive">
              Rejected: {rejectedReason}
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
          {isFrozen && frozenLineup && frozenLineup.source !== "confirmed" && (
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider",
                frozenLineup.source === "team-current"
                  ? "border-border bg-secondary/60 text-foreground"
                  : "border-amber-500/30 bg-amber-500/15 text-amber-400",
              )}
            >
              {frozenLineup.source === "team-current"
                ? "Default lineup"
                : "Not approved"}
            </span>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {actions.canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onEdit(team.id)}
                disabled={busy}
              >
                {isMatchLineup ? "Edit Lineup" : "Create Lineup"}
              </Button>
            )}
            {actions.canSubmit && onSubmit && (
              <Button
                size="sm"
                onClick={() => runAction(team.id, "submit", onSubmit)}
                disabled={busy}
              >
                {busy && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                )}
                Confirm lineup
              </Button>
            )}
            {actions.canReview && onReview && (
              <Button
                size="sm"
                onClick={() => onReview(team.id)}
                disabled={busy}
              >
                Review
              </Button>
            )}
            {actions.canConfirmDraft && onConfirmDraft && (
              <Button
                size="sm"
                onClick={() => runAction(team.id, "confirm-draft", onConfirmDraft)}
                disabled={busy}
              >
                {busy && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                )}
                Confirm lineup
              </Button>
            )}
            {actions.canCopyNote && onCopyNote && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onCopyNote(team.id)}
                disabled={busy}
              >
                Copy message
              </Button>
            )}
          </div>
        </div>
      </div>

      {lineup && lineup.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {lineup.map((playerId, slotIndex) => {
            if (!playerId) return null;
            const player = playerById.get(playerId);
            const frozenPlayer = isFrozen
              ? frozenLineup?.players[playerId]
              : undefined;
            return (
              <li
                key={`${playerId}-${slotIndex}`}
                className="flex min-w-0 items-center gap-2 text-sm"
              >
                <span className="w-7 shrink-0 text-right text-xs font-bold tabular-nums text-muted-foreground">
                  {(isFrozen ? frozenPlayer?.number : player?.number) ?? "-"}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {(isFrozen ? frozenPlayer?.name : player?.name) ??
                    "Unknown player"}
                </span>
                <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground">
                  {(isFrozen ? frozenPlayer?.position : player?.position) ?? ""}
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
  frozenLineups,
  viewer,
  lockedSides,
  teamCurrentSides,
  exportMeta,
  onEdit,
  onSubmit,
  onReview,
  onConfirmDraft,
  onCopyNote,
  busyTeamId,
}: MatchLineupsSectionProps) {
  const isPlayed = match.status === "played";
  const isUpcoming = match.status === "upcoming";
  const [pendingAction, setPendingAction] = useState<{
    teamId: string;
    action: LineupActionKind;
  } | null>(null);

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
    frozenLineup: FrozenTeamLineup | null,
    teamCurrent: LineupSideData | null,
    locked: boolean,
  ): { view: LineupView; actions: LineupActions } => {
    if (!team) return { view: "none", actions: NO_ACTIONS };
    return {
      view: resolveLineupView({
        role,
        userTeamId,
        targetTeamId: team.id,
        matchStatus: match.status,
        matchLineup,
        hasTeamCurrentLineup: !!teamCurrent,
        hasFrozenLineup: !!frozenLineup,
      }),
      actions: lineupActions({
        role,
        userTeamId,
        targetTeamId: team.id,
        status: matchLineup?.status ?? null,
        matchStatus: match.status,
        locked,
        hasLineup: !!matchLineup,
      }),
    };
  };

  const runAction = (
    teamId: string,
    action: LineupActionKind,
    handler?: (teamId: string) => void | Promise<void>,
  ) => {
    if (!handler) return;
    setPendingAction({ teamId, action });
    void Promise.resolve()
      .then(() => handler(teamId))
      .catch(() => {
        // The page surfaces mutation errors in a toast.
      })
      .finally(() => {
        setPendingAction((current) =>
          current?.teamId === teamId && current.action === action ? null : current,
        );
      });
  };

  const frozenFor = (team: Team | null | undefined): FrozenTeamLineup | null => {
    if (!isPlayed || !team || !frozenLineups) return null;
    if (frozenLineups.home.teamId === team.id) return frozenLineups.home;
    if (frozenLineups.away.teamId === team.id) return frozenLineups.away;
    return null;
  };

  const homeFrozen = frozenFor(homeTeam);
  const awayFrozen = frozenFor(awayTeam);

  const home = resolveSide(
    homeTeam,
    lineups.home,
    homeFrozen,
    teamCurrentSides.home,
    lockedSides.home,
  );
  const away = resolveSide(
    awayTeam,
    lineups.away,
    awayFrozen,
    teamCurrentSides.away,
    lockedSides.away,
  );

  const rejectedReasonFor = (teamId: string, matchLineup: MatchLineup | null) => {
    if (
      role === "team_manager" &&
      userTeamId === teamId &&
      matchLineup?.status === "draft" &&
      matchLineup.rejectedReason
    ) {
      return matchLineup.rejectedReason;
    }
    return null;
  };

  const cardPropsFor = (
    team: Team | null | undefined,
    matchLineup: MatchLineup | null,
    frozenLineup: FrozenTeamLineup | null,
    side: { view: LineupView; actions: LineupActions },
    teamCurrent: LineupSideData | null,
    index: number,
  ): LineupCardProps => ({
    team,
    view: side.view,
    matchLineup,
    frozenLineup,
    teamCurrent,
    playerById,
    actions: side.actions,
    rejectedReason: team ? rejectedReasonFor(team.id, matchLineup) : null,
    busy: !!team && (busyTeamId === team.id || pendingAction?.teamId === team.id),
    onEdit,
    onSubmit,
    onReview,
    onConfirmDraft,
    onCopyNote,
    runAction,
    index,
  });

  const pitchTeamFor = (
    team: Team | null | undefined,
    matchLineup: MatchLineup | null,
    frozenLineup: FrozenTeamLineup | null,
    sideView: { view: LineupView; actions: LineupActions },
    teamCurrent: LineupSideData | null,
    side: PitchSide,
  ): PitchTeam | null => {
    if (!team || sideView.view === "none") return null;
    const resolved = lineupForView(
      sideView.view,
      matchLineup,
      frozenLineup,
      teamCurrent,
    );
    if (!resolved.lineup?.some(Boolean)) return null;

    const playerData = new Map<string, PitchPlayer>();
    for (const playerId of resolved.lineup) {
      if (!playerId || playerData.has(playerId)) continue;
      const frozenPlayer =
        sideView.view === "frozen" ? frozenLineup?.players[playerId] : undefined;
      const player =
        sideView.view === "frozen" ? frozenPlayer : playerById.get(playerId);
      playerData.set(playerId, player ?? { name: "Unknown player" });
    }

    const formationSlots = resolved.formation
      ? FORMATIONS[resolved.formation]
      : undefined;
    const slots: PitchFormationSlot[] | undefined = formationSlots?.map(
      (slot, index) => ({
        ...slot,
        playerId: resolved.lineup?.[index],
      }),
    );

    return buildPitchTeam({
      side,
      teamId: team.id,
      teamName: team.name,
      color: team.primaryColor,
      formationLabel: resolved.formation ?? "Formation not set",
      slots,
      playersById: playerData,
      logo: team.logo ?? null,
    });
  };

  const homePitch = pitchTeamFor(
    homeTeam,
    lineups.home,
    homeFrozen,
    home,
    teamCurrentSides.home,
    "home",
  );
  const awayPitch = pitchTeamFor(
    awayTeam,
    lineups.away,
    awayFrozen,
    away,
    teamCurrentSides.away,
    "away",
  );

  if (!isUpcoming && !isPlayed) return null;
  if (home.view === "none" && away.view === "none") return null;

  const noteFor = (
    view: LineupView,
    matchLineup: MatchLineup | null,
    frozenLineup: FrozenTeamLineup | null,
  ): string | null => {
    if (view === "match-lineup") return lineupNoteLabel(matchLineup?.status);
    if (view === "frozen") return lineupNoteLabel(frozenLineup?.source);
    if (view === "team-current") return lineupNoteLabel("team-current");
    return null;
  };

  return (
    <>
      <MatchPitch
        home={homePitch}
        away={awayPitch}
        fixtureTitle={exportMeta?.fixtureTitle}
        kickoffText={exportMeta?.kickoffText}
        matchDayText={exportMeta?.matchDayText}
        leagueName={exportMeta?.leagueName}
        homeNote={noteFor(home.view, lineups.home, homeFrozen)}
        awayNote={noteFor(away.view, lineups.away, awayFrozen)}
      />
      <section className="min-w-0 space-y-3">
        <h2 className="text-sm font-black uppercase tracking-widest text-muted-foreground">
          Lineups
        </h2>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <LineupCard
            {...cardPropsFor(
              homeTeam,
              lineups.home,
              homeFrozen,
              home,
              teamCurrentSides.home,
              0,
            )}
          />
          <LineupCard
            {...cardPropsFor(
              awayTeam,
              lineups.away,
              awayFrozen,
              away,
              teamCurrentSides.away,
              1,
            )}
          />
        </div>
      </section>
    </>
  );
}
