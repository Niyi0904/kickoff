// scripts/backfillSuspensions.ts
//
// One-off migration for the hardened suspension system:
//   1. Backfill `leagueId` on yellow_cards / red_cards from their match.
//   2. Backfill `leagueId`, `triggerMatchDay`, `triggerKickoffAt` and
//      `triggerTeamId` on suspensions.
//   3. Reconcile every league so suspensions are derived correctly.
//
// Dry run by default. Pass --apply to write. Refuses to run against the live
// project unless FIRESTORE_EMULATOR_HOST is set.

import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { reconcileSuspensionsAdmin } from '../lib/suspensionServer';

const LIVE_PROJECT_ID = 'team-management-7d995';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    let v = trimmed.slice(eqIdx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const rawKey = process.env.FIREBASE_PRIVATE_KEY || '';
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || '';
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '';
const isEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;

if (!isEmulator && projectId === LIVE_PROJECT_ID) {
  console.error(
    `Refusing to run against the live project "${LIVE_PROJECT_ID}". ` +
      'Point FIRESTORE_EMULATOR_HOST at the emulator or use a staging project.',
  );
  process.exit(1);
}
if (!projectId || (!isEmulator && (!rawKey || !clientEmail))) {
  console.error('Missing Firebase credentials (or staging project id) in .env');
  process.exit(1);
}

const app =
  getApps().length > 0
    ? getApps()[0]!
    : initializeApp(
        isEmulator
          ? { projectId }
          : {
              credential: cert({
                projectId,
                clientEmail,
                privateKey: rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
              }),
            },
      );

const db = getFirestore(app);
const APPLY = process.argv.includes('--apply');

function toMillis(value: unknown): number | null {
  if (value == null || typeof value !== 'object') return null;
  const v = value as {
    toMillis?: () => number;
    toDate?: () => Date;
    seconds?: number;
  };
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return null;
}

async function backfillCards(): Promise<{ updated: number; skipped: number }> {
  const matchSnap = await db.collection('matches').get();
  const matches = new Map<string, { leagueId?: string }>();
  matchSnap.docs.forEach((d) => {
    matches.set(d.id, { leagueId: d.data().leagueId });
  });

  let updated = 0;
  let skipped = 0;
  for (const collectionName of ['yellow_cards', 'red_cards']) {
    const snap = await db.collection(collectionName).get();
    let batch = db.batch();
    let pending = 0;

    for (const d of snap.docs) {
      const data = d.data();
      if (data.leagueId) {
        skipped += 1;
        continue;
      }
      const leagueId = matches.get(data.matchId)?.leagueId;
      if (!leagueId) {
        skipped += 1;
        continue;
      }
      if (APPLY) {
        batch.update(d.ref, { leagueId });
        pending += 1;
        if (pending >= 400) {
          await batch.commit();
          batch = db.batch();
          pending = 0;
        }
      }
      updated += 1;
    }
    if (APPLY && pending > 0) await batch.commit();
  }
  return { updated, skipped };
}

async function backfillSuspensions(): Promise<{ updated: number; skipped: number }> {
  const matchSnap = await db.collection('matches').get();
  const matches = new Map<
    string,
    { leagueId?: string; matchDay?: number; kickoffAt?: unknown }
  >();
  matchSnap.docs.forEach((d) => {
    const data = d.data();
    matches.set(d.id, {
      leagueId: data.leagueId,
      matchDay: data.matchDay,
      kickoffAt: data.kickoffAt,
    });
  });

  const snap = await db.collection('suspensions').get();
  let updated = 0;
  let skipped = 0;
  let batch = db.batch();
  let pending = 0;

  for (const d of snap.docs) {
    const data = d.data();
    const match = matches.get(data.triggerMatchId);
    if (!match) {
      skipped += 1;
      continue;
    }
    const updates: Record<string, unknown> = {};
    if (!data.leagueId && match.leagueId) updates.leagueId = match.leagueId;
    if (data.triggerMatchDay == null && match.matchDay != null) {
      updates.triggerMatchDay = match.matchDay;
    }
    if (data.triggerKickoffAt == null) {
      const ms = toMillis(match.kickoffAt);
      if (ms != null) updates.triggerKickoffAt = Timestamp.fromMillis(ms);
    }
    if (!data.status) {
      updates.status = data.active === false ? 'served' : 'active';
    }

    if (Object.keys(updates).length === 0) {
      skipped += 1;
      continue;
    }
    if (APPLY) {
      batch.update(d.ref, updates);
      pending += 1;
      if (pending >= 400) {
        await batch.commit();
        batch = db.batch();
        pending = 0;
      }
    }
    updated += 1;
  }
  if (APPLY && pending > 0) await batch.commit();
  return { updated, skipped };
}

async function main() {
  console.log(`Suspension backfill — ${APPLY ? 'APPLY' : 'DRY RUN'}`);
  console.log(`Project: ${projectId}${isEmulator ? ' (emulator)' : ''}`);

  const cards = await backfillCards();
  console.log(
    `Cards needing leagueId: ${cards.updated} (already ok/skipped: ${cards.skipped})`,
  );

  const suspensions = await backfillSuspensions();
  console.log(
    `Suspensions needing backfill: ${suspensions.updated} (skipped: ${suspensions.skipped})`,
  );

  const matchSnap = await db.collection('matches').get();
  const leagueIds = Array.from(
    new Set(
      matchSnap.docs
        .map((d) => d.data().leagueId as string | undefined)
        .filter((v): v is string => !!v),
    ),
  );

  if (!APPLY) {
    console.log(
      `Would reconcile ${leagueIds.length} league(s): ${leagueIds.join(', ') || '(none)'}`,
    );
    console.log('Re-run with --apply to write changes.');
    return;
  }

  for (const leagueId of leagueIds) {
    const result = await reconcileSuspensionsAdmin({ leagueId });
    console.log(
      `Reconciled ${leagueId}: players=${result.players} created=${result.created} updated=${result.updated} voided=${result.voided}`,
    );
  }
  console.log('Done.');
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
