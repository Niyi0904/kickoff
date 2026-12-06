// lib/transfers.ts
// Pure Firestore functions for the player transfer system.
// No React — fully testable, usable in Cloud Functions later.
//
// Design notes:
//  - The player's canonical current team stays `team_id` (as stored today).
//    We additionally mirror it into `current_team_id` for the new schema.
//  - `team_history` is an ordered array of stints. The open stint is the one
//    with `left_at === null`.
//  - Career stats are never stored — they're derived from match events, so a
//    transfer can never make them stale. `team_history` is the audit source.
//  - Suspensions are keyed by `playerId` only, so bans already carry across
//    teams. We stamp `original_team_id` + `transfer_status` on the active
//    suspension for the audit trail.

import {
  collection, doc, getDoc, getDocs,
  query, where, orderBy, runTransaction, serverTimestamp,
  Timestamp, type DocumentSnapshot, type FieldValue,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  buildTransferHistory,
  resolveTransferLeagueId,
} from './transferEngine';

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

/** A Firestore timestamp field — a resolved Timestamp, a pending sentinel, or unset. */
export type FirestoreTime = Timestamp | FieldValue | null;

/** Resolve a Firestore timestamp field to epoch milliseconds, or null when unset/pending. */
export function firestoreTimeToMillis(ts: FirestoreTime): number | null {
  if (!ts) return null;
  const t = ts as { seconds?: number; toDate?: () => Date };
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  if (typeof t.toDate === 'function') return t.toDate().getTime();
  return null;
}

export interface TeamHistoryEntry {
  team_id: string;
  joined_at: FirestoreTime;
  left_at: FirestoreTime;
  order: number;
}

export type TransferStatus = 'approved';

export interface Transfer {
  id: string;
  playerId: string;
  fromTeamId: string;
  toTeamId: string;
  leagueId?: string | null;
  transferDate: FirestoreTime;
  approvedBy: string;
  approvedAt: FirestoreTime;
  status: TransferStatus;
  notes: string;
}

// ─────────────────────────────────────────────
// Transfer a player between teams
//
// Atomically:
//   1. Records the transfer in the `transfers` audit collection.
//   2. Updates the player's current team + team_history.
//   3. Stamps active suspensions with the origin team (ban carries over).
// ─────────────────────────────────────────────
export async function transferPlayer(
  playerId: string,
  fromTeamId: string,
  toTeamId: string,
  approvedByAdminId: string,
  notes?: string,
): Promise<string> {
  if (!playerId || !fromTeamId || !toTeamId) {
    throw new Error('playerId, fromTeamId and toTeamId are required');
  }
  if (fromTeamId === toTeamId) {
    throw new Error('Source and destination teams must be different');
  }

  const playerRef = doc(db, 'players', playerId);
  const fromTeamRef = doc(db, 'teams', fromTeamId);
  const toTeamRef = doc(db, 'teams', toTeamId);

  // Read everything the transaction is not allowed to query up front.
  const [playerSnap, fromTeamSnap, toTeamSnap, roleSnap] = await Promise.all([
    getDoc(playerRef),
    getDoc(fromTeamRef),
    getDoc(toTeamRef),
    getDoc(doc(db, 'user_roles', approvedByAdminId)),
  ]);

  if (!playerSnap.exists()) {
    throw new Error(`Player ${playerId} not found`);
  }
  if (!toTeamSnap.exists()) {
    throw new Error(`Destination team ${toTeamId} not found`);
  }
  if (toTeamSnap.data()?.deletedAt != null) {
    throw new Error('The destination team has been deleted.');
  }

  const player = playerSnap.data();
  if (player.deletedAt != null) {
    throw new Error('This player has been deleted and cannot be transferred.');
  }

  const currentTeamId = player.team_id ?? player.teamId ?? null;
  if (currentTeamId !== fromTeamId) {
    throw new Error(
      `Player is not at team ${fromTeamId}. Current team: ${currentTeamId ?? 'none'}`,
    );
  }

  const leagueId = resolveTransferLeagueId({
    playerLeagueId: player.leagueId ?? null,
    fromTeamLeagueId: fromTeamSnap.exists()
      ? fromTeamSnap.data()?.leagueId ?? null
      : null,
    toTeamLeagueId: toTeamSnap.data()?.leagueId ?? null,
    actorLeagueId: roleSnap.exists() ? roleSnap.data()?.leagueId ?? null : null,
  });

  // Active suspensions carry across teams; stamp the origin for the audit trail.
  // Exclude soft-deleted so deleted suspensions aren't resurrected.
  const suspensionsSnap = await getDocs(
    query(
      collection(db, 'suspensions'),
      where('playerId', '==', playerId),
      where('active', '==', true),
    ),
  );

  const transferRef = doc(collection(db, 'transfers'));
  const suspensionRefs = suspensionsSnap.docs.map((s) => s.ref);

  // Re-read the player inside a transaction so two concurrent transfers cannot
  // both close the same stint or create contradictory history.
  await runTransaction(db, async (tx) => {
    const fresh = await tx.get(playerRef);

    // Re-read the suspension docs too so a concurrent delete cannot abort the
    // transfer with a not-found write.
    const freshSuspensions: DocumentSnapshot[] = [];
    for (const ref of suspensionRefs) {
      freshSuspensions.push(await tx.get(ref));
    }

    if (!fresh.exists()) {
      throw new Error(`Player ${playerId} no longer exists`);
    }

    const freshData = fresh.data();
    const freshTeamId = freshData.team_id ?? freshData.teamId ?? null;
    if (freshTeamId !== fromTeamId) {
      throw new Error('This player was moved by another action. Refresh and try again.');
    }

    const now = Timestamp.now();
    const history = buildTransferHistory({
      history: freshData.team_history,
      fromTeamId,
      toTeamId,
      now,
      fallbackJoinedAt: freshData.createdAt,
    });

    tx.set(transferRef, {
      playerId,
      fromTeamId,
      toTeamId,
      leagueId,
      transferDate: serverTimestamp(),
      approvedBy: approvedByAdminId,
      approvedAt: serverTimestamp(),
      status: 'approved',
      notes: notes ?? '',
    });

    tx.update(playerRef, {
      team_id: toTeamId,
      current_team_id: toTeamId,
      team_history: history,
      ...(leagueId ? { leagueId } : {}),
      updatedAt: serverTimestamp(),
    });

    freshSuspensions.forEach((suspension) => {
      if (suspension.exists() && !suspension.data()?.original_team_id) {
        tx.update(suspension.ref, {
          original_team_id: fromTeamId,
          transfer_status: 'carries_over',
        });
      }
    });
  });

  return transferRef.id;
}

// ─────────────────────────────────────────────
// Read the full transfer audit trail (admin page)
//
// Pass a leagueId to scope the trail to one league; omit it for a
// platform-wide view (or legacy data without league tags).
// ─────────────────────────────────────────────
export async function getTransfers(leagueId?: string | null): Promise<Transfer[]> {
  const transfers = collection(db, 'transfers');
  const snap = await getDocs(
    leagueId
      ? query(
          transfers,
          where('leagueId', '==', leagueId),
          orderBy('transferDate', 'desc'),
        )
      : query(transfers, orderBy('transferDate', 'desc')),
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Transfer);
}

// ─────────────────────────────────────────────
// Read a single player's transfer history
// ─────────────────────────────────────────────
export async function getPlayerTransfers(playerId: string): Promise<Transfer[]> {
  const snap = await getDocs(
    query(
      collection(db, 'transfers'),
      where('playerId', '==', playerId),
      orderBy('transferDate', 'desc'),
    ),
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Transfer);
}
