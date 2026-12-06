/**
 * Pure match-event timeline builder.
 * No React, no Firebase imports — portable to the mobile app.
 */

export type TimelineEventType = "goal" | "yellow" | "red";

export interface TimelineEvent {
  id: string;
  type: TimelineEventType;
  side: "home" | "away";
  minute: number | null;
  playerName: string;
  assistName?: string;
}

export interface UnmatchedAssist {
  id: string;
  side: "home" | "away";
  playerName: string;
  minute: number | null;
}

/** Structural shape of the match that buildTimeline needs. */
export interface TimelineSourceMatch {
  id?: string;
  homeTeamId: string;
  awayTeamId: string;
}

/** Structural shape of an event record (goal / assist / yellow / red). */
export interface TimelineSourceEvent {
  id: string;
  playerId?: string;
  teamId?: string;
  minute?: number | null;
  timestamp?: { seconds?: number } | number | null;
}

export type PlayerNameLookup = (playerId: string) => string | undefined;

export interface BuildTimelineArgs {
  match: TimelineSourceMatch;
  goals: TimelineSourceEvent[];
  assists: TimelineSourceEvent[];
  yellows: TimelineSourceEvent[];
  reds: TimelineSourceEvent[];
  /** Player id → display name. Return undefined for unknown ids. */
  playerName: PlayerNameLookup;
}

export interface BuildTimelineResult {
  events: TimelineEvent[];
  unmatchedAssists: UnmatchedAssist[];
}

const UNKNOWN_PLAYER = "Unknown player";
const EVENT_COLLECTIONS = ["goals", "assists", "yellow_cards", "red_cards"] as const;

function sideOf(
  teamId: string | undefined,
  homeTeamId: string,
  awayTeamId: string,
): "home" | "away" | null {
  if (teamId === homeTeamId) return "home";
  if (teamId === awayTeamId) return "away";
  return null;
}

function toTimestampMs(timestamp: TimelineSourceEvent["timestamp"]): number {
  if (typeof timestamp === "number") return timestamp;
  if (timestamp && typeof timestamp === "object" && typeof timestamp.seconds === "number") {
    return timestamp.seconds * 1000;
  }
  return 0;
}

export function buildTimeline({
  match,
  goals,
  assists,
  yellows,
  reds,
  playerName,
}: BuildTimelineArgs): BuildTimelineResult {
  const { homeTeamId, awayTeamId } = match;

  const nameFor = (playerId: string | undefined): string => {
    if (!playerId) return UNKNOWN_PLAYER;
    return playerName(playerId) ?? UNKNOWN_PLAYER;
  };

  // Assign a side (home/away). Events that map to neither team are dropped.
  const withSide = <T extends TimelineSourceEvent>(event: T): (T & { side: "home" | "away" }) | null => {
    const side = sideOf(event.teamId, homeTeamId, awayTeamId);
    return side ? { ...event, side } : null;
  };

  const sided = <T extends TimelineSourceEvent>(events: T[]): (T & { side: "home" | "away" })[] =>
    events
      .map((e) => withSide(e))
      .filter((e): e is T & { side: "home" | "away" } => e !== null);

  const goalList = sided(goals);
  const assistList = sided(assists);
  const yellowList = sided(yellows);
  const redList = sided(reds);

  // Each assist is attached to at most one goal with the same teamId and the
  // same non-null minute. First matching (still unused) assist wins.
  const usedAssistIds = new Set<string>();
  const assistByGoalId = new Map<string, TimelineSourceEvent & { side: "home" | "away" }>();
  for (const goal of goalList) {
    const assist = assistList.find(
      (a) =>
        !usedAssistIds.has(a.id) &&
        a.teamId === goal.teamId &&
        a.minute != null &&
        goal.minute != null &&
        a.minute === goal.minute,
    );
    if (assist) {
      usedAssistIds.add(assist.id);
      assistByGoalId.set(goal.id, assist);
    }
  }

  const entries: (TimelineEvent & { timestampMs: number })[] = [
    ...goalList.map((e) => ({
      id: e.id,
      type: "goal" as const,
      side: e.side,
      minute: e.minute ?? null,
      playerName: nameFor(e.playerId),
      assistName: assistByGoalId.has(e.id) ? nameFor(assistByGoalId.get(e.id)?.playerId) : undefined,
      timestampMs: toTimestampMs(e.timestamp),
    })),
    ...yellowList.map((e) => ({
      id: e.id,
      type: "yellow" as const,
      side: e.side,
      minute: e.minute ?? null,
      playerName: nameFor(e.playerId),
      timestampMs: toTimestampMs(e.timestamp),
    })),
    ...redList.map((e) => ({
      id: e.id,
      type: "red" as const,
      side: e.side,
      minute: e.minute ?? null,
      playerName: nameFor(e.playerId),
      timestampMs: toTimestampMs(e.timestamp),
    })),
  ];

  // Minute ascending, null minutes last. Ties (and all null minutes) keep
  // their timestamp order, then id for a fully stable ordering.
  entries.sort((a, b) => {
    const aMinute = a.minute ?? Number.POSITIVE_INFINITY;
    const bMinute = b.minute ?? Number.POSITIVE_INFINITY;
    if (aMinute !== bMinute) return aMinute - bMinute;
    if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const events: TimelineEvent[] = entries.map((e) => ({
    id: e.id,
    type: e.type,
    side: e.side,
    minute: e.minute,
    playerName: e.playerName,
    ...(e.assistName ? { assistName: e.assistName } : {}),
  }));

  const unmatchedAssists: UnmatchedAssist[] = assistList
    .filter((a) => !usedAssistIds.has(a.id))
    .map((a) => ({
      id: a.id,
      side: a.side,
      playerName: nameFor(a.playerId),
      minute: a.minute ?? null,
    }))
    .sort((a, b) => {
      const aMinute = a.minute ?? Number.POSITIVE_INFINITY;
      const bMinute = b.minute ?? Number.POSITIVE_INFINITY;
      if (aMinute !== bMinute) return aMinute - bMinute;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  return { events, unmatchedAssists };
}

/** @internal Export for callers that need the collection list. */
export const MATCH_TIMELINE_EVENT_COLLECTIONS = EVENT_COLLECTIONS;