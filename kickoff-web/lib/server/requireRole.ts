// lib/server/requireRole.ts
//
// SERVER ONLY. Never import this module from client code.
// (`server-only` is not installed in this project, so this comment is the guard.)

import { adminAuth, adminDb } from './firebaseAdmin';
import { HttpError } from './requireLeagueManager';

export interface AuthenticatedRole {
  uid: string;
  role: string | null;
  teamId: string | null;
  leagueId: string | null;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** Verify the bearer token and return the caller's role document fields. */
export async function requireRole(
  request: Request,
): Promise<AuthenticatedRole> {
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

  return {
    uid,
    role: optionalString(data?.role),
    teamId: optionalString(data?.teamId),
    leagueId: optionalString(data?.leagueId),
  };
}
