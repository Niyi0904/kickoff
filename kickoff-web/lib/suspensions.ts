// lib/suspensions.ts
// Firestore data layer for suspensions.
//
// The authoritative logic lives in lib/suspensionEngine.ts (pure). This file
// only does I/O: scoped reads, reconciliation writes, and admin overrides.

import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  serverTimestamp,
  updateDoc,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import type { TeamHistoryEntry } from './transfers';
import {
  buildSuspensions,
  diffSuspensions,
  existingSuspensionKey,
  isActiveSuspension,
  type CardEvent,
  type ClubStint,
  type DerivedSuspension,
  type MatchEvent,
  type SuspensionReason,
  type SuspensionStatus,
} from './suspensionEngine';

export type { SuspensionReason, SuspensionStatus };

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

export interface Suspension {
  id: string;
  playerId: string;
  leagueId?: string | null;
  reason: SuspensionReason;
  triggerMatchId: string;
  triggerMatchDay?: number;
  triggerKickoffAt?: number | null;
  triggerTeamId?: string | null;
  matchesBanned: number;
  matchesServed: number;
  servedMatchIds?: string[];
  active: boolean;
  status: SuspensionStatus;
  createdAt?: unknown;
  overriddenBy?: string;
  overrideNote?: string;
  overriddenAt?: unknown;
  voidedAt?: unknown;
}

export interface SuspensionCheck {
  isSuspended: boolean;
  suspension: Suspension | null;
  matchesLeft: number;
  /** True when the check failed (display should not claim "eligible"). */
  error?: boolean;
}

