/**
 * scripts/backfill-league-id.ts
 *
 * Stamps `leagueId` on league-scoped records that are missing it. Records that
 * already carry a non-empty leagueId are NEVER touched, including records that
 * belong to a different league (those are only reported).
 *
 * IMPORTANT ORDERING: run this script BEFORE scripts/backfill-seasons.ts.
 * backfill-seasons.ts skips records that have no leagueId, so those records
 * would never receive a seasonId. Stamp leagueId first, then run the seasons
 * backfill.
 *
 * DRY RUN by default. Writes only with --apply.
 *
 * Usage:
 *   Discovery (prints candidate collections + counts, writes nothing):
 *     npx jiti scripts/backfill-league-id.ts --project <id> --league <leagueId>
 *
 *   Dry run for specific collections:
 *     npx jiti scripts/backfill-league-id.ts \
 *       --project <id> --league <leagueId> \
 *       --collections teams,players,matches
 *
 *   Apply:
 *     npx jiti scripts/backfill-league-id.ts \
 *       --project <id> --league <leagueId> \
 *       --collections teams,players,matches --apply
 *
 * --project is required and has no default: this script must never silently
 * target the production project. It also refuses to run unless
 * settings/{leagueId} exists, so a mistyped league id cannot stamp records with
 * the wrong league.
 */

import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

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

const projectIdInput = argValue('--project');
const leagueIdInput = argValue('--league');
const collectionsArg = argValue('--collections');
const APPLY = process.argv.includes('--apply');

if (!projectIdInput) {
  console.error(
    'Error: --project <id> is required. Refusing to guess a project (especially production).',
  );
  process.exit(1);
}
if (!leagueIdInput) {
  console.error('Error: --league <leagueId> is required.');
  process.exit(1);
}

const projectId: string = projectIdInput;
const leagueId: string = leagueIdInput;

// ─────────────────────────────────────────────────────────────────────────────
// Candidate collections (Step 0 group (a): league-scoped records)
// ─────────────────────────────────────────────────────────────────────────────

const LEAGUE_SCOPED_COLLECTIONS = [
  'teams',
  'players',
  'matches',
  'goals',
  'assists',
  'yellow_cards',
  'red_cards',
  'match_attendance',
  'match_lineups',
  'suspensions',
  'transfers',
  'seasons',
] as const;

type LeagueScopedCollection = (typeof LEAGUE_SCOPED_COLLECTIONS)[number];

const LEAGUE_SCOPED = new Set<string>(LEAGUE_SCOPED_COLLECTIONS);

function parseCollections(raw: string | null): LeagueScopedCollection[] | null {
  if (!raw) return null;
  const names = raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');

  if (names.length === 0) {
    console.error('Error: --collections was provided but is empty.');
    process.exit(1);
  }

  const invalid = names.filter((name) => !LEAGUE_SCOPED.has(name));
  if (invalid.length > 0) {
    console.error(
      `Error: collection(s) not in the league-scoped allowlist: ${invalid.join(', ')}.\n` +
        `Allowed: ${LEAGUE_SCOPED_COLLECTIONS.join(', ')}`,
    );
    process.exit(1);
  }

  return [...new Set(names)] as LeagueScopedCollection[];
}

const selectedCollections = parseCollections(collectionsArg);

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
// Scanning / writing
// ─────────────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 500;
const SAMPLE_LIMIT = 20;

interface CollectionStats {
  collection: string;
  total: number;
  matchingLeague: number;
  diffLeague: number;
  diffLeagueIds: string[];
  missingLeagueId: number;
  missingIds: string[];
  written: number;
}

function isMissingLeagueId(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'string' && value.trim() === '';
}

async function scanCollection(
  collectionName: string,
  write: boolean,
): Promise<CollectionStats> {
  const stats: CollectionStats = {
    collection: collectionName,
    total: 0,
    matchingLeague: 0,
    diffLeague: 0,
    diffLeagueIds: [],
    missingLeagueId: 0,
    missingIds: [],
    written: 0,
  };

  let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    let pageQuery = db
      .collection(collectionName)
      .orderBy('__name__')
      .limit(PAGE_SIZE);
    if (last) pageQuery = pageQuery.startAfter(last);

    const snapshot = await pageQuery.get();
    if (snapshot.empty) break;

    const toStamp: FirebaseFirestore.DocumentReference[] = [];

    for (const doc of snapshot.docs) {
      stats.total += 1;
      const data = doc.data() as Record<string, unknown>;
      const value = data.leagueId;

      if (isMissingLeagueId(value)) {
        stats.missingLeagueId += 1;
        if (stats.missingIds.length < SAMPLE_LIMIT) {
          stats.missingIds.push(doc.id);
        }
        toStamp.push(doc.ref);
      } else if (value === leagueId) {
        stats.matchingLeague += 1;
      } else {
        stats.diffLeague += 1;
        if (stats.diffLeagueIds.length < SAMPLE_LIMIT) {
          stats.diffLeagueIds.push(doc.id);
        }
      }
    }

    if (write && toStamp.length > 0) {
      const batch = db.batch();
      for (const ref of toStamp) batch.update(ref, { leagueId });
      await batch.commit();
      stats.written += toStamp.length;
    }

    last = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.size < PAGE_SIZE) break;
  }

  return stats;
}

