import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import {
  buildStandingsRows,
  formatGoalDifference,
  type StandingsRow,
  type StandingsRowView,
  type StandingsZone,
  type StandingsZoneSettings,
} from "@/lib/standingsView";
import type { FormEntry } from "@/lib/teamForm";
import type { NextFixture, PositionMovement as PositionMovementType } from "@/lib/standingsCalc";
import type { StandingsVenue } from "@/lib/standingsCalc";
import { FormIcons } from "./FormIcons";
import { PositionMovement } from "./PositionMovement";
import { NextFixtureCell, type NextFixtureTeam } from "./NextFixtureCell";

const UNKNOWN_TEAM_COLOR = "#52525b";

export interface StandingsTableProps {
  standings: readonly StandingsRow[];
  formByTeam: ReadonlyMap<string, readonly FormEntry[]>;
  zoneSettings: StandingsZoneSettings;
  view: StandingsVenue;
  movementByTeam: ReadonlyMap<string, PositionMovementType | null>;
  nextFixtureByTeam: ReadonlyMap<string, NextFixture | null>;
  teamsById: ReadonlyMap<string, NextFixtureTeam>;
  matchesById: ReadonlyMap<string, { scheduledDate?: string; time?: string }>;
  exportMode?: boolean;
}

function teamName(row: StandingsRowView): string {
  return row.name?.trim() || "Unknown team";
}

function teamInitials(row: StandingsRowView): string {
  return teamName(row).substring(0, 2).toUpperCase();
}

function zoneRowClasses(zone: StandingsZone): string {
  if (zone === "top") return "bg-emerald-500/5";
  if (zone === "bottom") return "bg-destructive/5";
  return "";
}

function zoneBarClasses(zone: StandingsZone): string {
  if (zone === "top") return "bg-emerald-500";
  if (zone === "bottom") return "bg-destructive";
  return "";
}

function zoneCardClasses(zone: StandingsZone): string {
  if (zone === "top") return "border-l-4 border-l-emerald-500 bg-emerald-500/5";
  if (zone === "bottom") return "border-l-4 border-l-destructive bg-destructive/5";
  return "";
}

function TeamCell({ row }: { row: StandingsRowView }) {
  const name = teamName(row);

  return (
    <Link
      href={`/teams/${row.id}`}
      className="flex min-w-0 items-center gap-3 rounded-md transition-colors hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Avatar className="h-8 w-8 shrink-0 rounded-md border border-border">
        <AvatarImage src={row.logo || undefined} />
        <AvatarFallback
          style={{ backgroundColor: row.color || UNKNOWN_TEAM_COLOR }}
          className="text-[10px] font-bold text-white"
        >
          {teamInitials(row)}
        </AvatarFallback>
      </Avatar>
      <span className="truncate text-sm font-bold md:text-[15px]">{name}</span>
    </Link>
  );
}

function MobileStat({
  label,
  value,
  valueClassName,
}: {
  label: string;
  value: number | string;
  valueClassName?: string;
}) {
  return (
    <div className="rounded bg-background/50 p-2 text-center">
      <p className="mb-1 text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <p className={cn("font-bold text-foreground", valueClassName)}>{value}</p>
    </div>
  );
}

function ZoneLegend({
  rows,
  className,
}: {
  rows: readonly StandingsRowView[];
  className?: string;
}) {
  const labels = new Map<Exclude<StandingsZone, null>, string>();

  for (const row of rows) {
    if (!row.zone || labels.has(row.zone)) continue;
    labels.set(
      row.zone,
      row.zoneLabel || (row.zone === "top" ? "Top zone" : "Bottom zone"),
    );
  }

  if (labels.size === 0) return null;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/40 bg-secondary/20 px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground",
        className,
      )}
      aria-label="Standings zones"
    >
      {labels.has("top") && (
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-1 rounded-full bg-emerald-500" />
          {labels.get("top")}
        </span>
      )}
      {labels.has("bottom") && (
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-1 rounded-full bg-destructive" />
          {labels.get("bottom")}
        </span>
      )}
    </div>
  );
}

