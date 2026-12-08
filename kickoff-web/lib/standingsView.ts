import type { FormEntry } from "./teamForm";

export interface StandingsRow {
  id: string;
  name: string;
  logo?: string | null;
  color: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  pts: number;
}

export type StandingsZone = "top" | "bottom" | null;

export interface StandingsZoneSettings {
  topZoneCount: number;
  topZoneLabel: string;
  bottomZoneCount: number;
  bottomZoneLabel: string;
}

export interface StandingsRowView extends StandingsRow {
  position: number;
  zone: StandingsZone;
  zoneLabel: string | null;
}

export const MAX_ZONE_COUNT = 10;
export const MAX_ZONE_LABEL_LENGTH = 24;

export function sanitizeZoneCount(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(MAX_ZONE_COUNT, Math.max(0, Math.floor(numeric)));
}

export function sanitizeZoneLabel(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, MAX_ZONE_LABEL_LENGTH);
}

export function getStandingsZone(
  position: number,
  totalRows: number,
  settings: Pick<StandingsZoneSettings, "topZoneCount" | "bottomZoneCount">,
): StandingsZone {
  const total = Math.max(0, Math.floor(totalRows));
  const rowPosition = Math.floor(position);
  if (!Number.isFinite(rowPosition) || total === 0) return null;
  if (rowPosition < 1 || rowPosition > total) return null;

  const topCount = Math.min(sanitizeZoneCount(settings.topZoneCount), total);
  const bottomCount = Math.min(
    sanitizeZoneCount(settings.bottomZoneCount),
    total,
  );

  if (rowPosition <= topCount) return "top";
  if (bottomCount > 0 && rowPosition > total - bottomCount) return "bottom";
  return null;
}

export function getStandingsZoneInfo(
  position: number,
  totalRows: number,
  settings: StandingsZoneSettings,
): { zone: StandingsZone; label: string | null } {
  const zone = getStandingsZone(position, totalRows, settings);
  if (zone === "top") {
    return {
      zone,
      label: sanitizeZoneLabel(settings.topZoneLabel, "Champion"),
    };
  }
  if (zone === "bottom") {
    return {
      zone,
      label: sanitizeZoneLabel(settings.bottomZoneLabel, "Relegation"),
    };
  }
  return { zone, label: null };
}

export function buildStandingsRows(
  rows: readonly StandingsRow[],
  settings: StandingsZoneSettings,
): StandingsRowView[] {
  return rows.map((row, index) => {
    const position = index + 1;
    const { zone, label } = getStandingsZoneInfo(
      position,
      rows.length,
      settings,
    );
    return { ...row, position, zone, zoneLabel: label };
  });
}

export function formatGoalDifference(gd: number): string {
  const value = Number.isFinite(gd) ? Math.trunc(gd) : 0;
  return value > 0 ? `+${value}` : String(value);
}

export function buildFormSlots(
  entries: readonly FormEntry[],
  limit = 5,
): (FormEntry | null)[] {
  const safeLimit = Number.isFinite(limit) && limit > 0
    ? Math.floor(limit)
    : 0;
  if (safeLimit === 0) return [];

  const slots: (FormEntry | null)[] = Array.from(
    { length: safeLimit },
    () => null,
  );
  const latest = entries.slice(-safeLimit);

  latest.forEach((entry, index) => {
    slots[safeLimit - latest.length + index] = entry;
  });

  return slots;
}

export const getRowZone = getStandingsZone;
