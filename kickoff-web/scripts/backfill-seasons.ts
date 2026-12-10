/**
 * scripts/backfill-seasons.ts
 *
 * Creates the league's first season, links it from settings.currentSeasonId,
 * and stamps `seasonId` on existing season-scoped documents.
 *
 * DRY RUN by default. Writes only with --apply.
 *
 * Usage:
 *   npx jiti scripts/backfill-seasons.ts --project <id> --league <leagueId>
 *   npx jiti scripts/backfill-seasons.ts --project <id> --league <leagueId> --apply
 *
 * --project is required and has no default: this script must never silently
 * target the production project.
 */

import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import {
  FieldPath,
  FieldValue,
  getFirestore,
} from 'firebase-admin/firestore';
import {
  SEASON_SCOPED_COLLECTIONS,
  defaultSeasonName,
  deriveSeasonStartDate,
} from '../lib/seasons';

// ─────────────────────────────────────────────────────────────────────────────
// Arguments
// ─────────────────────────────────────────────────────────────────────────────

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return null;
  return value.trim() || null;
}

const projectId = argValue('--project');
const leagueId = argValue('--league');
const APPLY = process.argv.includes('--apply');

if (!projectId) {
  console.error(
    'Error: --project <id> is required. Refusing to guess a project (especially production).',
  );
  process.exit(1);
}
if (!leagueId) {
  console.error('Error: --league <leagueId> is required.');
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Credentials — same pattern as the other scripts in this directory
// ─────────────────────────────────────────────────────────────────────────────

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const rawKey = process.env.FIREBASE_PRIVATE_KEY || '';
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || '';
const isEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;

if (!isEmulator && (!rawKey || !clientEmail)) {
  console.error(
    'Missing Firebase Admin credentials (FIREBASE_PRIVATE_KEY / FIREBASE_CLIENT_EMAIL) in .env.',
  );
  process.exit(1);
}

const privateKey = rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n');

const app =
  getApps().length > 0
    ? getApps()[0]!
    : initializeApp(
        isEmulator
          ? { projectId }
          : { credential: cert({ projectId, clientEmail, privateKey }) },
      );
const db = getFirestore(app);

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 500;
const APP_SETTINGS_ID = 'league';

interface CollectionStats {
  collection: string;
  totalForLeague: number;
  alreadyLabelled: number;
  labelledNow: number;
  skippedNoLeagueId: string[];
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function readCurrentSeasonId(snap: FirebaseFirestore.DocumentSnapshot): string | null {
  return snap.exists ? nonEmptyString(snap.data()?.currentSeasonId) : null;
}

async function scanCollection(
  collectionName: string,
  seasonId: string | null,
  write: boolean,
): Promise<CollectionStats> {
  const stats: CollectionStats = {
    collection: collectionName,
    totalForLeague: 0,
    alreadyLabelled: 0,
    labelledNow: 0,
    skippedNoLeagueId: [],
  };

  let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    let pageQuery = db
      .collection(collectionName)
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE);
    if (last) pageQuery = pageQuery.startAfter(last);

    const snapshot = await pageQuery.get();
    if (snapshot.empty) break;

    const toUpdate: FirebaseFirestore.DocumentReference[] = [];
    for (const doc of snapshot.docs) {
      const data = doc.data();
      const docLeagueId = nonEmptyString(data.leagueId);

      if (!docLeagueId) {
        stats.skippedNoLeagueId.push(doc.id);
        continue;
      }
      if (docLeagueId !== leagueId) continue;

      stats.totalForLeague += 1;
      const existingSeasonId = nonEmptyString(data.seasonId);
      if (existingSeasonId) {
        stats.alreadyLabelled += 1;
      } else {
        stats.labelledNow += 1;
        toUpdate.push(doc.ref);
      }
    }

    if (write && seasonId && toUpdate.length > 0) {
      const batch = db.batch();
      toUpdate.forEach((ref) => batch.update(ref, { seasonId }));
      await batch.commit();
    }

    last = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.size < PAGE_SIZE) break;
  }

  return stats;
}

function printStatsTable(stats: CollectionStats[]): void {
  const header = [
    'collection'.padEnd(20),
    'total'.padStart(7),
    'already'.padStart(9),
    'labelled'.padStart(10),
    'skipped'.padStart(9),
  ].join('  ');
  console.log(header);
  console.log('-'.repeat(header.length));
  for (const row of stats) {
    console.log(
      [
        row.collection.padEnd(20),
        String(row.totalForLeague).padStart(7),
        String(row.alreadyLabelled).padStart(9),
        String(row.labelledNow).padStart(10),
        String(row.skippedNoLeagueId.length).padStart(9),
      ].join('  '),
    );
  }
  const totals = stats.reduce(
    (acc, row) => ({
      total: acc.total + row.totalForLeague,
      already: acc.already + row.alreadyLabelled,
      labelled: acc.labelled + row.labelledNow,
      skipped: acc.skipped + row.skippedNoLeagueId.length,
    }),
    { total: 0, already: 0, labelled: 0, skipped: 0 },
  );
  console.log('-'.repeat(header.length));
  console.log(
    [
      'TOTAL'.padEnd(20),
      String(totals.total).padStart(7),
      String(totals.already).padStart(9),
      String(totals.labelled).padStart(10),
      String(totals.skipped).padStart(9),
    ].join('  '),
  );
}

