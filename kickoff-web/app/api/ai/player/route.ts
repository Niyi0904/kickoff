// app/api/ai/player/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getPlayer } from '@/lib/ai-access';
import { errorResponse, readSeason, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const params = request.nextUrl.searchParams;
    const leagueId = requireParam(params, 'leagueId');
    const playerId = requireParam(params, 'playerId');
    const season = readSeason(params);

    const data = await getPlayer(leagueId, playerId, season);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
