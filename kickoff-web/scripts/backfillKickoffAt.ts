import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { combineKickoff } from '../lib/kickoff';

// ─────────────────────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────────────────────

const COLLECTION = 'matches';
const BATCH_LIMIT = 400;

// The live project must never be targeted by this script.
const LIVE_PROJECT_ID = 'team-management-7d995';

// ─────────────────────────────────────────────────────────────────────────────
// CREDENTIAL LOADING — identical pattern to other backfill scripts
// ─────────────────────────────────────────────────────────────────────────────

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
    if (!process.env[k]) {
      process.env[k] = v;
    }
  }
}

const rawKey      = process.env.FIREBASE_PRIVATE_KEY            || '';
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL           || '';
const projectId   = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '';
const isEmulator  = !!process.env.FIRESTORE_EMULATOR_HOST;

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

const privateKey = rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n');

const app = getApps().length > 0
  ? getApps()[0]
  : initializeApp(
      isEmulator
        ? { projectId }
        : { credential: cert({ projectId, clientEmail, privateKey }) },
    );
const db = getFirestore(app);

const isApply = process.argv.includes('--apply');

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT
// ─────────────────────────────────────────────────────────────────────────────

interface BackfillCandidate {
  ref: FirebaseFirestore.DocumentReference;
  kickoffAt: Timestamp;
}

async function collectBackfills(): Promise<{
  totalDocs: number;
  candidates: BackfillCandidate[];
  skippedNoDate: number;
  skippedInvalid: number;
}> {
  const snap = await db.collection(COLLECTION).get();
  const candidates: BackfillCandidate[] = [];
  let skippedNoDate = 0;
  let skippedInvalid = 0;

  snap.docs.forEach((doc) => {
    const data = doc.data();
    if (data.kickoffAt != null) return;

    if (!data.scheduledDate) {
      skippedNoDate += 1;
      return;
    }

    const kickoff = combineKickoff(data.scheduledDate, data.time);
    if (!kickoff) {
      skippedInvalid += 1;
      return;
    }

    candidates.push({ ref: doc.ref, kickoffAt: Timestamp.fromDate(kickoff) });
  });

  return { totalDocs: snap.size, candidates, skippedNoDate, skippedInvalid };
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  console.log('====================================================');
  console.log('MATCHES BACKFILL — kickoffAt');
  console.log('====================================================');
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(isEmulator ? 'Targeting FIRESTORE EMULATOR.' : 'Targeting a staging Firebase project.');
  console.log(`Mode: ${isApply ? 'APPLY (Writing to database)' : 'DRY-RUN (No writes)'}`);
  console.log('====================================================\n');

  const audit = await collectBackfills();

  console.log('--- AUDIT PHASE ---');
  console.log(`  • matches: ${audit.totalDocs} total docs | ${audit.candidates.length} missing 'kickoffAt' with a valid date`);
  console.log(`  • skipped: ${audit.skippedNoDate} without scheduledDate | ${audit.skippedInvalid} with an invalid date/time\n`);

  if (!isApply) {
    console.log('====================================================');
    console.log('DRY-RUN SUMMARY');
    console.log('====================================================');
    console.log(`  - for ${audit.candidates.length} matches, would set kickoffAt from scheduledDate + time`);
    console.log('\nTo execute, re-run with:');
    console.log('  node node_modules\\jiti\\lib\\jiti-cli.mjs scripts\\backfillKickoffAt.ts --apply');
    console.log('====================================================\n');
    return;
  }

  console.log('--- BACKFILL PHASE ---');

  if (audit.candidates.length === 0) {
    console.log('  No docs to backfill.');
  } else {
    for (let i = 0; i < audit.candidates.length; i += BATCH_LIMIT) {
      const chunk = audit.candidates.slice(i, i + BATCH_LIMIT);
      const batch = db.batch();
      chunk.forEach((candidate) => batch.update(candidate.ref, { kickoffAt: candidate.kickoffAt }));
      await batch.commit();
      console.log(`    - Committed batch of ${chunk.length} docs (${Math.min(i + BATCH_LIMIT, audit.candidates.length)}/${audit.candidates.length})`);
    }
  }

  console.log('\n--- VERIFICATION PHASE ---');

  const verify = await collectBackfills();
  console.log(`  • matches still missing a backfillable 'kickoffAt': ${verify.candidates.length}`);

  console.log('\n====================================================');
  console.log('FINAL REPORT');
  console.log('====================================================');
  if (verify.candidates.length === 0) {
    console.log(`VERIFICATION PASSED: all ${audit.candidates.length} docs backfilled.`);
  } else {
    console.error(`VERIFICATION FAILURE: ${verify.candidates.length} docs still missing 'kickoffAt'.`);
    process.exitCode = 1;
  }
  console.log('====================================================\n');
}

main().catch((err) => {
  console.error('Fatal error executing backfill:', err);
  process.exit(1);
});