function printSkipped(stats: CollectionStats[]): void {
  const withSkipped = stats.filter((row) => row.skippedNoLeagueId.length > 0);
  if (withSkipped.length === 0) {
    console.log('No documents with a missing leagueId.');
    return;
  }
  console.log('\nDocuments with no leagueId (NOT modified):');
  for (const row of withSkipped) {
    console.log(`  ${row.collection}: ${row.skippedNoLeagueId.join(', ')}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('====================================================');
  console.log('SEASONS BACKFILL');
  console.log('====================================================');
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(`League ID: ${leagueId}`);
  console.log(
    isEmulator
      ? 'Targeting FIRESTORE EMULATOR.'
      : 'Targeting the explicitly requested Firebase project.',
  );
  console.log(`Mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}`);
  console.log('====================================================\n');

  const primarySettingsRef = db.doc(`settings/${leagueId}`);
  const appSettingsRef = db.doc(`settings/${APP_SETTINGS_ID}`);
  const mirrorToAppSettings = leagueId !== APP_SETTINGS_ID;

  const [primarySettingsSnap, appSettingsSnap] = await Promise.all([
    primarySettingsRef.get(),
    mirrorToAppSettings ? appSettingsRef.get() : Promise.resolve(null),
  ]);

  const settingsData = primarySettingsSnap.exists
    ? primarySettingsSnap.data()
    : appSettingsSnap?.exists
      ? appSettingsSnap.data()
      : undefined;

  const existingSeasonId =
    readCurrentSeasonId(primarySettingsSnap) ??
    (appSettingsSnap ? readCurrentSeasonId(appSettingsSnap) : null);

  let seasonId: string | null = null;
  let wouldCreate = false;

  if (existingSeasonId) {
    const existingSeasonSnap = await db.doc(`seasons/${existingSeasonId}`).get();
    if (existingSeasonSnap.exists) {
      const seasonLeagueId = nonEmptyString(existingSeasonSnap.data()?.leagueId);
      if (!seasonLeagueId || seasonLeagueId === leagueId) {
        seasonId = existingSeasonId;
        console.log(`Reusing existing season: ${seasonId}`);
      } else {
        console.warn(
          `settings.currentSeasonId points at ${existingSeasonId}, which belongs to league "${seasonLeagueId}". Creating a new season instead.`,
        );
      }
    } else {
      console.warn(
        `settings.currentSeasonId points at ${existingSeasonId}, but that season document does not exist. Creating a new season.`,
      );
    }
  }

  if (!seasonId) {
    const matchesSnap = await db
      .collection('matches')
      .where('leagueId', '==', leagueId)
      .get();
    const scheduledDates = matchesSnap.docs.map((doc) => {
      const value = doc.data().scheduledDate;
      return typeof value === 'string' ? value : null;
    });
    const startDate = deriveSeasonStartDate(scheduledDates);
    const name = defaultSeasonName(
      typeof settingsData?.seasonName === 'string'
        ? settingsData.seasonName
        : undefined,
    );

    wouldCreate = true;
    console.log(`Would create season "${name}" with startDate ${startDate ?? '(none)'}.`);

    if (APPLY) {
      const seasonRef = db.collection('seasons').doc();
      await seasonRef.set({
        leagueId,
        name,
        status: 'active',
        startDate,
        endDate: null,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: 'backfill-script',
        closedAt: null,
        closedBy: null,
      });
      seasonId = seasonRef.id;
      wouldCreate = false;
      console.log(`Created season: ${seasonId}`);
    }
  }

  const effectiveSeasonId = seasonId;

  if (APPLY && effectiveSeasonId) {
    await primarySettingsRef.set(
      { currentSeasonId: effectiveSeasonId },
      { merge: true },
    );
    if (mirrorToAppSettings) {
      await appSettingsRef.set(
        { currentSeasonId: effectiveSeasonId },
        { merge: true },
      );
    }
    console.log(
      mirrorToAppSettings
        ? `Set currentSeasonId on settings/${leagueId} and settings/${APP_SETTINGS_ID}.`
        : `Set currentSeasonId on settings/${leagueId}.`,
    );
  } else if (wouldCreate) {
    console.log(
      mirrorToAppSettings
        ? `Would set currentSeasonId on settings/${leagueId} and settings/${APP_SETTINGS_ID}.`
        : `Would set currentSeasonId on settings/${leagueId}.`,
    );
  }

  console.log('\n--- DOCUMENT SCAN ---');
  const stats: CollectionStats[] = [];
  for (const collectionName of SEASON_SCOPED_COLLECTIONS) {
    const result = await scanCollection(
      collectionName,
      effectiveSeasonId,
      APPLY && Boolean(effectiveSeasonId),
    );
    stats.push(result);
    console.log(
      `  ${collectionName}: ${result.totalForLeague} for league | ` +
        `${result.alreadyLabelled} already | ${result.labelledNow} ${
          APPLY ? 'labelled now' : 'would be labelled'
        } | ${result.skippedNoLeagueId.length} no leagueId`,
    );
  }

  console.log('\n--- SUMMARY ---');
  printStatsTable(stats);
  printSkipped(stats);

  if (APPLY && effectiveSeasonId) {
    console.log('\n--- VERIFICATION ---');
    let remaining = 0;
    for (const collectionName of SEASON_SCOPED_COLLECTIONS) {
      const result = await scanCollection(collectionName, effectiveSeasonId, false);
      remaining += result.labelledNow;
    }
    if (remaining === 0) {
      console.log('VERIFICATION PASSED: no document for this league is missing seasonId.');
    } else {
      console.error(`VERIFICATION FAILED: ${remaining} documents still missing seasonId.`);
      process.exitCode = 1;
    }
  }

  console.log('\n====================================================');
  console.log(`Season id: ${effectiveSeasonId ?? '(dry run — not created)'}`);
  console.log('====================================================');
}

main().catch((error) => {
  console.error('Fatal error executing seasons backfill:', error);
  process.exit(1);
});
