/**
 * scripts/check-league.ts
 *
 * READ ONLY. Diagnoses league identity for the AI layer.
 *
 * It reports:
 *   - whether leagues/{leagueId} exists (and safe fields),
 *   - whether settings/{leagueId} exists,
 *   - whether validateLeague() in lib/ai-access.ts would pass for the id,
 *     by replicating those checks exactly (this script must not import the
 *     AI layer):
 *       validateLeague(db, leagueId):
 *         1. settings/league must exist, else `League "${leagueId}" not found.`
 *         2. if leagueId !== 'league', leagues/{leagueId} must exist,
 *            else `League with id "${leagueId}" not found.`
 *
 * Writes nothing.
 *
 * Usage:
 *   npx jiti scripts/check-league.ts --project <id> --league <leagueId>
 *
 * --project is required and has no default: this script must never silently
 * target the production project.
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

const SAFE_VALUE_FIELDS = new Set(['name', 'slug', 'id', 'leagueId', 'status']);

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function describeDocument(label: string, exists: boolean, data: unknown): void {
  console.log(`${label}: ${exists ? 'EXISTS' : 'MISSING'}`);
  if (!exists) return;
  const record = asRecord(data);
  const fields = Object.keys(record).sort();
  console.log(`  fields: ${fields.length > 0 ? fields.join(', ') : '(none)'}`);
  for (const field of fields) {
    if (!SAFE_VALUE_FIELDS.has(field)) continue;
    const value = record[field];
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      console.log(`  ${field}: ${String(value)}`);
    }
  }
}

interface ValidateCheck {
  pass: boolean;
  messages: string[];
}

/**
 * Replicate lib/ai-access.ts validateLeague() exactly:
 *   - settings/league must exist;
 *   - for any id other than the literal 'league', leagues/{id} must exist.
 */
async function replicateValidateLeague(id: string): Promise<ValidateCheck> {
  const messages: string[] = [];
  const singleton = await db.collection('settings').doc('league').get();
  if (!singleton.exists) {
    messages.push(`[FAIL] settings/league is missing → League "${id}" not found.`);
    return { pass: false, messages };
  }
  messages.push('[ok] settings/league exists.');

  if (id !== 'league') {
    const leagueSnap = await db.collection('leagues').doc(id).get();
    if (!leagueSnap.exists) {
      messages.push(
        `[FAIL] leagues/${id} is missing → League with id "${id}" not found.`,
      );
      return { pass: false, messages };
    }
    messages.push(`[ok] leagues/${id} exists.`);
  } else {
    messages.push("[ok] id is the literal 'league' — leagues/{id} check skipped.");
  }

  return { pass: true, messages };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('====================================================');
  console.log('LEAGUE IDENTITY CHECK (read only)');
  console.log('====================================================');
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(`League ID: ${leagueId}`);
  console.log(
    isEmulator
      ? 'Targeting FIRESTORE EMULATOR.'
      : 'Targeting the explicitly requested Firebase project.',
  );
  console.log('====================================================\n');

  const [leagueSnap, primarySettingsSnap, appSettingsSnap] = await Promise.all([
    db.collection('leagues').doc(leagueId).get(),
    db.collection('settings').doc(leagueId).get(),
    db.collection('settings').doc('league').get(),
  ]);

  describeDocument(`leagues/${leagueId}`, leagueSnap.exists, leagueSnap.data());
  console.log('');
  describeDocument(
    `settings/${leagueId}`,
    primarySettingsSnap.exists,
    primarySettingsSnap.data(),
  );
  console.log('');
  describeDocument(
    'settings/league (app singleton used by the AI layer)',
    appSettingsSnap.exists,
    appSettingsSnap.data(),
  );

  console.log('\n--- validateLeague simulation ---');
  const result = await replicateValidateLeague(leagueId);
  for (const message of result.messages) console.log(message);
  console.log(`RESULT: validateLeague would ${result.pass ? 'PASS' : 'FAIL'}.`);

  console.log('\n====================================================');
  console.log('Read-only check complete. Nothing was written.');
  console.log('====================================================');
}

main().catch((error) => {
  console.error('Fatal error running league check:', error);
  process.exit(1);
});
