'use client';

import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { CalendarRange, Loader2, ShieldAlert } from 'lucide-react';
import { useAuthContext } from '@/app/context/AuthContext';
import { useDataContext } from '@/app/context/DataContext';
import { useSeason } from '@/app/context/SeasonContext';
import { useLeagueSettings } from '@/app/hooks/use-leagueSettings';
import {
  useSeasonRollover,
  useSeasonRolloverPreflight,
} from '@/app/hooks/useSeasonRollover';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { EndSeasonDialog } from '@/components/seasons/EndSeasonDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  buildSeasonSummary,
  defaultNextSeasonName,
  type RolloverDetails,
} from '@/lib/seasonRollover';
import type { Season } from '@/lib/seasons';

export default function SeasonsPage() {
  return (
    <ProtectedRoute>
      <SeasonsContent />
    </ProtectedRoute>
  );
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(`${value}T00:00:00+01:00`));
}

function SeasonsContent() {
  const { isLeagueManager } = useAuthContext();
  const { teams, unscoped, loading } = useDataContext();
  const { settings } = useLeagueSettings();
  const { seasons, currentSeasonId, setSelectedSeasonId } = useSeason();
  const preflight = useSeasonRolloverPreflight(isLeagueManager);
  const rollover = useSeasonRollover();
  const [dialogOpen, setDialogOpen] = useState(false);

  const currentSeason =
    seasons.find((season) => season.id === currentSeasonId) ?? null;

  const defaultName = useMemo(
    () =>
      defaultNextSeasonName(
        currentSeason?.name ?? settings.seasonName ?? '',
        seasons.map((season) => season.name),
      ),
    [currentSeason?.name, settings.seasonName, seasons],
  );

  const summary = useMemo(() => {
    if (!currentSeason) return null;
    return buildSeasonSummary({
      seasonId: currentSeason.id,
      matches: unscoped.matches,
      teamIds: teams.map((team) => team.id),
      teamNames: new Map(teams.map((team) => [team.id, team.name])),
      points: {
        win: settings.pointsWin,
        draw: settings.pointsDraw,
        loss: settings.pointsLoss,
      },
    });
  }, [currentSeason, unscoped.matches, teams, settings]);

  const blockers = preflight.data?.blockers ?? [];

  const handleConfirm = async (
    details: RolloverDetails,
    removeUnplayed: boolean,
  ) => {
    if (!currentSeason) return;
    try {
      const result = await rollover.mutateAsync({
        currentSeason,
        nextSeason: details,
        summary:
          summary ??
          buildSeasonSummary({
            seasonId: currentSeason.id,
            matches: unscoped.matches,
            teamIds: teams.map((team) => team.id),
            teamNames: new Map(teams.map((team) => [team.id, team.name])),
            points: {
              win: settings.pointsWin,
              draw: settings.pointsDraw,
              loss: settings.pointsLoss,
            },
          }),
        removeUnplayedFixtures: removeUnplayed,
      });
      setSelectedSeasonId(result.newSeasonId);
      setDialogOpen(false);
    } catch {
      // The mutation surfaces a toast; keep the dialog open for a retry.
    }
  };

  if (!isLeagueManager) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="rounded-2xl border bg-card p-10 text-center">
          <ShieldAlert className="mx-auto mb-4 h-10 w-10 text-destructive" />
          <p className="font-bold text-foreground">League manager access required.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-20">
      <motion.header
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-foreground lg:text-4xl">
            <CalendarRange className="h-7 w-7 text-primary" />
            Seasons
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            End the current season and start a fresh, empty one.
          </p>
        </div>
        <Button
          onClick={() => setDialogOpen(true)}
          disabled={!currentSeason || preflight.isLoading || loading}
        >
          End season & start next
        </Button>
      </motion.header>

      {preflight.isLoading ? (
        <div className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Checking season labels…
        </div>
      ) : preflight.isError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not check season labels. Reload before ending the season.
        </div>
      ) : blockers.length > 0 ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">
            Rollover is blocked by unlabelled records
          </p>
          <p className="mt-1 text-muted-foreground">
            Run the seasons backfill before ending the season:{' '}
            {blockers
              .map((blocker) => `${blocker.collection} (${blocker.count})`)
              .join(', ')}
            .
          </p>
        </div>
      ) : null}

      {!currentSeason && !preflight.isLoading && (
        <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          No current season found. Create one with the seasons backfill script
          before using rollover.
        </div>
      )}

      {currentSeason && summary && (
        <section className="rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{currentSeason.name}</h2>
              <p className="text-sm text-muted-foreground">
                {formatDate(currentSeason.startDate)} —{' '}
                {formatDate(currentSeason.endDate)}
              </p>
            </div>
            <Badge>Current season</Badge>
          </div>
          <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <p className="text-muted-foreground">Played</p>
              <p className="text-xl font-semibold">{summary.playedMatches}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Goals</p>
              <p className="text-xl font-semibold">{summary.goals}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Champion</p>
              <p className="text-xl font-semibold">
                {summary.champion ? summary.champion.teamName : 'Not decided'}
              </p>
            </div>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Season history</h2>
        {seasons.length === 0 ? (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            No seasons yet.
          </p>
        ) : (
          seasons.map((season) => (
            <SeasonRow
              key={season.id}
              season={season}
              isCurrent={season.id === currentSeasonId}
            />
          ))
        )}
      </section>

      {dialogOpen && (
        <EndSeasonDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          currentSeason={currentSeason}
          defaultName={defaultName}
          summary={summary}
          blockers={blockers}
          loading={rollover.isPending}
          onConfirm={handleConfirm}
        />
      )}
    </div>
  );
}

function SeasonRow({ season, isCurrent }: { season: Season; isCurrent: boolean }) {
  return (
    <article className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">{season.name}</p>
          <p className="text-sm text-muted-foreground">
            {formatDate(season.startDate)} — {formatDate(season.endDate)}
          </p>
          {season.summary?.champion && (
            <p className="mt-1 text-sm text-muted-foreground">
              Champion: {season.summary.champion.teamName} ·{' '}
              {season.summary.champion.points} pts ·{' '}
              {season.summary.playedMatches} played
            </p>
          )}
        </div>
        <Badge variant={isCurrent ? 'default' : 'secondary'}>
          {isCurrent ? 'Current' : 'Archived'}
        </Badge>
      </div>
    </article>
  );
}
