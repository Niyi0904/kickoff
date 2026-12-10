'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  validateRolloverDetails,
  type RolloverDetails,
  type UnlabelledCount,
} from '@/lib/seasonRollover';
import type { Season, SeasonSummary } from '@/lib/seasons';

interface EndSeasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentSeason: Season | null;
  defaultName: string;
  summary: SeasonSummary | null;
  blockers: UnlabelledCount[];
  loading: boolean;
  onConfirm: (details: RolloverDetails, removeUnplayed: boolean) => void;
}

function todayInLagos(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function collectionLabel(collection: string): string {
  return collection.replace(/_/g, ' ');
}

export function EndSeasonDialog({
  open,
  onOpenChange,
  currentSeason,
  defaultName,
  summary,
  blockers,
  loading,
  onConfirm,
}: EndSeasonDialogProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState(defaultName);
  const [startDate, setStartDate] = useState(todayInLagos());
  const [endDate, setEndDate] = useState('');
  const [removeUnplayed, setRemoveUnplayed] = useState(false);
  const [confirmation, setConfirmation] = useState('');

  const details = useMemo<RolloverDetails>(
    () => ({
      name,
      startDate: startDate || null,
      endDate: endDate || null,
    }),
    [name, startDate, endDate],
  );
  const errors = useMemo(() => validateRolloverDetails(details), [details]);
  const blocked = blockers.length > 0 || !currentSeason;
  const confirmationMatches =
    confirmation.trim() === (currentSeason?.name ?? '').trim();

  const handleNext = () => {
    if (errors.length > 0 || blocked) return;
    setStep(2);
  };

  const handleConfirm = () => {
    if (!confirmationMatches || blocked || loading) return;
    onConfirm(details, removeUnplayed);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {step === 1 ? 'End season & start next' : 'Confirm rollover'}
          </DialogTitle>
          <DialogDescription>
            {step === 1
              ? 'Close the current season, freeze its final table, and make a new empty season current.'
              : 'This cannot be undone. Type the current season name to confirm.'}
          </DialogDescription>
        </DialogHeader>

        {step === 1 && (
          <div className="space-y-4">
            <div className="rounded-xl border bg-secondary/30 p-3 text-sm">
              <p className="font-medium">
                Closing: {currentSeason?.name ?? 'No current season'}
              </p>
              {summary ? (
                <p className="mt-1 text-muted-foreground">
                  {summary.playedMatches} played · {summary.goals} goals
                  {summary.champion
                    ? ` · Champion: ${summary.champion.teamName} (${summary.champion.points} pts)`
                    : ' · No matches played'}
                </p>
              ) : (
                <p className="mt-1 text-muted-foreground">
                  No summary could be computed.
                </p>
              )}
            </div>

            {blocked && (
              <div className="flex gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div className="space-y-2">
                  <p className="font-medium text-destructive">
                    Rollover is blocked
                  </p>
                  {!currentSeason ? (
                    <p className="text-muted-foreground">
                      There is no current season. Run the seasons backfill first.
                    </p>
                  ) : (
                    <>
                      <p className="text-muted-foreground">
                        These records still have no season label. They would be
                        treated as the current season forever, so they must be
                        backfilled first:
                      </p>
                      <ul className="list-disc pl-4 text-muted-foreground">
                        {blockers.map((blocker) => (
                          <li key={blocker.collection}>
                            {collectionLabel(blocker.collection)}: {blocker.count}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="next-season-name">New season name</Label>
              <Input
                id="next-season-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. 2027/28 League"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="next-season-start">Start date</Label>
                <Input
                  id="next-season-start"
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="next-season-end">End date (optional)</Label>
                <Input
                  id="next-season-end"
                  type="date"
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <Checkbox
                checked={removeUnplayed}
                onCheckedChange={(checked) => setRemoveUnplayed(checked === true)}
                className="mt-0.5"
              />
              <span>
                Remove unplayed fixtures from the closed season
                <span className="block text-xs text-muted-foreground">
                  Runs only after the rollover transaction succeeds. Played
                  matches and their records are never touched.
                </span>
              </span>
            </label>

            {errors.length > 0 && (
              <ul className="space-y-1 text-sm text-destructive">
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {step === 2 && currentSeason && (
          <div className="space-y-4">
            <div className="rounded-xl border bg-secondary/30 p-3 text-sm">
              <p>
                <span className="text-muted-foreground">Closing:</span>{' '}
                {currentSeason.name}
              </p>
              <p>
                <span className="text-muted-foreground">New season:</span>{' '}
                {details.name.trim()}
              </p>
              <p>
                <span className="text-muted-foreground">Starts:</span>{' '}
                {details.startDate ?? 'Not set'}
                {details.endDate ? ` · Ends: ${details.endDate}` : ''}
              </p>
              <p>
                <span className="text-muted-foreground">Unplayed fixtures:</span>{' '}
                {removeUnplayed ? 'Remove from closed season' : 'Keep'}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rollover-confirmation">
                Type <span className="font-semibold">{currentSeason.name}</span>{' '}
                to confirm
              </Label>
              <Input
                id="rollover-confirmation"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                placeholder={currentSeason.name}
              />
            </div>
          </div>
        )}

        <DialogFooter>
          {step === 1 ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={loading}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleNext}
                disabled={blocked || errors.length > 0}
              >
                Continue
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep(1)}
                disabled={loading}
              >
                Back
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleConfirm}
                disabled={!confirmationMatches || blocked || loading}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" />
                {loading ? 'Ending season...' : 'End season & start next'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
