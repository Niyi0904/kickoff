// app/api/ai/seasons/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { checkApiKey, getSeasons } from '@/lib/ai-access';
import { errorResponse, requireParam } from '../route-helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    checkApiKey(request.headers.get('Authorization'));

    const leagueId = requireParam(request.nextUrl.searchParams, 'leagueId');
    const data = await getSeasons(leagueId);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
