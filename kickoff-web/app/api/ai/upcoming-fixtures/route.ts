// app/api/ai/upcoming-fixtures/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getUpcomingFixtures } from '@/lib/ai-access';
import { errorResponse, readLimit, readSeason, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const params = request.nextUrl.searchParams;
    const leagueId = requireParam(params, 'leagueId');
    const season = readSeason(params);

    const data = await getUpcomingFixtures(leagueId, readLimit(params), season);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
