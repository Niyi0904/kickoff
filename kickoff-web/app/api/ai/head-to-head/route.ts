// app/api/ai/head-to-head/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getHeadToHead } from '@/lib/ai-access';
import { errorResponse, readSeason, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const params = request.nextUrl.searchParams;
    const leagueId = requireParam(params, 'leagueId');
    const teamAId = requireParam(params, 'teamAId');
    const teamBId = requireParam(params, 'teamBId');
    const season = readSeason(params);

    const data = await getHeadToHead(leagueId, teamAId, teamBId, season);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
