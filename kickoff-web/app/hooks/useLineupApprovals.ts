"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  getDocs,
  limit as firestoreLimit,
  orderBy,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { useAuthContext } from "@/app/context/AuthContext";
import { db } from "@/lib/firebase";
import { notifyLineupEvent } from "@/lib/notifyLineup";
import type { MatchLineup } from "@/lib/matchLineups";
import { useApproveLineup, useRejectLineup } from "@/app/hooks/useMatchLineups";
import { useCurrentSeasonId } from "@/app/hooks/useSeasons";
import { filterBySeason } from "@/lib/seasonScope";
import { useToast } from "@/app/hooks/use-toast";

const LINEUP_APPROVAL_KEYS = {
  pending: (leagueId: string) => ["match_lineups", "pending", leagueId] as const,
  decisions: (leagueId: string) => ["match_lineups", "decisions", leagueId] as const,
};

export interface PendingLineup extends MatchLineup {
  submittedAt: Date | null;
}

export type RecentLineupDecision =
  | (MatchLineup & { decision: "approved"; decidedAt: Date })
  | (MatchLineup & { decision: "rejected"; decidedAt: Date; reason: string });

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value instanceof Timestamp) return value.toDate();
  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    return value.toDate();
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Something went wrong.";
}

export function usePendingLineups() {
  const { isLeagueManager, leagueId } = useAuthContext();
  const currentSeasonId = useCurrentSeasonId();

  return useQuery({
    queryKey: [...LINEUP_APPROVAL_KEYS.pending(leagueId ?? ""), currentSeasonId ?? "all"],
    queryFn: async (): Promise<PendingLineup[]> => {
      if (!leagueId) throw new Error("League not found.");
      const snapshot = await getDocs(
        query(
          collection(db, "match_lineups"),
          where("leagueId", "==", leagueId),
          where("status", "==", "pending"),
        ),
      );

      const rows = snapshot.docs.map((lineupDoc) => {
        const lineup = lineupDoc.data() as MatchLineup;
        return {
          ...lineup,
          submittedAt: toDate(lineup.submittedAt),
        };
      });
      // The approvals inbox is always for the CURRENT season; archived
      // seasons must not leave stale approvals in the queue.
      return filterBySeason(rows, currentSeasonId, currentSeasonId);
    },
    enabled: isLeagueManager && Boolean(leagueId),
    staleTime: 1000 * 60,
  });
}

export function useRecentLineupDecisions(limit = 10) {
  const { isLeagueManager, leagueId } = useAuthContext();
  const currentSeasonId = useCurrentSeasonId();
  const safeLimit = Math.max(0, Math.floor(limit));

  return useQuery({
    queryKey: [...LINEUP_APPROVAL_KEYS.decisions(leagueId ?? ""), safeLimit, currentSeasonId ?? "all"],
    queryFn: async (): Promise<RecentLineupDecision[]> => {
      if (!leagueId) throw new Error("League not found.");
      if (safeLimit === 0) return [];

      const lineups = collection(db, "match_lineups");
      const [approved, rejected] = await Promise.all([
        getDocs(
          query(
            lineups,
            where("leagueId", "==", leagueId),
            where("status", "==", "confirmed"),
            where("approvedAt", "!=", null),
            orderBy("approvedAt", "desc"),
            firestoreLimit(safeLimit * 2),
          ),
        ),
        getDocs(
          query(
            lineups,
            where("leagueId", "==", leagueId),
            where("status", "==", "draft"),
            where("rejectedAt", "!=", null),
            orderBy("rejectedAt", "desc"),
            firestoreLimit(safeLimit * 2),
          ),
        ),
      ]);

      const decisions: RecentLineupDecision[] = [
        ...approved.docs.flatMap((lineupDoc) => {
          const lineup = lineupDoc.data() as MatchLineup;
          const decidedAt = toDate(lineup.approvedAt);
          return decidedAt ? [{ ...lineup, decision: "approved" as const, decidedAt }] : [];
        }),
        ...rejected.docs.flatMap((lineupDoc) => {
          const lineup = lineupDoc.data() as MatchLineup;
          const decidedAt = toDate(lineup.rejectedAt);
          return decidedAt
            ? [{
                ...lineup,
                decision: "rejected" as const,
                decidedAt,
                reason: typeof lineup.rejectedReason === "string" ? lineup.rejectedReason : "",
              }]
            : [];
        }),
      ];

      return filterBySeason(decisions, currentSeasonId, currentSeasonId)
        .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())
        .slice(0, safeLimit);
    },
    enabled: isLeagueManager && Boolean(leagueId),
    staleTime: 1000 * 60,
  });
}

export function useLineupApprovalActions() {
  const queryClient = useQueryClient();
  const { leagueId } = useAuthContext();
  const approveMutation = useApproveLineup();
  const rejectMutation = useRejectLineup();
  const { toast } = useToast();

  const invalidateApprovalQueries = () => {
    if (!leagueId) return;
    void queryClient.invalidateQueries({
      queryKey: LINEUP_APPROVAL_KEYS.pending(leagueId),
    });
    void queryClient.invalidateQueries({
      queryKey: LINEUP_APPROVAL_KEYS.decisions(leagueId),
    });
  };

  const approve = async (item: MatchLineup): Promise<void> => {
    try {
      await approveMutation.mutateAsync({
        matchId: item.matchId,
        teamId: item.teamId,
      });
      invalidateApprovalQueries();
      toast({ title: "Lineup approved" });
      void notifyLineupEvent("approved", item.matchId, item.teamId).then((sent) => {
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
      throw error;
    }
  };

  const reject = async (item: MatchLineup, reason: string): Promise<void> => {
    try {
      await rejectMutation.mutateAsync({
        matchId: item.matchId,
        teamId: item.teamId,
        reason,
      });
      invalidateApprovalQueries();
      toast({ title: "Lineup rejected" });
      void notifyLineupEvent("rejected", item.matchId, item.teamId).then((sent) => {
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
      throw error;
    }
  };

  return {
    approve,
    reject,
    busy: approveMutation.isPending || rejectMutation.isPending,
  };
}
