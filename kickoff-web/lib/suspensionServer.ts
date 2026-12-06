// lib/suspensionServer.ts
// Server-side suspension helpers used by API routes and scripts.
// Uses the Firebase Admin SDK (bypasses security rules), so callers MUST
// authorise the request before invoking anything here.

import { FieldValue, Timestamp, type WriteBatch } from 'firebase-admin/firestore';
import { getAdminDb } from './firebaseAdmin';
import {
  buildSuspensions,
  diffSuspensions,
  existingSuspensionKey,
  isActiveSuspension,
  suspensionBelongsToLeague,
  type CardEvent,
  type ClubStint,
  type DerivedSuspension,
  type MatchEvent,
  type SuspensionReason,
  type SuspensionStatus,
} from './suspensionEngine';

const IN_LIMIT = 10;
const BATCH_LIMIT = 450;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function toMillisAdmin(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const v = value as {
    toMillis?: () => number;
    toDate?: () => Date;
    seconds?: number;
  };
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') {
    const d = v.toDate();
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return null;
}

export interface StoredSuspension {
  id: string;
  playerId: string;
  leagueId?: string | null;
  reason: SuspensionReason;
  triggerMatchId: string;
  matchesBanned: number;
  matchesServed: number;
  active?: boolean;
  status?: SuspensionStatus;
}

export interface LeagueData {
  leagueId: string;
  matches: MatchEvent[];
  yellowCards: CardEvent[];
  redCards: CardEvent[];
  yellowsPerBan: number;
}

function cardEvent(
  id: string,
  data: Record<string, unknown>,
  withReason: boolean,
): CardEvent {
  return {
    id,
    playerId: String(data.playerId ?? ''),
    matchId: String(data.matchId ?? ''),
    teamId: (data.team_id_at_match as string | undefined) ??
      (data.teamId as string | undefined) ??
      null,
    leagueId: (data.leagueId as string | undefined) ?? null,
    deletedAt: data.deletedAt ?? null,
    ...(withReason ? { reason: (data.reason as CardEvent['reason']) ?? null } : {}),
  };
}

export async function loadLeagueData(
  leagueId: string,
  options: { includeCards?: boolean } = {},
): Promise<LeagueData> {
  const db = getAdminDb();
  const includeCards = options.includeCards !== false;

  const [matchSnap, settingsSnap, cardSnaps] = await Promise.all([
    db.collection('matches').where('leagueId', '==', leagueId).get(),
    db.doc('settings/league').get(),
    includeCards
      ? Promise.all([
          db.collection('yellow_cards').where('leagueId', '==', leagueId).get(),
          db.collection('red_cards').where('leagueId', '==', leagueId).get(),
        ])
      : Promise.resolve(null),
  ]);

  const matches: MatchEvent[] = matchSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      leagueId: (data.leagueId as string | undefined) ?? leagueId,
      matchDay: Number(data.matchDay ?? 0),
      kickoffAt: toMillisAdmin(data.kickoffAt),
      status: (data.status as MatchEvent['status']) ?? 'upcoming',
      homeTeamId: String(data.homeTeamId ?? ''),
      awayTeamId: String(data.awayTeamId ?? ''),
      deletedAt: data.deletedAt ?? null,
    };
  });

  const yellowsPerBanRaw = settingsSnap.exists
    ? Number(settingsSnap.data()?.yellowsPerBan)
    : 3;
  const yellowsPerBan =
    Number.isFinite(yellowsPerBanRaw) && yellowsPerBanRaw >= 1 ? yellowsPerBanRaw : 3;

  return {
    leagueId,
    matches,
    yellowCards: cardSnaps
      ? cardSnaps[0].docs.map((d) => cardEvent(d.id, d.data(), false))
      : [],
    redCards: cardSnaps
      ? cardSnaps[1].docs.map((d) => cardEvent(d.id, d.data(), true))
      : [],
    yellowsPerBan,
  };
}

async function loadPlayers(
  playerIds: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const db = getAdminDb();
  const out = new Map<string, Record<string, unknown>>();
  for (const part of chunk(playerIds, 300)) {
    const refs = part.map((id) => db.collection('players').doc(id));
    if (refs.length === 0) continue;
    const docs = await db.getAll(...refs);
    docs.forEach((d) => {
      if (d.exists) out.set(d.id, d.data() ?? {});
    });
  }
  return out;
}

async function loadSuspensionsForPlayers(
  playerIds: string[],
): Promise<StoredSuspension[]> {
  const db = getAdminDb();
  const out: StoredSuspension[] = [];
  for (const part of chunk(playerIds, IN_LIMIT)) {
    if (part.length === 0) continue;
    const snap = await db
      .collection('suspensions')
      .where('playerId', 'in', part)
      .get();
    snap.docs.forEach((d) =>
      out.push({ id: d.id, ...(d.data() as Omit<StoredSuspension, 'id'>) }),
    );
  }
  return out;
}

