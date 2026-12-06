'use client';

import { use, useEffect, useMemo, useRef, useState } from "react";
import { useAppContext } from "@/app/context/AppDataContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import {
  MatchPageView,
  MatchPageLoading,
  MatchPageNotFound,
} from "@/components/matches/MatchPageView";
import type { LineupSideData } from "@/components/matches/MatchLineupsSection";
import { FormationEditor } from "@/components/formation/FormationEditor";
import { LateEditNoteDialog } from "@/components/matches/LateEditNoteDialog";
import { useLeagueSettings } from "@/app/hooks/use-leagueSettings";
import { useMatchLineups, useSaveLineupDraft } from "@/app/hooks/useMatchLineups";
import { useActiveSuspensions } from "@/app/hooks/useSuspensions";
import { buildTimeline, type TimelineEvent, type UnmatchedAssist } from "@/lib/matchTimeline";
import { seedLineupFromTeam } from "@/lib/matchLineups";
import { canEditLineup, lineupEditNeedsNote } from "@/lib/matchLineupPermissions";
import { isLineupLocked, resolveKickoffAt } from "@/lib/kickoff";
import { resolveFormation } from "@/lib/formation";

export default function MatchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  return (
    <ProtectedRoute>
      <MatchDetailContent id={id} />
    </ProtectedRoute>
  );
}

