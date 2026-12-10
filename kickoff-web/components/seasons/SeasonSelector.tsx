'use client';

import { useSeason } from '@/app/context/SeasonContext';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

function seasonTag(seasonId: string, currentSeasonId: string | null): string {
  return seasonId === currentSeasonId ? 'Current' : 'Archived';
}

export function SeasonSelector() {
  const {
    seasons,
    currentSeasonId,
    selectedSeasonId,
    setSelectedSeasonId,
    loading,
  } = useSeason();

  if (seasons.length === 0) {
    if (!loading) return null;
    return (
      <div
        aria-hidden="true"
        className="mb-4 h-9 w-full animate-pulse rounded-lg border border-border/40 bg-secondary/20"
      />
    );
  }

  if (seasons.length === 1) {
    return (
      <div className="mb-4 flex h-9 items-center gap-2 rounded-lg border border-border/50 bg-secondary/30 px-3 backdrop-blur">
        <span className="truncate text-xs font-semibold text-foreground">
          {seasons[0].name}
        </span>
      </div>
    );
  }

  const selected = seasons.find((season) => season.id === selectedSeasonId);

  return (
    <div className="mb-4">
      <Select
        value={selectedSeasonId ?? seasons[0].id}
        onValueChange={(value) => setSelectedSeasonId(value)}
      >
        <SelectTrigger
          aria-label="Select season"
          className="h-9 w-full border-border/50 bg-secondary/30 text-xs font-semibold backdrop-blur"
        >
          <SelectValue placeholder="Season">{selected?.name ?? 'Season'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {seasons.map((season) => (
            <SelectItem key={season.id} value={season.id}>
              <span className="flex w-full items-center justify-between gap-3">
                <span className="truncate">{season.name}</span>
                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {seasonTag(season.id, currentSeasonId)}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
