'use client';

import { useSeason } from '@/app/context/SeasonContext';
import { Button } from '@/components/ui/button';

export function ArchivedSeasonBanner() {
  const { selectedSeason, isViewingCurrent, currentSeasonId, setSelectedSeasonId } =
    useSeason();

  if (isViewingCurrent || !selectedSeason) return null;

  return (
    <div className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-amber-200">
        You&apos;re viewing {selectedSeason.name}, an archived season.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0 border-amber-500/40 text-amber-100 hover:bg-amber-500/20 hover:text-amber-50"
        onClick={() => setSelectedSeasonId(currentSeasonId)}
      >
        Go to current season
      </Button>
    </div>
  );
}
