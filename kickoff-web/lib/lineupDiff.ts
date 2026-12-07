// lib/lineupDiff.ts
// Pure lineup comparison. Lineups are ordered arrays: slot index i is the
// formation position at index i and the value is the player id in that slot.

export interface LineupSnapshotLike {
  formation?: string | null;
  lineup?: string[] | null;
}

export interface LineupMove {
  name: string;
  from: string;
  to: string;
}

export interface LineupDiff {
  formationChanged: boolean;
  formationFrom?: string;
  formationTo?: string;
  added: string[];
  removed: string[];
  moved: LineupMove[];
  identical: boolean;
}

function normalizedFormation(formation: string | null | undefined): string | null {
  return formation ?? null;
}

function normalizedLineup(lineup: string[] | null | undefined): string[] | null {
  return Array.isArray(lineup) ? lineup : null;
}

function lineupsEqual(
  current: string[] | null,
  proposed: string[] | null,
): boolean {
  if (current === null || proposed === null) return current === proposed;
  if (current.length !== proposed.length) return false;
  return current.every((id, index) => id === proposed[index]);
}

function playerName(
  playerId: string,
  playerNameById: ReadonlyMap<string, string>,
): string {
  const name = playerNameById.get(playerId);
  return name && name.trim() ? name : "Unknown player";
}

function slotLabel(index: number): string {
  return `Slot ${index + 1}`;
}

/**
 * Compare the team's current lineup with the proposed match lineup.
 *
 * Added/removed are set differences by player id. Moved means a player is
 * still selected but occupies a different slot index. Empty slots are ignored.
 */
export function diffLineups(
  current: LineupSnapshotLike,
  proposed: LineupSnapshotLike,
  playerNameById: ReadonlyMap<string, string>,
): LineupDiff {
  const currentFormation = normalizedFormation(current.formation);
  const proposedFormation = normalizedFormation(proposed.formation);
  const formationChanged = currentFormation !== proposedFormation;

  const currentLineup = normalizedLineup(current.lineup);
  const proposedLineup = normalizedLineup(proposed.lineup);
  const identical =
    !formationChanged && lineupsEqual(currentLineup, proposedLineup);

  const currentIds = new Set(
    (currentLineup ?? []).filter((id) => id !== ""),
  );
  const proposedIds = new Set(
    (proposedLineup ?? []).filter((id) => id !== ""),
  );

  const added: string[] = [];
  const addedSeen = new Set<string>();
  (proposedLineup ?? []).forEach((id) => {
    if (id === "" || currentIds.has(id) || addedSeen.has(id)) return;
    addedSeen.add(id);
    added.push(playerName(id, playerNameById));
  });

  const removed: string[] = [];
  const removedSeen = new Set<string>();
  (currentLineup ?? []).forEach((id) => {
    if (id === "" || proposedIds.has(id) || removedSeen.has(id)) return;
    removedSeen.add(id);
    removed.push(playerName(id, playerNameById));
  });

  const currentIndex = new Map<string, number>();
  (currentLineup ?? []).forEach((id, index) => {
    if (id !== "" && !currentIndex.has(id)) currentIndex.set(id, index);
  });

  const moved: LineupMove[] = [];
  const movedSeen = new Set<string>();
  (proposedLineup ?? []).forEach((id, index) => {
    if (id === "" || movedSeen.has(id)) return;
    const fromIndex = currentIndex.get(id);
    if (fromIndex === undefined || fromIndex === index) return;
    movedSeen.add(id);
    moved.push({
      name: playerName(id, playerNameById),
      from: slotLabel(fromIndex),
      to: slotLabel(index),
    });
  });

  return {
    formationChanged,
    ...(formationChanged
      ? {
          formationFrom: currentFormation ?? "",
          formationTo: proposedFormation ?? "",
        }
      : {}),
    added,
    removed,
    moved,
    identical,
  };
}
