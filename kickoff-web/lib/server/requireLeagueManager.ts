// lib/server/requireLeagueManager.ts
//
// SERVER ONLY. Never import this module from client code.
// (`server-only` is not installed in this project, so this comment is the guard.)

import { adminAuth, adminDb } from './firebaseAdmin';

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

// Matches firestore.rules isLeagueManager(): league_manager OR legacy admin.
const LEAGUE_MANAGER_ROLES = new Set(['league_manager', 'admin']);

export async function requireLeagueManager(
  request: Request,
): Promise<{ uid: string; leagueId: string | null }> {
  const header = request.headers.get('authorization');
  if (!header) throw new HttpError(401, 'Authentication required.');

  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!bearer) throw new HttpError(401, 'Authentication required.');

  let uid: string;
  try {
    const decoded = await adminAuth.verifyIdToken(bearer[1]);
    uid = decoded.uid;
  } catch {
    throw new HttpError(401, 'Authentication required.');
  }

  const snap = await adminDb.collection('user_roles').doc(uid).get();
  const data = snap.exists ? snap.data() : null;
  const role = data?.role;

  if (typeof role !== 'string' || !LEAGUE_MANAGER_ROLES.has(role)) {
    throw new HttpError(403, 'League manager access required.');
  }

  const leagueId = data?.leagueId;
  return {
    uid,
    leagueId: typeof leagueId === 'string' && leagueId ? leagueId : null,
  };
}
