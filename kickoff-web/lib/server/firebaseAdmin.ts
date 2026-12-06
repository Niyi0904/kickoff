// lib/server/firebaseAdmin.ts
//
// SERVER ONLY. Never import this module from client code.
// (`server-only` is not installed in this project, so this comment is the guard.)
//
// Reuses the existing Admin SDK singleton in lib/firebaseAdmin.ts, which already
// guards against re-initialising on dev hot reload via getApps().

import { getAdminAuth, getAdminDb } from '../firebaseAdmin';

export const adminAuth = getAdminAuth();
export const adminDb = getAdminDb();
