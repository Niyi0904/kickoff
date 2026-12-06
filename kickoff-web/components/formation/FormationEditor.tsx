"use client";

import { useEffect, useMemo, useState } from "react";
import type { Player, Team } from "@/app/hooks/useAppData";
import { SuspendedPill } from "@/components/SuspensionBadge";
import { useAppContext } from "@/app/context/AppDataContext";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sparkles } from "lucide-react";
import {
  autoLineup,
  DEFAULT_FORMATION,
  FORMATIONS,
  FORMATION_NAMES,
  resolveFormation,
  type PositionGroup,
} from "@/lib/formation";

const GROUP_LABELS: Record<PositionGroup, string> = {
  GK: "Goalkeeper",
  DF: "Defender",
  MF: "Midfielder",
  FW: "Forward",
};

interface FormationEditorProps {
  team: Team;
  /** Players used for auto-fill and the slot dropdowns by default. */
  players: Player[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional seed values. When omitted the editor resolves the team default. */
  initialFormation?: string | null;
  initialLineup?: string[] | null;
  /** Optional override for the selectable squad (defaults to `players`). */
  selectablePlayers?: Player[];
  /** Player ids that cannot be selected (e.g. suspended players). */
  disabledPlayerIds?: string[];
  /** Custom save handler. When omitted the editor saves to the team as before. */
  onSave?: (data: { formation: string; lineup: string[] }) => void | Promise<void>;
  /** Controlled saving flag. When omitted the editor tracks its own state. */
  saving?: boolean;
  title?: string;
  description?: string;
}

export function FormationEditor({
  team,
  players,
  open,
  onOpenChange,
  initialFormation,
  initialLineup,
  selectablePlayers,
  disabledPlayerIds,
  onSave,
  saving,
  title = "Edit Formation",
  description = "Choose a shape and assign your squad to the slots. Leave it on auto to derive the XI from player positions.",
}: FormationEditorProps) {
  const { updateTeam } = useAppContext();
  const [formation, setFormation] = useState(DEFAULT_FORMATION);
  const [lineup, setLineup] = useState<string[]>([]);
  const [internalSaving, setInternalSaving] = useState(false);
  const isSaving = saving ?? internalSaving;
  const selectable = selectablePlayers ?? players;
  const disabledSet = useMemo(
    () => new Set(disabledPlayerIds ?? []),
    [disabledPlayerIds],
  );
  const autoFillPlayers = useMemo(
    () => selectable.filter((player) => !disabledSet.has(player.id)),
    [selectable, disabledSet],
  );

  useEffect(() => {
    if (!open) return;
    if (initialFormation !== undefined || initialLineup !== undefined) {
      const seededFormation =
        initialFormation && FORMATIONS[initialFormation] ? initialFormation : DEFAULT_FORMATION;
      const seededLineup =
        initialLineup && initialLineup.length > 0
          ? initialLineup
          : autoLineup(autoFillPlayers, seededFormation);
      setFormation(seededFormation);
      setLineup(seededLineup);
      return;
    }
    const resolved = resolveFormation(team, selectable);
    setFormation(resolved.formation);
    setLineup(resolved.lineup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, team.id]);

  const slots = FORMATIONS[formation] ?? FORMATIONS[DEFAULT_FORMATION];

  const handleFormationChange = (next: string) => {
    setFormation(next);
    setLineup(autoLineup(autoFillPlayers, next));
  };

  const setSlot = (index: number, playerId: string) => {
    setLineup((prev) => {
      const next = [...prev];
      if (playerId) {
        const other = next.indexOf(playerId);
        if (other !== -1 && other !== index) next[other] = next[index];
      }
      next[index] = playerId;
      return next;
    });
  };

  const handleSave = async () => {
    if (onSave) {
      try {
        await onSave({ formation, lineup });
      } catch {
        // Caller is responsible for surfacing the error (e.g. a toast).
      }
      return;
    }
    setInternalSaving(true);
    try {
      await updateTeam(team.id, { formation, lineup });
      onOpenChange(false);
    } finally {
      setInternalSaving(false);
    }
  };

  // Running index per group so slots read "Defender 2", etc.
  const counters: Record<PositionGroup, number> = { GK: 0, DF: 0, MF: 0, FW: 0 };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3">
          <Select value={formation} onValueChange={handleFormationChange}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FORMATION_NAMES.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="secondary"
            className="gap-2"
            onClick={() => setLineup(autoLineup(autoFillPlayers, formation))}
          >
            <Sparkles className="w-4 h-4 text-primary" /> Auto-fill
          </Button>
        </div>

        <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
          {slots.map((slot, index) => {
            counters[slot.group] += 1;
            const value = lineup[index] ?? "";
            return (
              <div key={index} className="flex min-w-0 items-center gap-3">
                <span className="w-24 shrink-0 text-[10px] font-black uppercase tracking-wider text-muted-foreground sm:w-28">
                  {GROUP_LABELS[slot.group]} {counters[slot.group]}
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Select
                    value={value || "unassigned"}
                    onValueChange={(v) => setSlot(index, v === "unassigned" ? "" : v)}
                  >
                    <SelectTrigger className="min-w-0 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned">Unassigned</SelectItem>
                      {selectable.map((p) => {
                        const isDisabled = disabledSet.has(p.id);
                        return (
                          <SelectItem
                            key={p.id}
                            value={p.id}
                            disabled={isDisabled}
                          >
                            <span className="flex items-center gap-2">
                              <span>#{p.number} {p.name}</span>
                              {isDisabled && value !== p.id && (
                                <SuspendedPill className="shrink-0" />
                              )}
                            </span>
                          </SelectItem>
                        );
                      })}
                      {selectable.length === 0 && (
                        <SelectItem value="no-players" disabled>
                          No players available
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  {value && disabledSet.has(value) && (
                    <SuspendedPill className="shrink-0" />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={isSaving}>
            {isSaving ? "Saving..." : "Save Formation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
