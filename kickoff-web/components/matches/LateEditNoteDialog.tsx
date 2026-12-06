'use client';

import { useState } from "react";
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

const MIN_NOTE_LENGTH = 5;

interface LateEditNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (note: string) => void | Promise<void>;
}

export function LateEditNoteDialog({
  open,
  onOpenChange,
  onSubmit,
}: LateEditNoteDialogProps) {
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const trimmed = note.trim();
  const isValid = trimmed.length >= MIN_NOTE_LENGTH;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setNote("");
      setSubmitting(false);
    }
    onOpenChange(next);
  };

  const handleContinue = async () => {
    if (!isValid || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(trimmed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Lineup change note</DialogTitle>
          <DialogDescription>
            Add a note for this lineup edit after the lock.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label
            htmlFor="late-edit-note"
            className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Note
          </Label>
          <Textarea
            id="late-edit-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={4}
            maxLength={500}
            className="bg-background border-border focus:border-primary"
          />
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => handleOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button onClick={handleContinue} disabled={!isValid || submitting}>
            {submitting ? "Saving..." : "Continue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