/**
 * Load every card for the given players.
 *
 * Deliberately queried by `playerId` only (not by `leagueId`): the engine then
 * keeps only cards whose match belongs to the league being derived. This means
 * enforcement does not depend on historical cards having a `leagueId`, and a
 * card accidentally stamped with the wrong league cannot leak into another
 * league's derivation.
 */
async function loadCardsForPlayers(playerIds: string[]): Promise<{
  yellowCards: CardEvent[];
  redCards: CardEvent[];
}> {
  const db = getAdminDb();
  const yellowCards: CardEvent[] = [];
  const redCards: CardEvent[] = [];
  for (const part of chunk(playerIds, IN_LIMIT)) {
    if (part.length === 0) continue;
    const [yellowSnap, redSnap] = await Promise.all([
      db.collection('yellow_cards').where('playerId', 'in', part).get(),
      db.collection('red_cards').where('playerId', 'in', part).get(),
    ]);
    yellowSnap.docs.forEach((d) =>
      yellowCards.push(cardEvent(d.id, d.data(), false)),
    );
    redSnap.docs.forEach((d) =>
      redCards.push(cardEvent(d.id, d.data(), true)),
    );
  }
  return { yellowCards, redCards };
}

function toStints(history: unknown): ClubStint[] {
  if (!Array.isArray(history)) return [];
  return history
    .map((raw) => {
      const e = raw as Record<string, unknown>;
      const teamId = (e.team_id ?? e.teamId) as string | undefined;
      if (!teamId) return null;
      return {
        teamId,
        joinedAt: toMillisAdmin(e.joined_at ?? e.joinedAt),
        leftAt: toMillisAdmin(e.left_at ?? e.leftAt),
      } satisfies ClubStint;
    })
    .filter((v): v is ClubStint => v !== null);
}

export interface DeriveResult {
  derived: DerivedSuspension[];
  players: Map<string, Record<string, unknown>>;
  existing: StoredSuspension[];
}

export async function deriveForPlayers(
  playerIds: string[],
  leagueId: string,
  data?: LeagueData,
): Promise<DeriveResult> {
  const ids = Array.from(new Set(playerIds.filter(Boolean)));
  if (ids.length === 0) {
    return { derived: [], players: new Map(), existing: [] };
  }

  const league =
    data ?? (await loadLeagueData(leagueId, { includeCards: false }));
  const [players, existingRaw, cards] = await Promise.all([
    loadPlayers(ids),
    loadSuspensionsForPlayers(ids),
    loadCardsForPlayers(ids),
  ]);

  // Suspensions are queried by player only (to also catch legacy rows written
  // before multi-league support). Scope them before diffing/blocking so a
  // reconcile of one league can never void blocks belonging to another.
  const leagueMatchIds = new Set(league.matches.map((m) => m.id));
  const existing = existingRaw.filter((s) =>
    suspensionBelongsToLeague(s, leagueId, leagueMatchIds),
  );

  const byPlayer = <T extends { playerId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const list = map.get(row.playerId) ?? [];
      list.push(row);
      map.set(row.playerId, list);
    }
    return map;
  };

  const yellowByPlayer = byPlayer(cards.yellowCards);
  const redByPlayer = byPlayer(cards.redCards);

  const derived: DerivedSuspension[] = [];
  for (const playerId of ids) {
    const player = players.get(playerId) ?? {};
    derived.push(
      ...buildSuspensions({
        playerId,
        leagueId,
        matches: league.matches,
        yellowCards: yellowByPlayer.get(playerId) ?? [],
        redCards: redByPlayer.get(playerId) ?? [],
        stints: toStints(player.teamHistory ?? player.team_history),
        currentTeamId:
          (player.teamId as string | undefined) ??
          (player.team_id as string | undefined) ??
          null,
        policy: { yellowsPerBan: league.yellowsPerBan },
      }),
    );
  }

  return { derived, players, existing };
}

export interface BlockingDetail {
  playerId: string;
  suspensionId: string;
  reason: SuspensionReason;
  matchesLeft: number;
}

/**
 * Authoritative check for a set of lineup players.
 *
 * A player is blocked when either:
 *  - a derived ban is still active and has not been overridden, or
 *  - a stored active ban exists that isn't derived (manual/legacy entry).
 */