const BATCH_LIMIT = 400;
const IN_LIMIT = 10;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Resolve a Firestore timestamp-ish value to epoch milliseconds. */
export function toMillis(value: unknown): number | null {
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

function mapSuspension(id: string, data: Record<string, unknown>): Suspension {
  return { id, ...(data as Omit<Suspension, 'id'>) } as Suspension;
}

// ─────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────

/** All currently-blocking suspensions, optionally scoped to a league. */
export async function getActiveSuspensions(leagueId?: string | null): Promise<Suspension[]> {
  const constraints = [where('active', '==', true)];
  if (leagueId) constraints.push(where('leagueId', '==', leagueId));
  const q = query(
    collection(db, 'suspensions'),
    ...constraints,
    orderBy('createdAt', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => mapSuspension(d.id, d.data()))
    .filter((s) => isActiveSuspension(s));
}

/** Every suspension a player has, newest first (optionally league-scoped). */
export async function getPlayerSuspensions(
  playerId: string,
  leagueId?: string | null,
): Promise<Suspension[]> {
  const constraints = [where('playerId', '==', playerId)];
  if (leagueId) constraints.push(where('leagueId', '==', leagueId));
  const q = query(
    collection(db, 'suspensions'),
    ...constraints,
    orderBy('createdAt', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => mapSuspension(d.id, d.data()));
}

/**
 * Check whether a player is currently suspended.
 * Picks the suspension with the most matches remaining.
 */
export async function checkPlayerSuspension(
  playerId: string,
  leagueId?: string | null,
): Promise<SuspensionCheck> {
  try {
    const constraints = [where('playerId', '==', playerId), where('active', '==', true)];
    if (leagueId) constraints.push(where('leagueId', '==', leagueId));
    const snap = await getDocs(query(collection(db, 'suspensions'), ...constraints));

    const blocking = snap.docs
      .map((d) => mapSuspension(d.id, d.data()))
      .filter((s) => isActiveSuspension(s));

    if (blocking.length === 0) {
      return { isSuspended: false, suspension: null, matchesLeft: 0 };
    }

    blocking.sort(
      (a, b) =>
        b.matchesBanned - b.matchesServed - (a.matchesBanned - a.matchesServed),
    );
    const suspension = blocking[0];
    return {
      isSuspended: true,
      suspension,
      matchesLeft: Math.max(0, suspension.matchesBanned - suspension.matchesServed),
    };
  } catch {
    // Display-layer failure: don't claim eligibility, but don't throw either.
    return { isSuspended: false, suspension: null, matchesLeft: 0, error: true };
  }
}

// ─────────────────────────────────────────────
// Reconcile (derive from source events and diff)
// ─────────────────────────────────────────────

export interface ReconcileResult {
  players: number;
  created: number;
  updated: number;
  voided: number;
}

function toStints(history: unknown): ClubStint[] {
  if (!Array.isArray(history)) return [];
  return history
    .map((raw) => {
      const e = raw as Partial<TeamHistoryEntry> & {
        teamId?: string;
        joinedAt?: unknown;
        leftAt?: unknown;
      };
      const teamId = e.team_id ?? e.teamId;
      if (!teamId) return null;
      return {
        teamId,
        joinedAt: toMillis(e.joined_at ?? e.joinedAt),
        leftAt: toMillis(e.left_at ?? e.leftAt),
      } satisfies ClubStint;
    })
    .filter((v): v is ClubStint => v !== null);
}

async function fetchDocsByIds(
  collectionName: string,
  ids: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (ids.length === 0) return out;
  for (const part of chunk(ids, IN_LIMIT)) {
    const snap = await getDocs(
      query(collection(db, collectionName), where(documentId(), 'in', part)),
    );
    snap.docs.forEach((d) => out.set(d.id, d.data()));
  }
  return out;
}

async function fetchSuspensionsByPlayerIds(
  playerIds: string[],
): Promise<Suspension[]> {
  const out: Suspension[] = [];
  for (const part of chunk(playerIds, IN_LIMIT)) {
    const snap = await getDocs(
      query(collection(db, 'suspensions'), where('playerId', 'in', part)),
    );
    snap.docs.forEach((d) => out.push(mapSuspension(d.id, d.data())));
  }
  return out;
}

async function fetchYellowsPerBan(): Promise<number> {
  const snap = await getDoc(doc(db, 'settings', 'league'));
  const value = snap.exists() ? snap.data()?.yellowsPerBan : undefined;
  return typeof value === 'number' && value >= 1 ? value : 3;
}

/**
 * Recompute suspensions for a league from the source of truth (cards + matches
 * + club stints) and write the diff. Idempotent: safe to run repeatedly.
 *
 * When `playerIds` is omitted, every player who has a card in the league is
 * reconciled. Players without cards cannot have a derived suspension.
 */
export async function reconcileSuspensions(options: {
  leagueId: string;
  playerIds?: string[];
}): Promise<ReconcileResult> {
  const { leagueId } = options;

  const [yellowSnap, redSnap, matchSnap, yellowsPerBan] = await Promise.all([
    getDocs(query(collection(db, 'yellow_cards'), where('leagueId', '==', leagueId))),
    getDocs(query(collection(db, 'red_cards'), where('leagueId', '==', leagueId))),
    getDocs(query(collection(db, 'matches'), where('leagueId', '==', leagueId))),
    fetchYellowsPerBan(),
  ]);

  const yellowCards: CardEvent[] = yellowSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      playerId: data.playerId,
      matchId: data.matchId,
      teamId: data.team_id_at_match ?? data.teamId ?? null,
      leagueId: data.leagueId ?? null,
      deletedAt: data.deletedAt ?? null,
    };
  });

  const redCards: CardEvent[] = redSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      playerId: data.playerId,
      matchId: data.matchId,
      teamId: data.team_id_at_match ?? data.teamId ?? null,
      leagueId: data.leagueId ?? null,
      deletedAt: data.deletedAt ?? null,
      reason: data.reason ?? null,
    };
  });

  const matches: MatchEvent[] = matchSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      leagueId: data.leagueId ?? leagueId,
      seasonId: data.seasonId ?? null,
      matchDay: data.matchDay ?? 0,
      kickoffAt: toMillis(data.kickoffAt),
      status: data.status ?? 'upcoming',
      homeTeamId: data.homeTeamId,
      awayTeamId: data.awayTeamId,
      deletedAt: data.deletedAt ?? null,
    };
  });

  const targetIds = options.playerIds?.length
    ? Array.from(new Set(options.playerIds))
    : Array.from(
        new Set(
          [...yellowCards, ...redCards].map((c) => c.playerId).filter(Boolean),
        ),
      );

  if (targetIds.length === 0) {
    return { players: 0, created: 0, updated: 0, voided: 0 };
  }

  const [players, existing] = await Promise.all([
    fetchDocsByIds('players', targetIds),
    fetchSuspensionsByPlayerIds(targetIds),
  ]);

  const cardsByPlayer = (cards: CardEvent[]) => {
    const map = new Map<string, CardEvent[]>();
    for (const c of cards) {
      const list = map.get(c.playerId) ?? [];
      list.push(c);
      map.set(c.playerId, list);
    }
    return map;
  };
  const yellowByPlayer = cardsByPlayer(yellowCards);
  const redByPlayer = cardsByPlayer(redCards);

  const creates: DerivedSuspension[] = [];
  const updates: DerivedSuspension[] = [];
  const voids: string[] = [];

  for (const playerId of targetIds) {
    const player = players.get(playerId) ?? {};
    const derived = buildSuspensions({
      playerId,
      leagueId,
      matches,
      yellowCards: yellowByPlayer.get(playerId) ?? [],
      redCards: redByPlayer.get(playerId) ?? [],
      stints: toStints(player.teamHistory ?? player.team_history),
      currentTeamId:
        (player.teamId as string | undefined) ??
        (player.team_id as string | undefined) ??
        null,
      policy: { yellowsPerBan },
    });

    const diff = diffSuspensions(
      existing
        .filter((s) => s.playerId === playerId)
        .map((s) => ({
          id: s.id,
          status: s.status,
          active: s.active,
          key: existingSuspensionKey(s),
        })),
      derived,
    );
    creates.push(...diff.creates);
    updates.push(...diff.updates);
    voids.push(...diff.voided);
  }

  const createdAt = serverTimestamp();
  const ops: Array<() => void> = [];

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
    ...(isCreate ? { createdAt } : {}),
  });

  for (const s of creates) {
    ops.push(() => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'suspensions', s.id), payload(s, true));
      return batch.commit();
    });
  }
  for (const s of updates) {
    ops.push(() => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'suspensions', s.id), payload(s, false), { merge: true });
      return batch.commit();
    });
  }
  for (const id of voids) {
    ops.push(() => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'suspensions', id), {
        active: false,
        status: 'voided',
        voidedAt: serverTimestamp(),
      });
      return batch.commit();
    });
  }

  // Chunk operations so we never exceed Firestore batch limits.
  for (const part of chunk(ops, BATCH_LIMIT)) {
    await Promise.all(part.map((run) => run()));
  }

  return {
    players: targetIds.length,
    created: creates.length,
    updated: updates.length,
    voided: voids.length,
  };
}

// ─────────────────────────────────────────────
// Admin override — lift a suspension (audited)
// ─────────────────────────────────────────────

export async function overrideSuspension(
  suspensionId: string,
  adminUid: string,
  note: string,
): Promise<void> {
  await updateDoc(doc(db, 'suspensions', suspensionId), {
    active: false,
    status: 'overridden',
    overriddenBy: adminUid,
    overrideNote: note,
    overriddenAt: serverTimestamp(),
  });
}
