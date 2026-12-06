// lib/kickoff.ts
// Pure helpers for match kickoff instants and the lineup lock window.
// No React, no Firebase — testable in isolation.

/**
 * The league's UTC offset.
 *
 * Nigeria (Lagos) is UTC+1 all year round — there is no daylight saving.
 * This is the single source of truth for the offset; when leagues span
 * multiple timezones this should move into per-league settings.
 */
export const LEAGUE_UTC_OFFSET = "+01:00";

const OFFSET_SIGN = LEAGUE_UTC_OFFSET.startsWith("-") ? -1 : 1;
const OFFSET_PARTS = LEAGUE_UTC_OFFSET.slice(1).split(":").map(Number);
const OFFSET_TOTAL_MINUTES =
  OFFSET_SIGN * (OFFSET_PARTS[0] * 60 + OFFSET_PARTS[1]);

interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

interface TimeParts {
  hours: number;
  minutes: number;
}

function parseDateParts(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // Reject calendar overflow such as 2026-02-30 (Date would roll over).
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function parseTimeParts(value: string | null | undefined): TimeParts | null {
  if (value == null || value.trim() === "") {
    return { hours: 0, minutes: 0 };
  }

  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;

  return { hours, minutes };
}

/**
 * Combine a `YYYY-MM-DD` scheduled date and an `HH:mm` time into a UTC
 * instant using the league offset. Returns null when either part is invalid
 * (missing time defaults to midnight).
 */
export function combineKickoff(
  scheduledDate?: string | null,
  time?: string | null,
): Date | null {
  if (!scheduledDate) return null;

  const date = parseDateParts(scheduledDate);
  if (!date) return null;

  const clock = parseTimeParts(time);
  if (!clock) return null;

  const utcMs =
    Date.UTC(date.year, date.month - 1, date.day, clock.hours, clock.minutes) -
    OFFSET_TOTAL_MINUTES * 60 * 1000;
  const result = new Date(utcMs);

  return Number.isNaN(result.getTime()) ? null : result;
}

interface TimestampLike {
  toDate(): Date;
}

export interface KickoffInput {
  kickoffAt?: Date | TimestampLike | string | null;
  scheduledDate?: string | null;
  time?: string | null;
}

function isTimestampLike(value: unknown): value is TimestampLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { toDate?: unknown }).toDate === "function"
  );
}

/**
 * Resolve a match's kickoff instant. Prefers the stored `kickoffAt`
 * (Firestore Timestamp, Date, or ISO string) and falls back to deriving it
 * from `scheduledDate` + `time` for legacy documents.
 */
export function resolveKickoffAt(match: KickoffInput): Date | null {
  const raw = match.kickoffAt;

  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }

  if (typeof raw === "string") {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (isTimestampLike(raw)) {
    const parsed = raw.toDate();
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return combineKickoff(match.scheduledDate, match.time);
}

/** The instant at which lineup edits close: kickoff minus `lockHours`. */
export function lineupLockAt(kickoffAt: Date, lockHours: number): Date {
  const safeHours = Number.isFinite(lockHours) ? Math.max(0, lockHours) : 0;
  return new Date(kickoffAt.getTime() - safeHours * 60 * 60 * 1000);
}

/**
 * Has the lineup lock window closed by `now`?
 *
 * Fails closed when no kickoff instant can be resolved, so legacy matches
 * without `kickoffAt` cannot be edited by team managers.
 */
export function isLineupLocked(
  kickoffAt: Date | null,
  lockHours: number,
  now: Date = new Date(),
): boolean {
  if (!kickoffAt) return true;
  return now.getTime() >= lineupLockAt(kickoffAt, lockHours).getTime();
}
