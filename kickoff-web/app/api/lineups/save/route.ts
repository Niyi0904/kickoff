// app/api/lineups/save/route.ts
//
// The ONLY write path for match lineups. firestore.rules denies direct client
// writes; this route authenticates the caller, enforces the lock window and
// role rules, and authoritatively derives suspensions from source cards before
// writing with the Admin SDK.

import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  ApiError,
  apiErrorResponse,
  isLeagueManagerRole,
  requireUser,
} from '@/lib/apiAuth';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { withSeasonId } from '@/lib/seasons';
import { getBlockingSuspensions } from '@/lib/suspensionServer';
import { isLineupLocked, resolveKickoffAt } from '@/lib/kickoff';
import {
  canTeamManagerSaveOverStatus,
  matchLineupId,
  seedLineupFromTeam,
  validateLineup,
  type LineupStatus,
  type MatchLineup,
} from '@/lib/matchLineups';

export const runtime = 'nodejs';

const MIN_LATE_EDIT_NOTE = 5;
const ALLOWED_STATUS: LineupStatus[] = ['draft', 'pending', 'confirmed'];

let missingSeasonWarningLogged = false;

function warnMissingSeason(): void {
  if (missingSeasonWarningLogged) return;
  missingSeasonWarningLogged = true;
  console.warn('seasonId unavailable: run the seasons backfill');
}

interface SaveBody {
  matchId: string;
  teamId: string;
  formation: string | null;
  lineup: string[];
  status?: LineupStatus;
  lateEdit?: { note?: string } | null;
}

