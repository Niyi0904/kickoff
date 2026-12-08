'use client';

import { motion } from "framer-motion";
import { Download } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAppContext } from "@/app/context/AppDataContext";
import { useLeagueSettings } from "@/app/hooks/use-leagueSettings";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { Button } from "@/components/ui/button";
import { StandingsTable } from "@/components/standings/StandingsTable";
import { useMemo, useRef, useState } from "react";
import { exportNodeToPngDataUrl } from "@/lib/client/exportImage";
import { cn } from "@/lib/utils";
import {
  sanitizeZoneCount,
  sanitizeZoneLabel,
  type StandingsZoneSettings,
} from "@/lib/standingsView";
import {
  getLatestForm,
  toMatchLite,
  type FormEntry,
} from "@/lib/teamForm";
import {
  computePositionMovement,
  computeStandingsTable,
  getNextFixture,
  type StandingsVenue,
} from "@/lib/standingsCalc";
import type { NextFixtureTeam } from "@/components/standings/NextFixtureCell";

export default function StandingsPage() {
  return (
    <ProtectedRoute>
      <StandingsContent />
    </ProtectedRoute>
  );
}

function StandingsContent() {
  const { teams, matches } = useAppContext();
  const { settings } = useLeagueSettings();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const requestedView = searchParams.get("view");
  const view: StandingsVenue =
    requestedView === "home" || requestedView === "away"
      ? requestedView
      : "all";
  const exportRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);

  const matchLites = useMemo(() => matches.map(toMatchLite), [matches]);

  const points = useMemo(
    () => ({
      win: settings.pointsWin,
      draw: settings.pointsDraw,
      loss: settings.pointsLoss,
    }),
    [settings.pointsWin, settings.pointsDraw, settings.pointsLoss],
  );

  const teamIds = useMemo(
    () => teams.map((team) => team.id),
    [teams],
  );

  const calcByView = useMemo(
    () => ({
      all: computeStandingsTable({
        teamIds,
        matches: matchLites,
        points,
        venue: "all",
      }),
      home: computeStandingsTable({
        teamIds,
        matches: matchLites,
        points,
        venue: "home",
      }),
      away: computeStandingsTable({
        teamIds,
        matches: matchLites,
        points,
        venue: "away",
      }),
    }),
    [teamIds, matchLites, points],
  );

  const teamById = useMemo(
    () => new Map(teams.map((team) => [team.id, team])),
    [teams],
  );

  const selectedStandings = useMemo(
    () =>
      calcByView[view].map((row) => {
        const team = teamById.get(row.teamId);
        return {
          id: row.teamId,
          name: team?.name ?? "Unknown team",
          logo: team?.logo ?? null,
          color: team?.primaryColor ?? "#52525b",
          played: row.played,
          won: row.wins,
          drawn: row.draws,
          lost: row.losses,
          gf: row.goalsFor,
          ga: row.goalsAgainst,
          gd: row.goalDifference,
          pts: row.points,
        };
      }),
    [calcByView, view, teamById],
  );

  const formByTeam = useMemo(() => {
    const table = new Map<string, FormEntry[]>();
    for (const team of teams) {
      table.set(
        team.id,
        getLatestForm({
          teamId: team.id,
          allMatches: matchLites,
          venue: view,
        }),
      );
    }
    return table;
  }, [teams, matchLites, view]);

  const movementByTeam = useMemo(() => {
    const movement = computePositionMovement({
      teamIds,
      matches: matchLites,
      points,
    });
    return new Map(teamIds.map((teamId) => [teamId, movement[teamId] ?? null]));
  }, [teamIds, matchLites, points]);

  const nextFixtureByTeam = useMemo(
    () =>
      new Map(
        teamIds.map((teamId) => [
          teamId,
          getNextFixture({ teamId, matches: matchLites }),
        ]),
      ),
    [teamIds, matchLites],
  );

  const teamsById = useMemo(
    () =>
      new Map<string, NextFixtureTeam>(
        teams.map((team) => [
          team.id,
          {
            id: team.id,
            name: team.name,
            abbreviation: team.abbreviation,
            logo: team.logo,
            primaryColor: team.primaryColor,
          },
        ]),
      ),
    [teams],
  );

  const matchesById = useMemo(
    () =>
      new Map(
        matches.map((match) => [
          match.id,
          { scheduledDate: match.scheduledDate, time: match.time },
        ]),
      ),
    [matches],
  );

  const setView = (nextView: StandingsVenue) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextView === "all") params.delete("view");
    else params.set("view", nextView);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const zoneSettings: StandingsZoneSettings = useMemo(
    () => ({
      topZoneCount: sanitizeZoneCount(settings.standingsTopZoneCount),
      topZoneLabel: sanitizeZoneLabel(
        settings.standingsTopZoneLabel,
        "Champion",
      ),
      bottomZoneCount: sanitizeZoneCount(settings.standingsBottomZoneCount),
      bottomZoneLabel: sanitizeZoneLabel(
        settings.standingsBottomZoneLabel,
        "Relegation",
      ),
    }),
    [settings],
  );

  const downloadStandings = async () => {
    if (!exportRef.current || exporting) return;

    const appBg = getComputedStyle(document.body).backgroundColor;
    setExporting(true);

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    try {
      const dataUrl = await exportNodeToPngDataUrl(exportRef.current, {
        scale: 2,
        backgroundColor: appBg,
      });

      const link = document.createElement('a');
      link.download = `Standings-Table.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error("Full export failed", err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-8">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-3xl lg:text-4xl font-bold text-foreground">Standings</h1>
          <p className="text-muted-foreground mt-1">Season ranking and performance</p>
        </div>

        <Button
          variant="outline"
          onClick={downloadStandings}
          disabled={exporting}
          className="gap-2"
        >
          <Download className="w-4 h-4" /> Download UI
        </Button>
      </motion.div>

      {!exporting && (
        <div className="border-b-0 p-0">
          <div className="grid w-full grid-cols-3 rounded-lg bg-secondary/60 p-1 md:w-[360px]" role="group" aria-label="Standings view">
            {(["all", "home", "away"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setView(option)}
                className={cn(
                  "rounded-md px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors",
                  view === option
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                aria-pressed={view === option}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      )}

      <div
        ref={exportRef}
        className={cn(
          "glass-card rounded-2xl overflow-hidden border border-border/50 shadow-xl min-w-0",
          exporting && "fixed left-[-10000px] top-0 w-[1500px] max-w-none",
        )}
      >
        <StandingsTable
          standings={selectedStandings}
          formByTeam={formByTeam}
          zoneSettings={zoneSettings}
          view={view}
          movementByTeam={movementByTeam}
          nextFixtureByTeam={nextFixtureByTeam}
          teamsById={teamsById}
          matchesById={matchesById}
          exportMode={exporting}
        />
      </div>
    </div>
  );
}