export async function getBlockingSuspensions(
  playerIds: string[],
  leagueId: string,
  data?: LeagueData,
): Promise<BlockingDetail[]> {
  const { derived, existing } = await deriveForPlayers(playerIds, leagueId, data);

  const overridden = new Set(
    existing
      .filter((s) => s.status === 'overridden')
      .map((s) => existingSuspensionKey(s)),
  );
  const derivedIds = new Set(derived.map((s) => s.id));
  const blocking: BlockingDetail[] = [];

  for (const s of derived) {
    if (!isActiveSuspension(s) || overridden.has(s.id)) continue;
    blocking.push({
      playerId: s.playerId,
      suspensionId: s.id,
      reason: s.reason,
      matchesLeft: Math.max(0, s.matchesBanned - s.matchesServed),
    });
  }

  for (const s of existing) {
    const key = existingSuspensionKey(s);
    // A derived version of this ban exists and is authoritative — never let a
    // stale legacy copy block (or un-block) the player.
    if (derivedIds.has(key) || derivedIds.has(s.id)) continue;
    if (!isActiveSuspension(s)) continue;
    if (s.status === 'overridden' || s.status === 'voided') continue;
    blocking.push({
      playerId: s.playerId,
      suspensionId: s.id,
      reason: s.reason,
      matchesLeft: Math.max(0, s.matchesBanned - s.matchesServed),
    });
  }

  return blocking;
}

export interface ReconcileAdminResult {
  players: number;
  created: number;
  updated: number;
  voided: number;
}

/** Recompute derived suspensions for a league and persist the diff. */
export async function reconcileSuspensionsAdmin(options: {
  leagueId: string;
  playerIds?: string[];
}): Promise<ReconcileAdminResult> {
  const db = getAdminDb();
  const { leagueId } = options;
  const data = await loadLeagueData(leagueId);

  let targetIds: string[];
  if (options.playerIds?.length) {
    targetIds = Array.from(new Set(options.playerIds.filter(Boolean)));
  } else {
    const cardPlayerIds = [...data.yellowCards, ...data.redCards]
      .map((c) => c.playerId)
      .filter(Boolean);

    // Also reconcile players who already have a stored suspension in this
    // league. Otherwise a player whose card was hard-deleted would drop out of
    // the target set and their stale ban would never be voided.
    // (Legacy rows without `leagueId` are covered once the backfill stamps it.)
    const storedSnap = await db
      .collection('suspensions')
      .where('leagueId', '==', leagueId)
      .get();
    const storedPlayerIds = storedSnap.docs
      .map((d) => (d.data() as { playerId?: unknown }).playerId)
      .filter((v): v is string => typeof v === 'string' && v.length > 0);

    targetIds = Array.from(new Set([...cardPlayerIds, ...storedPlayerIds]));
  }

  if (targetIds.length === 0) {
    return { players: 0, created: 0, updated: 0, voided: 0 };
  }

  const { derived, existing } = await deriveForPlayers(targetIds, leagueId, data);

  const existingByPlayer = new Map<string, StoredSuspension[]>();
  for (const s of existing) {
    const list = existingByPlayer.get(s.playerId) ?? [];
    list.push(s);
    existingByPlayer.set(s.playerId, list);
  }

  const creates: DerivedSuspension[] = [];
  const updates: DerivedSuspension[] = [];
  const voids: string[] = [];

  for (const playerId of targetIds) {
    const diff = diffSuspensions(
      (existingByPlayer.get(playerId) ?? []).map((s) => ({
        id: s.id,
        status: s.status,
        active: s.active,
        key: existingSuspensionKey(s),
      })),
      derived.filter((s) => s.playerId === playerId),
    );
    creates.push(...diff.creates);
    updates.push(...diff.updates);
    voids.push(...diff.voided);
  }

  const payload = (s: DerivedSuspension, isCreate: boolean) => ({
    playerId: s.playerId,
    leagueId: s.leagueId,
    reason: s.reason,
    triggerMatchId: s.triggerMatchId,
    triggerMatchDay: s.triggerMatchDay,
    triggerKickoffAt:
      s.triggerKickoffAt != null ? Timestamp.fromMillis(s.triggerKickoffAt) : null,
    triggerTeamId: s.triggerTeamId,
    matchesBanned: s.matchesBanned,
    matchesServed: s.matchesServed,
    servedMatchIds: s.servedMatchIds,
    active: s.active,
    status: s.status,
    ...(isCreate ? { createdAt: FieldValue.serverTimestamp() } : {}),
  });

  const writes: Array<(batch: WriteBatch) => void> = [];
  for (const s of creates) {
    writes.push((batch) => batch.set(db.collection('suspensions').doc(s.id), payload(s, true)));
  }
  for (const s of updates) {
    writes.push((batch) =>
      batch.set(db.collection('suspensions').doc(s.id), payload(s, false), { merge: true }),
    );
  }
  for (const id of voids) {
    writes.push((batch) =>
      batch.update(db.collection('suspensions').doc(id), {
        active: false,
        status: 'voided',
        voidedAt: FieldValue.serverTimestamp(),
      }),
    );
  }

  for (const part of chunk(writes, BATCH_LIMIT)) {
    const batch = db.batch();
    part.forEach((write) => write(batch));
    await batch.commit();
  }

  return {
    players: targetIds.length,
    created: creates.length,
    updated: updates.length,
    voided: voids.length,
  };
}
