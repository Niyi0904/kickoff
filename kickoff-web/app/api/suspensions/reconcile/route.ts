// app/api/suspensions/reconcile/route.ts
import { NextResponse } from 'next/server';
import {
  ApiError,
  apiErrorResponse,
  isLeagueManagerRole,
  requireUser,
} from '@/lib/apiAuth';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { reconcileSuspensionsAdmin } from '@/lib/suspensionServer';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    if (!isLeagueManagerRole(user.role)) {
      throw new ApiError(403, 'League manager access required.');
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    let leagueId = typeof body.leagueId === 'string' ? body.leagueId : null;
    if (!leagueId && typeof body.matchId === 'string') {
      const match = await getAdminDb().doc(`matches/${body.matchId}`).get();
      leagueId = (match.data()?.leagueId as string | undefined) ?? null;
    }
    leagueId = leagueId ?? user.leagueId;
    if (!leagueId) throw new ApiError(400, 'leagueId is required.');

    if (user.role !== 'admin' && user.leagueId && user.leagueId !== leagueId) {
      throw new ApiError(403, 'You can only reconcile your own league.');
    }

    const playerIds = Array.isArray(body.playerIds)
      ? body.playerIds.filter((v): v is string => typeof v === 'string' && !!v)
      : undefined;

    const result = await reconcileSuspensionsAdmin({ leagueId, playerIds });
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
