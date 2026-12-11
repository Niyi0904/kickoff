/**
 * lib/eventTeam.ts
 *
 * Pure helpers that decide which team a match event/attendance belongs to.
 *
 * Rule: an event belongs to the MATCH SIDE whose slot it was entered in, not to
 * the player's current team. Home slots get match.homeTeamId, away slots get
 * match.awayTeamId. This keeps historical matches correct after a transfer.
 *
 * No React and no Firebase imports.
 */

export type EventSide = 'home' | 'away';

export interface MatchTeams {
  homeTeamId: string;
  awayTeamId: string;
}

/** The team credited for an event entered on the given match side. */
export function teamIdForSide(match: MatchTeams, side: EventSide): string {
  return side === 'home' ? match.homeTeamId : match.awayTeamId;
}

export interface SideEvent {
  playerId: string;
  teamId: string;
  side: EventSide;
}

/**
 * Build side-tagged events from the dialog's parallel arrays.
 *
 * `homeIds` and `awayIds` are the selected player ids for each side, in the
 * order entered. Empty ids are dropped; output keeps home first, then away.
 */
export function buildSideEvents(input: {
  match: MatchTeams;
  homeIds: readonly string[];
  awayIds: readonly string[];
}): SideEvent[] {
  const { match, homeIds, awayIds } = input;
  const events: SideEvent[] = [];
  for (const playerId of homeIds) {
    if (playerId.trim() === '') continue;
    events.push({ playerId, teamId: teamIdForSide(match, 'home'), side: 'home' });
  }
  for (const playerId of awayIds) {
    if (playerId.trim() === '') continue;
    events.push({ playerId, teamId: teamIdForSide(match, 'away'), side: 'away' });
  }
  return events;
}

export interface RosterPlayer {
  id: string;
}

/**
 * The selectable roster for one side of a match.
 *
 * Starts with that side's current roster, then appends every player who already
 * has an event (or attendance record) for this match on this side — so a player
 * who has since transferred still appears on the side he represented. Players
 * that no longer exist in `players` are skipped. Order: current roster first.
 */
export function rosterForMatchSide<P extends RosterPlayer>(input: {
  side: EventSide;
  match: MatchTeams;
  currentRoster: readonly P[];
  existingEventPlayerIds: readonly string[];
  players: readonly P[];
}): P[] {
  const { currentRoster, existingEventPlayerIds, players } = input;
  const byId = new Map<string, P>();
  for (const player of players) byId.set(player.id, player);

  const result: P[] = [];
  const seen = new Set<string>();

  for (const player of currentRoster) {
    if (seen.has(player.id)) continue;
    seen.add(player.id);
    result.push(player);
  }

  for (const playerId of existingEventPlayerIds) {
    if (seen.has(playerId)) continue;
    const player = byId.get(playerId);
    if (!player) continue;
    seen.add(playerId);
    result.push(player);
  }

  return result;
}
