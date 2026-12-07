import { isLineupLocked, lineupLockAt } from "./kickoff.ts";

export function sortPendingByKickoff<
  T extends { kickoffAt?: Date | null; submittedAt?: Date | null },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const kickoffA = a.kickoffAt?.getTime();
    const kickoffB = b.kickoffAt?.getTime();

    if (kickoffA === undefined && kickoffB !== undefined) return 1;
    if (kickoffA !== undefined && kickoffB === undefined) return -1;
    if (kickoffA !== undefined && kickoffB !== undefined && kickoffA !== kickoffB) {
      return kickoffA - kickoffB;
    }

    const submittedA = a.submittedAt?.getTime();
    const submittedB = b.submittedAt?.getTime();
    if (submittedA === undefined && submittedB !== undefined) return 1;
    if (submittedA !== undefined && submittedB === undefined) return -1;
    return (submittedA ?? 0) - (submittedB ?? 0);
  });
}

export interface LockCountdown {
  label: string;
  urgent: boolean;
  locked: boolean;
}

export function describeLockCountdown(
  kickoffAt: Date | null,
  now: Date,
  lockHours: number,
): LockCountdown {
  if (!kickoffAt) {
    return { label: "No kickoff time", urgent: false, locked: false };
  }

  if (isLineupLocked(kickoffAt, lockHours, now)) {
    return { label: "Locked", urgent: true, locked: true };
  }

  const remainingMs = lineupLockAt(kickoffAt, lockHours).getTime() - now.getTime();
  const remainingMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(remainingMinutes / (24 * 60));
  const hours = Math.floor((remainingMinutes % (24 * 60)) / 60);
  const minutes = remainingMinutes % 60;
  const units: string[] = [];

  if (days > 0) units.push(`${days}d`);
  if (hours > 0) units.push(`${hours}h`);
  if (minutes > 0) units.push(`${minutes}m`);

  return {
    label: `Locks in ${units.slice(0, 2).join(" ")}`,
    urgent: remainingMs < 6 * 60 * 60 * 1000,
    locked: false,
  };
}