function parseBody(raw: unknown): SaveBody {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (typeof b.matchId !== 'string' || !b.matchId) {
    throw new ApiError(400, 'matchId is required.');
  }
  if (typeof b.teamId !== 'string' || !b.teamId) {
    throw new ApiError(400, 'teamId is required.');
  }
  if (!Array.isArray(b.lineup) || !b.lineup.every((v) => typeof v === 'string')) {
    throw new ApiError(400, 'lineup must be an array of player ids.');
  }
  const formation =
    b.formation === null || typeof b.formation === 'string' ? b.formation : null;
  const status = ALLOWED_STATUS.includes(b.status as LineupStatus)
    ? (b.status as LineupStatus)
    : undefined;
  const lateEdit =
    b.lateEdit && typeof b.lateEdit === 'object'
      ? {
          note:
            typeof (b.lateEdit as { note?: unknown }).note === 'string'
              ? ((b.lateEdit as { note: string }).note)
              : undefined,
        }
      : null;
  return {
    matchId: b.matchId,
    teamId: b.teamId,
    formation,
    lineup: b.lineup as string[],
    status,
    lateEdit,
  };
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = parseBody(await req.json().catch(() => ({})));

    const db = getAdminDb();
    const lineupRef = db.doc(
      `match_lineups/${matchLineupId(body.matchId, body.teamId)}`,
    );

    const [matchSnap, teamSnap, existingSnap, settingsSnap] = await Promise.all([
      db.doc(`matches/${body.matchId}`).get(),
      db.doc(`teams/${body.teamId}`).get(),
      lineupRef.get(),
      db.doc('settings/league').get(),
    ]);

    const existingStatus = existingSnap.exists
      ? ((existingSnap.data()?.status as LineupStatus | undefined) ?? null)
      : null;

    if (!matchSnap.exists) throw new ApiError(404, 'Match not found.');
    const match = matchSnap.data()!;
    if (match.deletedAt != null) throw new ApiError(404, 'Match not found.');
    if (body.teamId !== match.homeTeamId && body.teamId !== match.awayTeamId) {
      throw new ApiError(400, 'That team is not part of this match.');
    }
    if (!teamSnap.exists) throw new ApiError(404, 'Team not found.');

    const leagueId: string | null =
      (match.leagueId as string | undefined) ?? user.leagueId ?? null;
    if (!leagueId) throw new ApiError(400, 'Match is not linked to a league.');

    const matchSeasonId =
      typeof match.seasonId === 'string' && match.seasonId
        ? match.seasonId
        : null;
    const settingsSeasonIdRaw = settingsSnap.data()?.currentSeasonId;
    const settingsSeasonId =
      typeof settingsSeasonIdRaw === 'string' && settingsSeasonIdRaw
        ? settingsSeasonIdRaw
        : null;
    const seasonId = matchSeasonId ?? settingsSeasonId;
    if (!seasonId && !existingSnap.exists) warnMissingSeason();

    const manager = isLeagueManagerRole(user.role);
    const ownTeamManager = user.role === 'team_manager' && user.teamId === body.teamId;
    if (!manager && !ownTeamManager) {
      throw new ApiError(403, 'You are not allowed to edit this lineup.');
    }
    if (manager && user.role !== 'admin' && user.leagueId && user.leagueId !== leagueId) {
      throw new ApiError(403, 'You can only edit lineups in your own league.');
    }

    const lockHours = Number(settingsSnap.data()?.lineupLockHours ?? 24);
    const kickoff = resolveKickoffAt(match as Parameters<typeof resolveKickoffAt>[0]);
    const locked = isLineupLocked(kickoff, lockHours);
    const lateNote =
      typeof body.lateEdit?.note === 'string' ? body.lateEdit.note.trim() : '';

    if (ownTeamManager) {
      if (match.status === 'played') {
        throw new ApiError(403, 'This match has already been played.');
      }
      if (locked) {
        throw new ApiError(403, 'Lineups are locked: the deadline has passed.');
      }
      if (!canTeamManagerSaveOverStatus(existingStatus)) {
        throw new ApiError(403, 'Only draft or confirmed lineups can be edited.');
      }
    } else if (locked && lateNote.length < MIN_LATE_EDIT_NOTE) {
      throw new ApiError(
        400,
        `Lineups are locked. A note of at least ${MIN_LATE_EDIT_NOTE} characters is required for a late edit.`,
      );
    }

    const status: LineupStatus =
      manager && body.status && ALLOWED_STATUS.includes(body.status)
        ? body.status
        : 'draft';

    const reopened = existingSnap.exists && existingStatus !== 'draft' && status === 'draft';
    const clearedReviewFields: Partial<MatchLineup> = reopened
      ? {
          submittedBy: null,
          submittedAt: null,
          approvedBy: null,
          approvedAt: null,
          confirmedBy: null,
          confirmedAt: null,
          rejectedBy: null,
          rejectedAt: null,
          rejectedReason: null,
        }
      : {};

    // ── Roster validation ───────────────────────────────────────────────
    const teamDoc = teamSnap.data()!;
    const [byTeamId, byTeam_id] = await Promise.all([
      db.collection('players').where('teamId', '==', body.teamId).get(),
      db.collection('players').where('team_id', '==', body.teamId).get(),
    ]);
    const rosterIds: string[] = [];
    const names = new Map<string, string>();
    for (const snap of [byTeamId, byTeam_id]) {
      for (const d of snap.docs) {
        const data = d.data();
        if (data.deletedAt != null) continue;
        rosterIds.push(d.id);
        names.set(d.id, String(data.name ?? d.id));
      }
    }

    // ── Suspension validation (authoritative, derived at save time) ─────
    const blocking = await getBlockingSuspensions(body.lineup, leagueId);
    const blockingIds = blocking.map((b) => b.playerId);
    const validation = validateLineup(
      { formation: body.formation, lineup: body.lineup },
      rosterIds,
      blockingIds,
    );
    if (!validation.valid) {
      throw new ApiError(400, validation.errors.join('; '));
    }
    if (blocking.length > 0) {
      const parts = blocking.map((b) => {
        const label = names.get(b.playerId) ?? b.playerId;
        const reason = b.reason === 'red_card' ? 'red card' : 'yellow accumulation';
        return `${label} (${reason}, ${b.matchesLeft} match${b.matchesLeft === 1 ? '' : 'es'} left)`;
      });
      throw new ApiError(409, `Suspended player selected: ${parts.join(', ')}.`);
    }

    // ── Build + write ───────────────────────────────────────────────────
    const now = FieldValue.serverTimestamp();
    const lateFields =
      locked && lateNote
        ? { lateEditNote: lateNote, lateEditBy: user.uid, lateEditAt: now }
        : {};

    let payload: MatchLineup;
    if (existingSnap.exists) {
      const existing = existingSnap.data() as MatchLineup;
      payload = {
        ...existing,
        formation: body.formation,
        lineup: body.lineup,
        status,
        ...clearedReviewFields,
        updatedAt: now,
        ...lateFields,
      };
    } else {
      const seeded = seedLineupFromTeam(
        {
          id: body.teamId,
          formation: (teamDoc.formation as string | null) ?? null,
          lineup: (teamDoc.lineup as string[] | null) ?? null,
        },
        { id: body.matchId, leagueId },
        user.uid,
      );
      payload = withSeasonId({
        ...seeded,
        formation: body.formation,
        lineup: body.lineup,
        status,
        createdAt: now,
        updatedAt: now,
        ...lateFields,
      }, seasonId);
    }

    await lineupRef.set(payload, { merge: false });

    return NextResponse.json({ ok: true, matchId: body.matchId, status });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
