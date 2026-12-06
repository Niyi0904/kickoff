// lib/apiAuth.ts
// Request authentication + authorisation helpers for Node route handlers.

import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, bearerToken } from './firebaseAdmin';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

export interface AuthedUser {
  uid: string;
  role: 'league_manager' | 'team_manager' | 'player' | 'admin' | 'user' | string;
  teamId: string | null;
  leagueId: string | null;
}

export function isLeagueManagerRole(role: string): boolean {
  return role === 'league_manager' || role === 'admin';
}

/** Verify the bearer token and load the caller's role document. */
export async function requireUser(req: Request): Promise<AuthedUser> {
  const token = bearerToken(req);
  if (!token) throw new ApiError(401, 'Missing Authorization bearer token.');

  let uid: string;
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    uid = decoded.uid;
  } catch {
    throw new ApiError(401, 'Invalid or expired session token.');
  }

  const snap = await getAdminDb().doc(`user_roles/${uid}`).get();
  const data = snap.exists ? snap.data() : null;

  return {
    uid,
    role: (data?.role as string) ?? 'player',
    teamId: (data?.teamId as string | null) ?? null,
    leagueId: (data?.leagueId as string | null) ?? null,
  };
}

export function apiErrorResponse(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error('[api] unhandled error:', error);
  return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
}
