/**
 * scripts/audit-event-teams.ts
 *
 * READ ONLY by default. Audits which team match events are credited to.
 *
 * For every non-deleted match in the league and the event collections
 * goals / assists / yellow_cards / red_cards / match_attendance (when it has a
 * teamId), it reports:
 *   (a) events whose teamId is neither the match's home nor away team;
 *   (b) events whose player has an attendance record in the same match on a
 *       different side than the event's teamId;
 *   (c) per-match score mismatches: goals per team vs homeScore/awayScore, and
 *       yellow/red counts vs homeYellows/awayYellows/homeReds/awayReds.
 *
 * With --apply-unambiguous it fixes ONLY case (a) events when the same player
 * has an attendance record in that match whose team is the home or away team.
 * Nothing else is written. Batches are capped at 500.
 *
 * Usage:
 *   npx jiti scripts/audit-event-teams.ts --project <id> --league <leagueId>
 *   npx jiti scripts/audit-event-teams.ts --project <id> --league <leagueId> --apply-unambiguous
 *
 * --project is required and has no default. Refuses to run unless
 * settings/{leagueId} exists.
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
const APPLY = process.argv.includes('--apply-unambiguous');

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
// Types / helpers
// ─────────────────────────────────────────────────────────────────────────────

const EVENT_COLLECTIONS = ['goals', 'assists', 'yellow_cards', 'red_cards'] as const;
const ATTENDANCE_COLLECTION = 'match_attendance';

interface MatchInfo {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  homeYellows: number;
  awayYellows: number;
  homeReds: number;
  awayReds: number;
}

interface AttendanceInfo {
  id: string;
  matchId: string;
  playerId: string;
  teamId: string | null;
}

interface ProblemRow {
  kind: 'A' | 'B';
  collection: string;
  matchId: string;
  eventId: string;
  playerId: string;
  currentTeamId: string | null;
  suggestedTeamId: string | null;
}

interface CollectionSummary {
  collection: string;
  total: number;
  caseA: number;
  caseB: number;
  matchMismatches: number;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function isDeleted(record: Record<string, unknown>): boolean {
  return record.deletedAt !== null && record.deletedAt !== undefined;
}

function otherTeamOf(teamId: string, match: MatchInfo): string | null {
  if (teamId === match.homeTeamId) return match.awayTeamId;
  if (teamId === match.awayTeamId) return match.homeTeamId;
  return null;
}

const MAX_PROBLEM_ROWS = 30;

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('====================================================');
  console.log('EVENT TEAM AUDIT');
  console.log('====================================================');
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(`League ID: ${leagueId}`);
  console.log(
    isEmulator
      ? 'Targeting FIRESTORE EMULATOR.'
      : 'Targeting the explicitly requested Firebase project.',
  );
  console.log(`Mode: ${APPLY ? 'APPLY UNAMBIGUOUS (writing)' : 'DRY RUN (no writes)'}`);
  console.log('====================================================\n');

  const settingsSnap = await db.collection('settings').doc(leagueId).get();
  if (!settingsSnap.exists) {
    console.error(
      `Refusing to run: settings/${leagueId} does not exist. A mistyped league id is not audited.`,
    );
    process.exit(1);
  }

  // Matches for this league, excluding soft-deleted.
  const matchesSnap = await db
    .collection('matches')
    .where('leagueId', '==', leagueId)
    .get();
  const matches = new Map<string, MatchInfo>();
  for (const doc of matchesSnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    if (isDeleted(data)) continue;
    const homeTeamId = asString(data.homeTeamId);
    const awayTeamId = asString(data.awayTeamId);
    if (!homeTeamId || !awayTeamId) continue;
    matches.set(doc.id, {
      id: doc.id,
      homeTeamId,
      awayTeamId,
      homeScore: asNumber(data.homeScore),
      awayScore: asNumber(data.awayScore),
      homeYellows: asNumber(data.homeYellows),
      awayYellows: asNumber(data.awayYellows),
      homeReds: asNumber(data.homeReds),
      awayReds: asNumber(data.awayReds),
    });
  }
  console.log(`Matches in league (non-deleted): ${matches.size}`);

  // Attendance evidence: matchId -> playerId -> teamId.
  const attendanceSnap = await db.collection(ATTENDANCE_COLLECTION).get();
  const attendanceByMatchPlayer = new Map<string, Map<string, string>>();
  let attendanceHasTeamId = false;
  const attendance: AttendanceInfo[] = [];
  for (const doc of attendanceSnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    if (!matches.has(asString(data.matchId) ?? '')) continue;
    if (isDeleted(data)) continue;
    const matchId = asString(data.matchId);
    const playerId = asString(data.playerId);
    const teamId = asString(data.teamId) ?? asString(data.team_id_at_match);
    if (!matchId || !playerId) continue;
    if (asString(data.teamId) || asString(data.team_id_at_match)) attendanceHasTeamId = true;
    attendance.push({ id: doc.id, matchId, playerId, teamId });
    if (teamId) {
      let byPlayer = attendanceByMatchPlayer.get(matchId);
      if (!byPlayer) {
        byPlayer = new Map<string, string>();
        attendanceByMatchPlayer.set(matchId, byPlayer);
      }
      byPlayer.set(playerId, teamId);
    }
  }

  const collections: string[] = [...EVENT_COLLECTIONS];
  if (attendanceHasTeamId) collections.push(ATTENDANCE_COLLECTION);

  const summaries: CollectionSummary[] = [];
  const problemRows: ProblemRow[] = [];
  const updates: { ref: FirebaseFirestore.DocumentReference; teamId: string }[] = [];

  for (const collection of collections) {
    const snap = await db.collection(collection).get();
    const summary: CollectionSummary = {
      collection,
      total: 0,
      caseA: 0,
      caseB: 0,
      matchMismatches: 0,
    };

    // Per-match credited counts for score checks.
    const counts = new Map<
      string,
      { homeGoals: number; awayGoals: number; homeYellows: number; awayYellows: number; homeReds: number; awayReds: number }
    >();

    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const matchId = asString(data.matchId);
      if (!matchId) continue;
      const match = matches.get(matchId);
      if (!match) continue;
      if (isDeleted(data)) continue;
      summary.total += 1;

      const playerId = asString(data.playerId) ?? '';
      const teamId = asString(data.teamId);
      const attendanceTeamId = attendanceByMatchPlayer.get(matchId)?.get(playerId) ?? null;
      const suggested = attendanceTeamId && otherTeamOf(attendanceTeamId, match) ? attendanceTeamId : null;

      const validSide = teamId === match.homeTeamId || teamId === match.awayTeamId;
      if (!validSide) {
        summary.caseA += 1;
        problemRows.push({
          kind: 'A',
          collection,
          matchId,
          eventId: doc.id,
          playerId,
          currentTeamId: teamId,
          suggestedTeamId: suggested,
        });
        if (APPLY && suggested) {
          updates.push({ ref: doc.ref, teamId: suggested });
        }
      } else if (attendanceTeamId && otherTeamOf(attendanceTeamId, match) && attendanceTeamId !== teamId) {
        summary.caseB += 1;
        problemRows.push({
          kind: 'B',
          collection,
          matchId,
          eventId: doc.id,
          playerId,
          currentTeamId: teamId,
          suggestedTeamId: attendanceTeamId,
        });
      }

      // Score / card count comparison uses the time-locked team when present.
      const credited = asString(data.team_id_at_match) ?? teamId;
      const bucket = counts.get(matchId) ?? {
        homeGoals: 0,
        awayGoals: 0,
        homeYellows: 0,
        awayYellows: 0,
        homeReds: 0,
        awayReds: 0,
      };
      if (collection === 'goals' || collection === 'assists') {
        if (credited === match.homeTeamId) bucket.homeGoals += 1;
        else if (credited === match.awayTeamId) bucket.awayGoals += 1;
      } else if (collection === 'yellow_cards') {
        if (credited === match.homeTeamId) bucket.homeYellows += 1;
        else if (credited === match.awayTeamId) bucket.awayYellows += 1;
      } else if (collection === 'red_cards') {
        if (credited === match.homeTeamId) bucket.homeReds += 1;
        else if (credited === match.awayTeamId) bucket.awayReds += 1;
      }
      counts.set(matchId, bucket);
    }

    if (collection === 'goals' || collection === 'yellow_cards' || collection === 'red_cards') {
      for (const [matchId, bucket] of counts) {
        const match = matches.get(matchId);
        if (!match) continue;
        const mismatch =
          (collection === 'goals' &&
            (bucket.homeGoals !== match.homeScore || bucket.awayGoals !== match.awayScore)) ||
          (collection === 'yellow_cards' &&
            (bucket.homeYellows !== match.homeYellows || bucket.awayYellows !== match.awayYellows)) ||
          (collection === 'red_cards' &&
            (bucket.homeReds !== match.homeReds || bucket.awayReds !== match.awayReds));
        if (mismatch) {
          summary.matchMismatches += 1;
          if (collection === 'goals') {
            console.log(
              `[score mismatch] match ${matchId}: goals ${bucket.homeGoals}-${bucket.awayGoals} ` +
                `vs score ${match.homeScore}-${match.awayScore}`,
            );
          } else if (collection === 'yellow_cards') {
            console.log(
              `[yellow mismatch] match ${matchId}: ${bucket.homeYellows}-${bucket.awayYellows} ` +
                `vs ${match.homeYellows}-${match.awayYellows}`,
            );
          } else {
            console.log(
              `[red mismatch] match ${matchId}: ${bucket.homeReds}-${bucket.awayReds} ` +
                `vs ${match.homeReds}-${match.awayReds}`,
            );
          }
        }
      }
    }

    summaries.push(summary);
    console.log('');
  }

  // Summary table
  const header = [
    'collection'.padEnd(18),
    'total'.padStart(7),
    'caseA'.padStart(7),
    'caseB'.padStart(7),
    'matchMM'.padStart(9),
  ].join('  ');
  console.log('\n--- SUMMARY ---');
  console.log(header);
  console.log('-'.repeat(header.length));
  for (const row of summaries) {
    console.log(
      [
        row.collection.padEnd(18),
        String(row.total).padStart(7),
        String(row.caseA).padStart(7),
        String(row.caseB).padStart(7),
        String(row.matchMismatches).padStart(9),
      ].join('  '),
    );
  }
  const totals = summaries.reduce(
    (acc, row) => ({
      total: acc.total + row.total,
      caseA: acc.caseA + row.caseA,
      caseB: acc.caseB + row.caseB,
      matchMismatches: acc.matchMismatches + row.matchMismatches,
    }),
    { total: 0, caseA: 0, caseB: 0, matchMismatches: 0 },
  );
  console.log('-'.repeat(header.length));
  console.log(
    [
      'TOTAL'.padEnd(18),
      String(totals.total).padStart(7),
      String(totals.caseA).padStart(7),
      String(totals.caseB).padStart(7),
      String(totals.matchMismatches).padStart(9),
    ].join('  '),
  );

  console.log('\n--- FIRST PROBLEM ROWS (up to 30) ---');
  if (problemRows.length === 0) {
    console.log('No case (a) or case (b) problems found.');
  } else {
    for (const row of problemRows.slice(0, MAX_PROBLEM_ROWS)) {
      console.log(
        `[${row.kind}] ${row.collection} match=${row.matchId} event=${row.eventId} ` +
          `player=${row.playerId} current=${row.currentTeamId ?? '(none)'} ` +
          `suggested=${row.suggestedTeamId ?? '(none)'}`,
      );
    }
    if (problemRows.length > MAX_PROBLEM_ROWS) {
      console.log(`... ${problemRows.length - MAX_PROBLEM_ROWS} more problem rows not shown.`);
    }
  }

  if (APPLY) {
    let written = 0;
    for (let i = 0; i < updates.length; i += 500) {
      const chunk = updates.slice(i, i + 500);
      const batch = db.batch();
      for (const update of chunk) {
        batch.update(update.ref, { teamId: update.teamId });
      }
      await batch.commit();
      written += chunk.length;
    }
    console.log(
      `\nApplied unambiguous fixes: ${written} event(s) updated (of ${updates.length} eligible).`,
    );
  } else {
    console.log('\nDry run — nothing was written. Use --apply-unambiguous to fix case (a) with attendance evidence.');
  }

  console.log('\n====================================================');
  console.log('Audit complete.');
  console.log('====================================================');
}

main().catch((error) => {
  console.error('Fatal error executing event team audit:', error);
  process.exit(1);
});
