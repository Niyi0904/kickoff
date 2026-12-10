'use client';

import { usePublicSeason } from '@/app/hooks/usePublicSeasons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

function seasonTag(seasonId: string, currentSeasonId: string | null): string {
  return seasonId === currentSeasonId ? 'Current' : 'Archived';
}

export function PublicSeasonSelector({ className }: { className?: string }) {
  const {
    seasons,
    currentSeasonId,
    selectedSeasonId,
    setSelectedSeasonId,
    loading,
  } = usePublicSeason();

  if (seasons.length === 0) {
    if (!loading) return null;
    return (
      <div
        aria-hidden="true"
        className={cn(
          'h-10 w-full animate-pulse rounded-md border border-white/15 bg-white/10',
          className,
        )}
      />
    );
  }

  const archived = selectedSeasonId !== currentSeasonId;

  if (seasons.length === 1) {
    return (
      <div className={cn('flex min-w-0 flex-wrap items-center gap-2', className)}>
        <span className="flex h-10 min-w-0 items-center rounded-md border border-white/15 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur">
          <span className="truncate">{seasons[0].name}</span>
        </span>
        {archived && <ArchivedBadge />}
      </div>
    );
  }

  const selected = seasons.find((season) => season.id === selectedSeasonId);

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <Select
        value={selectedSeasonId ?? seasons[0].id}
        onValueChange={(value) => setSelectedSeasonId(value)}
      >
        <SelectTrigger
          aria-label="Select season"
          className="h-10 min-w-0 flex-1 border-white/15 bg-white/10 text-xs font-bold text-white backdrop-blur"
        >
          <SelectValue placeholder="Season">
            {selected?.name ?? 'Season'}
          </SelectValue>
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
      {archived && <ArchivedBadge />}
    </div>
  );
}

function ArchivedBadge() {
  return (
    <span className="shrink-0 rounded-md border border-amber-400/40 bg-amber-400/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-200">
      Archived season
    </span>
  );
}