function MatchDetailContent({ id }: { id: string }) {
  const {
    matches,
    teams,
    players,
    goals,
    assists,
    yellowCards,
    redCards,
    loading,
    role,
    teamId,
    user,
  } = useAppContext();
  const { settings } = useLeagueSettings();
  const match = matches.find((m) => m.id === id);
  const lineupsState = useMatchLineups(id);
  const saveLineup = useSaveLineupDraft();
  const activeSuspensions = useActiveSuspensions(match?.leagueId ?? null);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{
    teamId: string;
    formation: string;
    lineup: string[];
  } | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const appliedEditParam = useRef(false);

  const disabledPlayerIds = useMemo(
    () =>
      (activeSuspensions.data ?? [])
        .filter((s) => s.active && s.matchesServed < s.matchesBanned)
        .map((s) => s.playerId),
    [activeSuspensions.data],
  );

  const locked = match
    ? isLineupLocked(resolveKickoffAt(match), settings.lineupLockHours)
    : false;

  // Deep link from the team page: ?editLineup=<teamId>. Ignore it unless the
  // viewer is allowed to edit that team.
  useEffect(() => {
    if (appliedEditParam.current || !match || role === null) return;
    const paramTeamId = new URLSearchParams(window.location.search).get("editLineup");
    if (
      paramTeamId &&
      (paramTeamId === match.homeTeamId || paramTeamId === match.awayTeamId) &&
      canEditLineup({
        role,
        userTeamId: teamId,
        targetTeamId: paramTeamId,
        matchStatus: match.status,
        locked,
      })
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEditingTeamId(paramTeamId);
    }
    appliedEditParam.current = true;
  }, [match, role, teamId, locked]);

  const timeline = useMemo(() => {
    if (!match) return { events: [] as TimelineEvent[], unmatchedAssists: [] as UnmatchedAssist[] };
    const playerNameById = new Map(players.map((p) => [p.id, p.name]));
    return buildTimeline({
      match,
      goals: goals.filter((g) => g.matchId === match.id),
      assists: assists.filter((a) => a.matchId === match.id),
      yellows: yellowCards.filter((y) => y.matchId === match.id),
      reds: redCards.filter((r) => r.matchId === match.id),
      playerName: (playerId: string) => playerNameById.get(playerId),
    });
  }, [match, goals, assists, yellowCards, redCards, players]);

  if (loading) {
    return <MatchPageLoading backHref="/matches" />;
  }

  if (!match) {
    return <MatchPageNotFound backHref="/matches" />;
  }

  const homeTeam = teams.find((t) => t.id === match.homeTeamId);
  const awayTeam = teams.find((t) => t.id === match.awayTeamId);

  const currentLineupFor = (team: typeof homeTeam): LineupSideData | null => {
    if (!team) return null;
    const squad = players.filter((p) => p.teamId === team.id);
    const resolved = resolveFormation(team, squad);
    return resolved.lineup.some(Boolean)
      ? { formation: resolved.formation, lineup: resolved.lineup }
      : null;
  };

  const editingTeam = editingTeamId
    ? teams.find((t) => t.id === editingTeamId)
    : undefined;
  const editingLineup =
    editingTeamId != null
      ? editingTeamId === match.homeTeamId
        ? lineupsState.home
        : lineupsState.away
      : null;
  const seed = editingTeam
    ? seedLineupFromTeam(
        { id: editingTeam.id, formation: editingTeam.formation, lineup: editingTeam.lineup },
        { id: match.id, leagueId: match.leagueId ?? null },
        user?.uid ?? "",
      )
    : null;
  const initialFormation = editingLineup?.formation ?? seed?.formation ?? null;
  const initialLineup = editingLineup?.lineup ?? seed?.lineup ?? null;
  const editorPlayers = editingTeamId
    ? players.filter((p) => p.teamId === editingTeamId)
    : [];

  const persistLineup = async (
    targetTeamId: string,
    formation: string,
    lineup: string[],
    lateEdit?: { note: string },
  ) => {
    await saveLineup.mutateAsync({
      matchId: match.id,
      teamId: targetTeamId,
      formation,
      lineup,
      lateEdit,
    });
    setEditingTeamId(null);
  };

  const handleSaveLineup = async ({
    formation,
    lineup,
  }: {
    formation: string;
    lineup: string[];
  }) => {
    if (!editingTeamId) return;
    if (lineupEditNeedsNote({ role, locked })) {
      setPendingEdit({ teamId: editingTeamId, formation, lineup });
      setNoteOpen(true);
      return;
    }
    try {
      await persistLineup(editingTeamId, formation, lineup);
    } catch {
      // useSaveLineupDraft surfaces the error via toast; keep the dialog open.
    }
  };

  const handleNoteSubmit = async (note: string) => {
    if (!pendingEdit) return;
    try {
      await persistLineup(
        pendingEdit.teamId,
        pendingEdit.formation,
        pendingEdit.lineup,
        { note },
      );
      setNoteOpen(false);
      setPendingEdit(null);
    } catch {
      // Keep the note dialog open so the manager can retry.
    }
  };

  return (
    <>
      <MatchPageView
        match={match}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        venue={settings.leagueVenue}
        leagueName={settings.seasonName}
        backHref="/matches"
        timelineEvents={timeline.events}
        unmatchedAssists={timeline.unmatchedAssists}
        lineupsSection={{
          lineups: { home: lineupsState.home, away: lineupsState.away },
          players,
          viewer: { role, teamId },
          lockedSides: { home: locked, away: locked },
          teamCurrentSides: {
            home: currentLineupFor(homeTeam),
            away: currentLineupFor(awayTeam),
          },
          onEdit: (targetTeamId) => setEditingTeamId(targetTeamId),
        }}
      />

      {editingTeam && (
        <FormationEditor
          team={editingTeam}
          players={editorPlayers}
          selectablePlayers={editorPlayers}
          disabledPlayerIds={disabledPlayerIds}
          open={editingTeamId !== null}
          onOpenChange={(open) => {
            if (!open) setEditingTeamId(null);
          }}
          initialFormation={initialFormation}
          initialLineup={initialLineup}
          onSave={handleSaveLineup}
          saving={saveLineup.isPending}
          title="Edit Match Lineup"
          description="Assign your squad to the slots for this match. This does not change your team's default formation."
        />
      )}

      <LateEditNoteDialog
        open={noteOpen}
        onOpenChange={(open) => {
          setNoteOpen(open);
          if (!open) setPendingEdit(null);
        }}
        onSubmit={handleNoteSubmit}
      />
    </>
  );
}