export function StandingsTable({
  standings,
  formByTeam,
  zoneSettings,
  view,
  movementByTeam,
  nextFixtureByTeam,
  teamsById,
  matchesById,
  exportMode = false,
}: StandingsTableProps) {
  const router = useRouter();
  const showAllColumns = view === "all";
  const rows = buildStandingsRows(
    standings,
    showAllColumns
      ? zoneSettings
      : { topZoneCount: 0, topZoneLabel: "", bottomZoneCount: 0, bottomZoneLabel: "" },
  );
  const viewLabel =
    view === "home"
      ? "Home matches only"
      : view === "away"
        ? "Away matches only"
        : "All matches";

  return (
    <div>
      <div className="border-b border-border/40 px-4 py-2 text-xs font-medium text-muted-foreground">
        {viewLabel}
      </div>
      {!exportMode && (
        <div className="space-y-2 p-4 md:hidden">
          {rows.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No matches played yet. The table will update once results are recorded.
            </p>
          )}
          {rows.map((row) => {
            const entries = formByTeam.get(row.id) ?? [];
            const fixture = nextFixtureByTeam.get(row.id) ?? null;
            const opponent = fixture ? teamsById.get(fixture.opponentId) : null;
            const matchInfo = fixture ? matchesById.get(fixture.matchId) : null;

            return (
              <div
                key={row.id}
                role="link"
                tabIndex={0}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a")) return;
                  router.push(`/teams/${row.id}`);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !(event.target as HTMLElement).closest("a")) {
                    router.push(`/teams/${row.id}`);
                  }
                }}
                className={cn(
                  "min-w-0 cursor-pointer rounded-lg border border-border/30 bg-secondary/30 p-4 transition-colors hover:bg-secondary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  showAllColumns ? zoneCardClasses(row.zone) : "",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center font-display text-sm font-bold text-muted-foreground">
                      {row.position}
                    </span>
                    <Link
                      href={`/teams/${row.id}`}
                      className="flex min-w-0 items-center gap-3 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Avatar className="h-8 w-8 shrink-0 rounded-md border border-border">
                        <AvatarImage src={row.logo || undefined} />
                        <AvatarFallback
                          style={{ backgroundColor: row.color || UNKNOWN_TEAM_COLOR }}
                          className="text-[10px] font-bold text-white"
                        >
                          {teamInitials(row)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">
                          {teamName(row)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {row.played} MP · {row.won}W {row.drawn}D {row.lost}L
                        </p>
                      </div>
                    </Link>
                  </div>
                  <div className="flex items-center gap-2">
                    {showAllColumns && (
                      <PositionMovement
                        movement={movementByTeam.get(row.id)?.movement ?? null}
                        weekLabel={movementByTeam.get(row.id)?.weekLabel}
                      />
                    )}
                    <span className="shrink-0 rounded-full bg-primary/20 px-3 py-1 text-sm font-bold text-primary">
                      {row.pts}
                    </span>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
                  <MobileStat label="GF" value={row.gf} />
                  <MobileStat label="GA" value={row.ga} />
                  <MobileStat
                    label="GD"
                    value={formatGoalDifference(row.gd)}
                    valueClassName={
                      row.gd > 0
                        ? "text-emerald-500"
                        : row.gd < 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }
                  />
                  <MobileStat label="Pts" value={row.pts} />
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    Last 5
                  </span>
                  <FormIcons entries={entries} />
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    Next
                  </span>
                  <NextFixtureCell
                    fixture={fixture}
                    opponent={opponent}
                    hrefBase="/matches"
                    scheduledDate={matchInfo?.scheduledDate}
                    time={matchInfo?.time}
                  />
                </div>

                {showAllColumns && row.zoneLabel && (
                  <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    {row.zoneLabel}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div
        className={cn(
          exportMode ? "overflow-visible" : "hidden md:block overflow-x-auto",
        )}
      >
        <table
          className="w-full min-w-[940px] border-collapse text-left"
          aria-label="League standings"
        >
          <thead>
            <tr className="bg-secondary/50 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              <th className="sticky left-0 z-20 w-14 bg-secondary px-4 py-4 text-center">#</th>
              {showAllColumns && (
                <th className="w-12 px-1 py-4 text-center" aria-label="Position movement" />
              )}
              <th className={cn("sticky z-20 px-4 py-4 bg-secondary", showAllColumns ? "left-[112px]" : "left-14")}>Team</th>
              <th className="px-2 py-4 text-center">MP</th>
              <th className="px-2 py-4 text-center">W</th>
              <th className="px-2 py-4 text-center">D</th>
              <th className="px-2 py-4 text-center">L</th>
              <th className="px-2 py-4 text-center">GF</th>
              <th className="px-2 py-4 text-center">GA</th>
              <th className="px-2 py-4 text-center">GD</th>
              <th className="px-4 py-4 text-center text-primary">Pts</th>
              <th className="px-4 py-4 text-center">Last 5</th>
              <th className="px-4 py-4 text-left">Next</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={showAllColumns ? 13 : 12}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  No matches played yet. The table will update once results are
                  recorded.
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const entries = formByTeam.get(row.id) ?? [];
              const fixture = nextFixtureByTeam.get(row.id) ?? null;
              const opponent = fixture ? teamsById.get(fixture.opponentId) : null;
              const matchInfo = fixture ? matchesById.get(fixture.matchId) : null;

              return (
                <tr
                  key={row.id}
                  tabIndex={0}
                  role="link"
                  aria-label={`View ${teamName(row)} team page`}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest("a")) return;
                    router.push(`/teams/${row.id}`);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !(event.target as HTMLElement).closest("a")) {
                      router.push(`/teams/${row.id}`);
                    }
                  }}
                  className={cn(
                    "group cursor-pointer transition-colors hover:bg-primary/5",
                    showAllColumns ? zoneRowClasses(row.zone) : "",
                  )}
                >
                  <td className="sticky left-0 z-10 relative bg-background px-4 py-4 text-center font-display font-bold text-muted-foreground group-hover:bg-primary/5 group-hover:text-primary">
                    {showAllColumns && row.zone && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute inset-y-0 left-0 w-1",
                          zoneBarClasses(row.zone),
                        )}
                      />
                    )}
                    {row.position}
                  </td>
                  {showAllColumns && (
                    <td className="px-1 py-4 text-center">
                      <PositionMovement
                        movement={movementByTeam.get(row.id)?.movement ?? null}
                        weekLabel={movementByTeam.get(row.id)?.weekLabel}
                      />
                    </td>
                  )}
                  <td className={cn("sticky z-10 bg-background px-4 py-4 group-hover:bg-primary/5", showAllColumns ? "left-[112px]" : "left-14")}>
                    <TeamCell row={row} />
                  </td>
                  <td className="px-2 py-4 text-center text-sm font-semibold">
                    {row.played}
                  </td>
                  <td className="px-2 py-4 text-center text-sm text-muted-foreground">
                    {row.won}
                  </td>
                  <td className="px-2 py-4 text-center text-sm text-muted-foreground">
                    {row.drawn}
                  </td>
                  <td className="px-2 py-4 text-center text-sm text-muted-foreground">
                    {row.lost}
                  </td>
                  <td className="px-2 py-4 text-center text-sm text-muted-foreground">
                    {row.gf}
                  </td>
                  <td className="px-2 py-4 text-center text-sm text-muted-foreground">
                    {row.ga}
                  </td>
                  <td
                    className={cn(
                      "px-2 py-4 text-center font-mono text-sm font-semibold",
                      row.gd > 0
                        ? "text-emerald-500"
                        : row.gd < 0
                          ? "text-destructive"
                          : "text-muted-foreground",
                    )}
                  >
                    {formatGoalDifference(row.gd)}
                  </td>
                  <td className="px-4 py-4 text-center">
                    <span className="rounded-full bg-primary/20 px-2.5 py-1 text-sm font-bold text-primary">
                      {row.pts}
                    </span>
                  </td>
                  <td className="px-4 py-4">
                    <FormIcons entries={entries} />
                  </td>
                  <td className="px-4 py-4">
                    <NextFixtureCell
                      fixture={fixture}
                      opponent={opponent}
                      hrefBase="/matches"
                      scheduledDate={matchInfo?.scheduledDate}
                      time={matchInfo?.time}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showAllColumns && <ZoneLegend rows={rows} />}
    </div>
  );
}