// ─────────────────────────────────────────────────────────────────────────────
// Output
// ─────────────────────────────────────────────────────────────────────────────

function printDiscoveryTable(stats: CollectionStats[]): void {
  const header = [
    'collection'.padEnd(20),
    'total'.padStart(7),
    'thisLeague'.padStart(11),
    'otherLeague'.padStart(12),
    'noLeagueId'.padStart(12),
  ].join('  ');
  console.log(header);
  console.log('-'.repeat(header.length));
  for (const row of stats) {
    console.log(
      [
        row.collection.padEnd(20),
        String(row.total).padStart(7),
        String(row.matchingLeague).padStart(11),
        String(row.diffLeague).padStart(12),
        String(row.missingLeagueId).padStart(12),
      ].join('  '),
    );
  }
  const totals = stats.reduce(
    (acc, row) => ({
      total: acc.total + row.total,
      matching: acc.matching + row.matchingLeague,
      diff: acc.diff + row.diffLeague,
      missing: acc.missing + row.missingLeagueId,
    }),
    { total: 0, matching: 0, diff: 0, missing: 0 },
  );
  console.log('-'.repeat(header.length));
  console.log(
    [
      'TOTAL'.padEnd(20),
      String(totals.total).padStart(7),
      String(totals.matching).padStart(11),
      String(totals.diff).padStart(12),
      String(totals.missing).padStart(12),
    ].join('  '),
  );
}

function printSummary(stats: CollectionStats[], write: boolean): void {
  console.log('\n--- SUMMARY ---');
  for (const row of stats) {
    const action = write
      ? `${row.written} stamped`
      : `${row.missingLeagueId} would be stamped`;
    const forced = write ? ` (${row.missingLeagueId} found)` : '';
    console.log(
      `  ${row.collection}: ${row.total} scanned | ${action}${forced} | ` +
        `${row.matchingLeague + row.diffLeague} left alone`,
    );
  }

  const withOtherLeague = stats.filter((row) => row.diffLeague > 0);
  if (withOtherLeague.length > 0) {
    console.log('\nDocuments with a DIFFERENT leagueId (never modified):');
    for (const row of withOtherLeague) {
      console.log(
        `  ${row.collection}: ${row.diffLeague} doc(s) — first ${row.diffLeagueIds.length}: ` +
          row.diffLeagueIds.join(', '),
      );
    }
  } else {
    console.log('\nNo documents belong to a different leagueId.');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('====================================================');
  console.log('LEAGUE ID BACKFILL');
  console.log('====================================================');
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(`League ID: ${leagueId}`);
  console.log(
    isEmulator
      ? 'Targeting FIRESTORE EMULATOR.'
      : 'Targeting the explicitly requested Firebase project.',
  );
  console.log(
    `Mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}${
      selectedCollections ? '' : ' — DISCOVERY'
    }`,
  );
  console.log('Order: run this BEFORE scripts/backfill-seasons.ts.');
  console.log('====================================================\n');

  const settingsSnap = await db.collection('settings').doc(leagueId).get();
  if (!settingsSnap.exists) {
    console.error(
      `Refusing to run: settings/${leagueId} does not exist. ` +
        'A mistyped or unknown league id must never stamp records.',
    );
    process.exit(1);
  }
  console.log(`Verified settings/${leagueId} exists.\n`);

  if (!selectedCollections) {
    console.log('Discovery mode: scanning all league-scoped collections.\n');
    const stats: CollectionStats[] = [];
    for (const collectionName of LEAGUE_SCOPED_COLLECTIONS) {
      stats.push(await scanCollection(collectionName, false));
    }
    printDiscoveryTable(stats);
    console.log(
      '\nDiscovery only — nothing was written. Re-run with --collections <names>' +
        (APPLY ? '' : ' (and optionally --apply)') +
        ' to proceed.',
    );
    return;
  }

  const write = APPLY;
  const stats: CollectionStats[] = [];
  for (const collectionName of selectedCollections) {
    stats.push(await scanCollection(collectionName, write));
  }

  printSummary(stats, write);

  if (write) {
    console.log('\n--- VERIFICATION ---');
    let remaining = 0;
    for (const collectionName of selectedCollections) {
      const check = await scanCollection(collectionName, false);
      remaining += check.missingLeagueId;
    }
    if (remaining === 0) {
      console.log(
        'VERIFICATION PASSED: no selected document is missing leagueId.',
      );
    } else {
      console.error(
        `VERIFICATION FAILED: ${remaining} selected document(s) still missing leagueId.`,
      );
      process.exitCode = 1;
    }
  } else {
    console.log('\nDry run — nothing was written. Re-run with --apply to write.');
  }

  console.log('\n====================================================');
  console.log('League id backfill complete.');
  console.log('Next: run scripts/backfill-seasons.ts.');
  console.log('====================================================');
}

main().catch((error) => {
  console.error('Fatal error executing league id backfill:', error);
  process.exit(1);
});
