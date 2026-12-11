// app/api/ai/match/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getMatch } from '@/lib/ai-access';
import { errorResponse, readSeason, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const params = request.nextUrl.searchParams;
    const leagueId = requireParam(params, 'leagueId');
    const matchId = requireParam(params, 'matchId');
    const season = readSeason(params);

    const data = await getMatch(leagueId, matchId, season);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
