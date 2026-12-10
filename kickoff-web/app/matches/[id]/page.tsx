'use client';

import { use, useEffect, useMemo, useRef, useState } from "react";
import { useAppContext } from "@/app/context/AppDataContext";
import { useSeason } from "@/app/context/SeasonContext";
import { recordsInSameSeasonAs } from "@/lib/seasonScope";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import {
  MatchPageView,
  MatchPageLoading,
  MatchPageNotFound,
} from "@/components/matches/MatchPageView";
import type { Team } from "@/app/hooks/useAppData";
import type { LineupSideData } from "@/components/matches/MatchLineupsSection";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FormationEditor } from "@/components/formation/FormationEditor";
import { LateEditNoteDialog } from "@/components/matches/LateEditNoteDialog";
import { LineupApprovalNoteDialog } from "@/components/matches/LineupApprovalNoteDialog";
import { LineupReviewDialog } from "@/components/matches/LineupReviewDialog";
import { useLeagueSettings } from "@/app/hooks/use-leagueSettings";
import {
  useApproveLineup,
  useMatchLineups,
  useRejectLineup,
  useSaveLineupDraft,
  useSubmitLineup,
} from "@/app/hooks/useMatchLineups";
import { useActiveSuspensions } from "@/app/hooks/useSuspensions";
import { useToast } from "@/app/hooks/use-toast";
import { buildTimeline, type TimelineEvent, type UnmatchedAssist } from "@/lib/matchTimeline";
import {
  decideSubmitOutcome,
  seedLineupFromTeam,
  type MatchLineup,
  type TeamLineupSnapshot,
} from "@/lib/matchLineups";
import { buildApprovalRequestNote } from "@/lib/lineupNotes";
import { notifyLineupEvent } from "@/lib/notifyLineup";
import { canEditLineup, lineupEditNeedsNote } from "@/lib/matchLineupPermissions";
import { isLineupLocked, resolveKickoffAt } from "@/lib/kickoff";
import { formatTime12h } from "@/lib/fixtures";
import { resolveFormation } from "@/lib/formation";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Something went wrong.";
}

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
    unscoped,
    teams,
    players,
    loading,
    role,
    teamId,
    user,
  } = useAppContext();
  const { currentSeasonId } = useSeason();
  const { settings } = useLeagueSettings();
  // Look up the match in the unscoped data so a link from another season opens.
  const match = unscoped.matches.find((m) => m.id === id);
  const lineupsState = useMatchLineups(id);
  const saveLineup = useSaveLineupDraft();
  const submitLineup = useSubmitLineup();
  const approveLineup = useApproveLineup();
  const rejectLineup = useRejectLineup();
  const { toast } = useToast();
  const activeSuspensions = useActiveSuspensions(match?.leagueId ?? null);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{
    teamId: string;
    formation: string;
    lineup: string[];
  } | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [busyTeamId, setBusyTeamId] = useState<string | null>(null);
  const [submitTarget, setSubmitTarget] = useState<{
    teamId: string;
    outcome: "confirmed" | "pending";
  } | null>(null);
  const [noteTarget, setNoteTarget] = useState<{
    teamId: string;
    note: string;
  } | null>(null);
  const [reviewTeamId, setReviewTeamId] = useState<string | null>(null);
  const [confirmDraftTeamId, setConfirmDraftTeamId] = useState<string | null>(null);
  const appliedEditParam = useRef(false);
  const appliedReviewParam = useRef(false);
  const submittingRef = useRef(false);
  const confirmingDraftRef = useRef(false);

  const disabledPlayerIds = useMemo(
    () =>
      (activeSuspensions.data ?? [])
        .filter((s) => s.active && s.matchesServed < s.matchesBanned)
        .map((s) => s.playerId),
    [activeSuspensions.data],
  );

  const playerNameById = useMemo(
    () => new Map(players.map((player) => [player.id, player.name])),
    [players],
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
      setEditingTeamId(paramTeamId);
    }
    appliedEditParam.current = true;
  }, [match, role, teamId, locked]);

  // Deep link from an approval note: ?review=<teamId>. Only league managers may
  // open a pending lineup this way; everyone else is ignored.
  useEffect(() => {
    if (appliedReviewParam.current || !match || role === null || lineupsState.isLoading) {
      return;
    }
    const paramTeamId = new URLSearchParams(window.location.search).get("review");
    if (!paramTeamId) {
      appliedReviewParam.current = true;
      return;
    }
    const targetLineup =
      paramTeamId === match.homeTeamId
        ? lineupsState.home
        : paramTeamId === match.awayTeamId
          ? lineupsState.away
          : null;
    if (
      (role === "league_manager" || role === "admin") &&
      targetLineup?.status === "pending"
    ) {
      setReviewTeamId(paramTeamId);
    }
    appliedReviewParam.current = true;
  }, [
    match,
    role,
    lineupsState.isLoading,
    lineupsState.home,
    lineupsState.away,
  ]);

  const timeline = useMemo(() => {
    if (!match) return { events: [] as TimelineEvent[], unmatchedAssists: [] as UnmatchedAssist[] };
    const playerNameById = new Map(players.map((p) => [p.id, p.name]));
    return buildTimeline({
      match,
      goals: unscoped.goals.filter((g) => g.matchId === match.id),
      assists: unscoped.assists.filter((a) => a.matchId === match.id),
      yellows: unscoped.yellowCards.filter((y) => y.matchId === match.id),
      reds: unscoped.redCards.filter((r) => r.matchId === match.id),
      playerName: (playerId: string) => playerNameById.get(playerId),
    });
  }, [match, unscoped, players]);

  const leagueMatches = useMemo(
    () =>
      match
        ? recordsInSameSeasonAs(match, unscoped.matches, currentSeasonId)
        : [],
    [match, unscoped.matches, currentSeasonId],
  );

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

  const matchLineupFor = (targetTeamId: string): MatchLineup | null => {
    if (targetTeamId === match.homeTeamId) return lineupsState.home;
    if (targetTeamId === match.awayTeamId) return lineupsState.away;
    return null;
  };

  const rawTeamLineup = (
    team: Team | null | undefined,
  ): TeamLineupSnapshot | null => {
    if (!team) return null;
    return {
      formation: team.formation ?? null,
      lineup: team.lineup ?? null,
    };
  };

  const buildNoteFor = (targetTeamId: string): string => {
    const team = teams.find((t) => t.id === targetTeamId);
    const dateText = match.scheduledDate
      ? new Date(match.scheduledDate).toLocaleDateString(undefined, {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        })
      : "";
    const timeText = match.time ? formatTime12h(match.time) : "";
    const kickoffText = [dateText, timeText].filter(Boolean).join(" • ");

    return buildApprovalRequestNote({
      teamName: team?.name ?? "Your team",
      homeName: homeTeam?.name ?? "Home team",
      awayName: awayTeam?.name ?? "Away team",
      kickoffText,
      matchUrl: `${window.location.origin}/matches/${match.id}?review=${targetTeamId}`,
    });
  };

  const handleSubmitClick = (targetTeamId: string) => {
    const team = teams.find((t) => t.id === targetTeamId);
    const matchLineup = matchLineupFor(targetTeamId);
    const teamSnapshot = rawTeamLineup(team);
    if (!matchLineup || !teamSnapshot) return;

    setSubmitTarget({
      teamId: targetTeamId,
      outcome: decideSubmitOutcome(matchLineup, teamSnapshot),
    });
  };

  const handleSubmitConfirm = async () => {
    if (!submitTarget) return;
    const { teamId: targetTeamId } = submitTarget;
    submittingRef.current = true;
    setBusyTeamId(targetTeamId);

    try {
      const outcome = await submitLineup.mutateAsync({
        matchId: match.id,
        teamId: targetTeamId,
      });
      setSubmitTarget(null);

      if (outcome === "confirmed") {
        toast({ title: "Lineup confirmed" });
      } else {
        toast({ title: "Submitted for approval" });
        setNoteTarget({ teamId: targetTeamId, note: buildNoteFor(targetTeamId) });
        void notifyLineupEvent("submitted", match.id, targetTeamId).then((sent) => {
          if (!sent) {
            toast({
              title: "Couldn't email the league manager. Please use Copy message instead.",
              variant: "destructive",
            });
          }
        });
      }
    } catch (error) {
      toast({
        title: "Could not submit lineup",
        description: errorMessage(error),
        variant: "destructive",
      });
    } finally {
      submittingRef.current = false;
      setBusyTeamId(null);
    }
  };

  const handleCopyNote = (targetTeamId: string) => {
    setNoteTarget({ teamId: targetTeamId, note: buildNoteFor(targetTeamId) });
  };

  const handleReview = (targetTeamId: string) => {
    setReviewTeamId(targetTeamId);
  };

  const handleApprove = async () => {
    if (!reviewTeamId) return;
    const targetTeamId = reviewTeamId;
    setBusyTeamId(targetTeamId);

    try {
      await approveLineup.mutateAsync({
        matchId: match.id,
        teamId: targetTeamId,
      });
      toast({ title: "Lineup approved" });
      setReviewTeamId(null);
      void notifyLineupEvent("approved", match.id, targetTeamId).then((sent) => {
        if (!sent) {
          toast({
            title: "Approved, but the team manager could not be emailed.",
            variant: "destructive",
          });
        }
      });
    } catch (error) {
      toast({
        title: "Could not approve lineup",
        description: errorMessage(error),
        variant: "destructive",
      });
    } finally {
      setBusyTeamId(null);
    }
  };

  const handleReject = async (reason: string) => {
    if (!reviewTeamId) return;
    const targetTeamId = reviewTeamId;
    setBusyTeamId(targetTeamId);

    try {
      await rejectLineup.mutateAsync({
        matchId: match.id,
        teamId: targetTeamId,
        reason,
      });
      toast({ title: "Lineup rejected" });
      setReviewTeamId(null);
      void notifyLineupEvent("rejected", match.id, targetTeamId).then((sent) => {
        if (!sent) {
          toast({
            title: "Rejected, but the team manager could not be emailed.",
            variant: "destructive",
          });
        }
      });
    } catch (error) {
      toast({
        title: "Could not reject lineup",
        description: errorMessage(error),
        variant: "destructive",
      });
    } finally {
      setBusyTeamId(null);
    }
  };

  const handleConfirmDraftClick = (targetTeamId: string) => {
    setConfirmDraftTeamId(targetTeamId);
  };

  const handleConfirmDraft = async () => {
    if (!confirmDraftTeamId) return;
    const targetTeamId = confirmDraftTeamId;
    confirmingDraftRef.current = true;
    setBusyTeamId(targetTeamId);

    try {
      await approveLineup.mutateAsync({
        matchId: match.id,
        teamId: targetTeamId,
      });
      toast({ title: "Lineup confirmed" });
      setConfirmDraftTeamId(null);
    } catch (error) {
      toast({
        title: "Could not confirm lineup",
        description: errorMessage(error),
        variant: "destructive",
      });
    } finally {
      confirmingDraftRef.current = false;
      setBusyTeamId(null);
    }
  };

  const reviewTeam = reviewTeamId
    ? teams.find((team) => team.id === reviewTeamId)
    : undefined;
  const reviewLineup = reviewTeamId ? matchLineupFor(reviewTeamId) : null;
  const reviewCurrent = reviewTeam ? currentLineupFor(reviewTeam) : null;
  const confirmDraftTeam = confirmDraftTeamId
    ? teams.find((team) => team.id === confirmDraftTeamId)
    : undefined;

  const submitDescription =
    submitTarget?.outcome === "confirmed"
      ? "This matches your current lineup and will be confirmed straight away."
      : "This differs from your current lineup, so it will be sent to the league manager for approval.";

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
        frozenLineups={match.frozenLineups}
        leagueMatches={leagueMatches}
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
          onSubmit: handleSubmitClick,
          onReview: handleReview,
          onConfirmDraft: handleConfirmDraftClick,
          onCopyNote: handleCopyNote,
          busyTeamId,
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

      <ConfirmDialog
        open={submitTarget !== null}
        onOpenChange={(open) => {
          if (!open && submittingRef.current) return;
          if (!open) setSubmitTarget(null);
        }}
        title="Confirm lineup?"
        description={submitDescription}
        confirmLabel="Confirm lineup"
        cancelLabel="Cancel"
        variant="default"
        loading={submitTarget !== null && busyTeamId === submitTarget.teamId}
        onConfirm={() => {
          void handleSubmitConfirm();
        }}
      />

      <ConfirmDialog
        open={confirmDraftTeamId !== null}
        onOpenChange={(open) => {
          if (!open && confirmingDraftRef.current) return;
          if (!open) setConfirmDraftTeamId(null);
        }}
        title="Confirm lineup?"
        description={`This will confirm ${confirmDraftTeam?.name ?? "the team"}'s lineup and make it the team's current lineup.`}
        confirmLabel="Confirm lineup"
        cancelLabel="Cancel"
        variant="default"
        loading={confirmDraftTeamId !== null && busyTeamId === confirmDraftTeamId}
        onConfirm={() => {
          void handleConfirmDraft();
        }}
      />

      <LineupApprovalNoteDialog
        open={noteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setNoteTarget(null);
        }}
        note={noteTarget?.note ?? ""}
      />

      {reviewTeam && reviewLineup && (
        <LineupReviewDialog
          open={reviewTeamId !== null}
          onOpenChange={(open) => {
            if (!open) setReviewTeamId(null);
          }}
          teamName={reviewTeam.name}
          current={reviewCurrent}
          proposed={reviewLineup}
          playerNameById={playerNameById}
          onApprove={handleApprove}
          onReject={handleReject}
          busy={busyTeamId === reviewTeamId}
        />
      )}
    </>
  );
}
