'use client';

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/utils";
import {
  diffLineups,
  type LineupDiff,
  type LineupSnapshotLike,
} from "@/lib/lineupDiff";

const MIN_REASON_LENGTH = 5;

interface LineupReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teamName: string;
  current: LineupSnapshotLike | null;
  proposed: LineupSnapshotLike;
  playerNameById: ReadonlyMap<string, string>;
  onApprove: () => void | Promise<void>;
  onReject: (reason: string) => void | Promise<void>;
  busy: boolean;
}

interface LineupColumnProps {
  title: string;
  snapshot: LineupSnapshotLike | null;
  playerNameById: ReadonlyMap<string, string>;
}

function LineupColumn({ title, snapshot, playerNameById }: LineupColumnProps) {
  const formation = snapshot?.formation?.trim() || "Formation not set";
  const lineup = snapshot?.lineup ?? [];

  return (
    <div className="min-w-0 rounded-lg border border-border/60 bg-secondary/20 p-3">
      <h4 className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
        {title}
      </h4>
      <p className="mt-1 text-sm font-bold">{formation}</p>
      {lineup.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No lineup set.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {lineup.map((playerId, slotIndex) => {
            const name = playerId
              ? playerNameById.get(playerId) ?? "Unknown player"
              : "Empty slot";
            return (
              <li
                key={`${playerId}-${slotIndex}`}
                className={cn(
                  "flex min-w-0 items-center gap-2 text-sm",
                  !playerId && "text-muted-foreground",
                )}
              >
                <span className="w-10 shrink-0 text-right text-[10px] font-bold tabular-nums text-muted-foreground">
                  {slotIndex + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{name}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ChangesSummary({ diff }: { diff: LineupDiff }) {
  if (diff.identical) {
    return <p className="text-sm text-muted-foreground">No changes.</p>;
  }

  return (
    <ul className="space-y-1 text-sm">
      {diff.formationChanged && (
        <li>
          <span className="font-semibold">Formation:</span>{" "}
          {diff.formationFrom || "Not set"} → {diff.formationTo || "Not set"}
        </li>
      )}
      {diff.added.length > 0 && (
        <li>
          <span className="font-semibold">Added:</span> {diff.added.join(", ")}
        </li>
      )}
      {diff.removed.length > 0 && (
        <li>
          <span className="font-semibold">Removed:</span> {diff.removed.join(", ")}
        </li>
      )}
      {diff.moved.length > 0 && (
        <li>
          <span className="font-semibold">Moved:</span>{" "}
          {diff.moved
            .map((move) => `${move.name} (${move.from} → ${move.to})`)
            .join(", ")}
        </li>
      )}
    </ul>
  );
}

export function LineupReviewDialog({
  open,
  onOpenChange,
  teamName,
  current,
  proposed,
  playerNameById,
  onApprove,
  onReject,
  busy,
}: LineupReviewDialogProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const diff = diffLineups(current ?? {}, proposed, playerNameById);
  const trimmedReason = reason.trim();
  const canReject = trimmedReason.length >= MIN_REASON_LENGTH;

  const handleOpenChange = (next: boolean) => {
    if (!next && busy) return;
    if (!next) {
      setConfirmOpen(false);
      setRejecting(false);
      setReason("");
    }
    onOpenChange(next);
  };

  const handleApprove = () => {
    setConfirmOpen(false);
    void Promise.resolve()
      .then(onApprove)
      .catch(() => {
        // The page surfaces the mutation error in a toast.
      });
  };

  const handleReject = () => {
    if (!canReject || busy) return;
    void Promise.resolve()
      .then(() => onReject(trimmedReason))
      .catch(() => {
        // The page surfaces the mutation error in a toast.
      });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review {teamName}&apos;s lineup</DialogTitle>
            <DialogDescription>
              Compare the submitted lineup with the team&apos;s current lineup.
            </DialogDescription>
          </DialogHeader>

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <LineupColumn
              title="Current lineup"
              snapshot={current}
              playerNameById={playerNameById}
            />
            <LineupColumn
              title="Proposed lineup"
              snapshot={proposed}
              playerNameById={playerNameById}
            />
          </div>

          <div className="rounded-lg border border-border/60 bg-background/40 p-3">
            <h4 className="mb-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              Changes
            </h4>
            <ChangesSummary diff={diff} />
          </div>

          {rejecting && (
            <div className="space-y-2">
              <Label
                htmlFor="lineup-reject-reason"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Reason
              </Label>
              <Textarea
                id="lineup-reject-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                maxLength={500}
                className="bg-background"
                autoFocus
              />
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                  Minimum {MIN_REASON_LENGTH} characters
                </span>
                <span
                  className={cn(
                    "tabular-nums",
                    canReject ? "text-muted-foreground" : "text-destructive",
                  )}
                >
                  {trimmedReason.length}/{MIN_REASON_LENGTH}
                </span>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>

            {rejecting ? (
              <Button
                variant="destructive"
                onClick={handleReject}
                disabled={!canReject || busy}
              >
                {busy && <RefreshCw className="h-4 w-4 animate-spin" />}
                Reject lineup
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => setRejecting(true)}
                  disabled={busy}
                >
                  Reject
                </Button>
                <Button onClick={() => setConfirmOpen(true)} disabled={busy}>
                  {busy && <RefreshCw className="h-4 w-4 animate-spin" />}
                  Approve
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Approve this lineup?"
        description={`It will also become ${teamName}'s current lineup.`}
        confirmLabel="Approve"
        cancelLabel="Cancel"
        variant="default"
        loading={busy}
        onConfirm={handleApprove}
      />
    </>
  );
}
