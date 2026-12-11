// app/api/ai/team-form/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getTeamForm } from '@/lib/ai-access';
import { errorResponse, readLimit, readSeason, readVenue, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const params = request.nextUrl.searchParams;
    const leagueId = requireParam(params, 'leagueId');
    const teamId = requireParam(params, 'teamId');
    const season = readSeason(params);

    const data = await getTeamForm(
      leagueId,
      teamId,
      readLimit(params, 5),
      season,
      readVenue(params),
    );
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
