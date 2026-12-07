import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';

import { adminAuth, adminDb } from '@/lib/server/firebaseAdmin';
import { renderLineupApprovedEmail, renderLineupRejectedEmail, renderLineupSubmittedEmail } from '@/lib/server/emailTemplates';
import { sendMail } from '@/lib/server/mailer';
import { HttpError } from '@/lib/server/requireLeagueManager';
import { requireRole, type AuthenticatedRole } from '@/lib/server/requireRole';
import { diffLineups } from '@/lib/lineupDiff';
import { resolveKickoffAt, type KickoffInput } from '@/lib/kickoff';
import { matchLineupId, type MatchLineup } from '@/lib/matchLineups';

// Force Node.js runtime — Nodemailer requires it.
export const runtime = 'nodejs';

const MAX_FIELD_LENGTH = 128;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type NotificationEvent = 'submitted' | 'approved' | 'rejected';

interface NotificationBody {
  event: NotificationEvent;
  matchId: string;
  teamId: string;
}

type MatchRecord = KickoffInput & {
  homeTeamId?: unknown;
  awayTeamId?: unknown;
};

interface TeamRecord {
  name?: unknown;
  formation?: unknown;
  lineup?: unknown;
}

const KICKOFF_FORMATTER = new Intl.DateTimeFormat('en-NG', {
  timeZone: 'Africa/Lagos',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return null;
  }
  return email;
}

function parseBody(raw: unknown): NotificationBody {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HttpError(400, 'Invalid notification request.');
  }

  const body = raw as {
    event?: unknown;
    matchId?: unknown;
    teamId?: unknown;
  };
  const event = body.event;
  const matchId = typeof body.matchId === 'string' ? body.matchId : '';
  const teamId = typeof body.teamId === 'string' ? body.teamId : '';

  if (
    event !== 'submitted' &&
    event !== 'approved' &&
    event !== 'rejected'
  ) {
    throw new HttpError(400, 'Invalid notification request.');
  }
  if (
    !matchId ||
    !teamId ||
    matchId.length > MAX_FIELD_LENGTH ||
    teamId.length > MAX_FIELD_LENGTH
  ) {
    throw new HttpError(400, 'Invalid notification request.');
  }

  return { event, matchId, teamId };
}

function isLeagueManagerRole(role: string | null): boolean {
  return role === 'league_manager' || role === 'admin';
}

function assertEventAllowed(
  event: NotificationEvent,
  lineup: MatchLineup,
  caller: AuthenticatedRole,
  matchId: string,
  teamId: string,
): void {
  if (event === 'submitted') {
    if (caller.role !== 'team_manager' || caller.teamId !== teamId) {
      throw new HttpError(403, 'You do not have permission to send this notification.');
    }
    if (lineup.status !== 'pending' || lineup.submittedBy !== caller.uid) {
      throw new HttpError(409, 'The lineup is not in the expected state.');
    }
  } else {
    if (!isLeagueManagerRole(caller.role)) {
      throw new HttpError(403, 'League manager access required.');
    }
    if (event === 'approved') {
      if (lineup.status !== 'confirmed' || lineup.approvedBy !== caller.uid) {
        throw new HttpError(409, 'The lineup is not in the expected state.');
      }
    } else {
      const reason =
        typeof lineup.rejectedReason === 'string'
          ? lineup.rejectedReason.trim()
          : '';
      if (
        lineup.status !== 'draft' ||
        lineup.rejectedBy !== caller.uid ||
        !reason
      ) {
        throw new HttpError(409, 'The lineup is not in the expected state.');
      }
    }
  }

  if (
    caller.leagueId &&
    lineup.leagueId &&
    lineup.leagueId !== caller.leagueId
  ) {
    throw new HttpError(403, 'You do not have permission to send this notification.');
  }

  if (lineup.matchId && lineup.matchId !== matchId) {
    throw new HttpError(409, 'The lineup is not in the expected state.');
  }
  if (lineup.teamId && lineup.teamId !== teamId) {
    throw new HttpError(409, 'The lineup is not in the expected state.');
  }
}

function eventTimestamp(lineup: MatchLineup, event: NotificationEvent): unknown {
  if (event === 'submitted') return lineup.submittedAt;
  if (event === 'approved') return lineup.approvedAt;
  return lineup.rejectedAt;
}

function timestampMillis(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }

  if (typeof value === 'object' && value !== null) {
    const timestampLike = value as {
      toMillis?: unknown;
      seconds?: unknown;
    };
    if (typeof timestampLike.toMillis === 'function') {
      const millis = (timestampLike.toMillis as () => unknown).call(value);
      return typeof millis === 'number' && Number.isFinite(millis) ? millis : null;
    }
    if (
      typeof timestampLike.seconds === 'number' &&
      Number.isFinite(timestampLike.seconds)
    ) {
      return timestampLike.seconds * 1000;
    }
  }

  return null;
}

function formatKickoff(kickoff: Date | null): string {
  if (!kickoff) return 'Kickoff time to be confirmed';
  return KICKOFF_FORMATTER.format(kickoff);
}

async function teamName(teamId: string | null): Promise<string> {
  if (!teamId) return 'Unknown team';
  const snap = await adminDb.collection('teams').doc(teamId).get();
  const name = snap.exists ? snap.data()?.name : null;
  return typeof name === 'string' && name ? name : 'Unknown team';
}

function buildChangeSummary(
  lineup: MatchLineup,
  team: TeamRecord,
): string | undefined {
  try {
    const currentLineup = Array.isArray(team.lineup)
      ? (team.lineup as unknown[]).filter(
          (id): id is string => typeof id === 'string',
        )
      : null;
    const diff = diffLineups(
      {
        formation: typeof team.formation === 'string' ? team.formation : null,
        lineup: currentLineup,
      },
      {
        formation: lineup.formation,
        lineup: lineup.lineup,
      },
      new Map<string, string>(),
    );

    const parts: string[] = [];
    if (diff.formationChanged) {
      parts.push(
        `Formation changed from ${diff.formationFrom || 'not set'} to ${diff.formationTo || 'not set'}.`,
      );
    }
    const count = diff.added.length + diff.removed.length + diff.moved.length;
    if (count > 0) {
      parts.push(`${count} player${count === 1 ? '' : 's'} changed.`);
    }
    return parts.length > 0 ? parts.join(' ') : undefined;
  } catch {
    return undefined;
  }
}

function buildActionUrl(
  event: NotificationEvent,
  matchId: string,
  teamId: string,
): string {
  const base = process.env.NEXT_PUBLIC_APP_URL;
  if (!base) {
    console.error(
      '[lineup-notify] missing environment variable: NEXT_PUBLIC_APP_URL',
    );
    throw new Error('App URL is not configured.');
  }

  const root = base.replace(/\/+$/, '');
  const matchSegment = encodeURIComponent(matchId);
  const teamSegment = encodeURIComponent(teamId);

  if (event === 'submitted') {
    return `${root}/matches/${matchSegment}?review=${teamSegment}`;
  }
  if (event === 'rejected') {
    return `${root}/matches/${matchSegment}?editLineup=${teamSegment}`;
  }
  return `${root}/matches/${matchSegment}`;
}

async function resolveRecipientUids(
  event: NotificationEvent,
  lineup: MatchLineup,
  teamId: string,
): Promise<string[]> {
  const roles = adminDb.collection('user_roles');

  if (event === 'submitted') {
    if (!lineup.leagueId) return [];
    const snap = await roles
      .where('role', '==', 'league_manager')
      .where('leagueId', '==', lineup.leagueId)
      .get();
    return snap.docs.map((doc) => doc.id);
  }

  const snap = await roles
    .where('role', '==', 'team_manager')
    .where('teamId', '==', teamId)
    .get();

  return snap.docs
    .filter((doc) => {
      const recipientLeagueId = doc.data()?.leagueId;
      return (
        !lineup.leagueId ||
        typeof recipientLeagueId !== 'string' ||
        !recipientLeagueId ||
        recipientLeagueId === lineup.leagueId
      );
    })
    .map((doc) => doc.id);
}

async function recipientEmail(uid: string): Promise<string | null> {
  try {
    const userSnap = await adminDb.collection('users').doc(uid).get();
    const stored = userSnap.exists ? userSnap.data()?.email : null;
    const email = normalizeEmail(stored);
    if (email) return email;
  } catch {
    // Fall back to Firebase Auth below.
  }

  try {
    const user = await adminAuth.getUser(uid);
    return normalizeEmail(user.email);
  } catch {
    return null;
  }
}

async function resolveRecipients(
  event: NotificationEvent,
  lineup: MatchLineup,
  teamId: string,
): Promise<string[]> {
  const uids = await resolveRecipientUids(event, lineup, teamId);
  const emails: string[] = [];
  const seen = new Set<string>();

  for (const uid of uids) {
    const email = await recipientEmail(uid);
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
  }

  return emails;
}

export async function POST(request: Request) {
  try {
    const caller = await requireRole(request);
    const body = parseBody(await request.json().catch(() => null));

    const lineupRef = adminDb
      .collection('match_lineups')
      .doc(matchLineupId(body.matchId, body.teamId));
    const lineupSnap = await lineupRef.get();
    if (!lineupSnap.exists) {
      throw new HttpError(404, 'Lineup not found.');
    }

    const lineup = (lineupSnap.data() ?? {}) as MatchLineup;
    assertEventAllowed(
      body.event,
      lineup,
      caller,
      body.matchId,
      body.teamId,
    );

    const eventMillis = timestampMillis(eventTimestamp(lineup, body.event));
    if (eventMillis === null) {
      throw new HttpError(409, 'The lineup is not in the expected state.');
    }

    const recipients = await resolveRecipients(body.event, lineup, body.teamId);
    if (recipients.length === 0) {
      return NextResponse.json({ sent: 0 });
    }

    const [matchSnap, teamSnap] = await Promise.all([
      adminDb.collection('matches').doc(body.matchId).get(),
      adminDb.collection('teams').doc(body.teamId).get(),
    ]);
    if (!matchSnap.exists || !teamSnap.exists) {
      throw new HttpError(500, 'Failed to send notification.');
    }

    const match = (matchSnap.data() ?? {}) as MatchRecord;
    const team = (teamSnap.data() ?? {}) as TeamRecord;
    const [homeName, awayName] = await Promise.all([
      teamName(stringField(match.homeTeamId)),
      teamName(stringField(match.awayTeamId)),
    ]);

    const targetTeamName =
      typeof team.name === 'string' && team.name ? team.name : 'Team';
    const actionUrl = buildActionUrl(body.event, body.matchId, body.teamId);
    const changeSummary =
      body.event === 'submitted' ? buildChangeSummary(lineup, team) : undefined;
    const common = {
      teamName: targetTeamName,
      homeName,
      awayName,
      kickoffText: formatKickoff(resolveKickoffAt(match)),
      actionUrl,
    };

    const email =
      body.event === 'submitted'
        ? renderLineupSubmittedEmail({ ...common, changeSummary })
        : body.event === 'approved'
          ? renderLineupApprovedEmail({ ...common, changeSummary })
          : renderLineupRejectedEmail({
              ...common,
              changeSummary,
              reason:
                typeof lineup.rejectedReason === 'string'
                  ? lineup.rejectedReason
                  : undefined,
            });

    const markerRef = adminDb
      .collection('lineup_notifications')
      .doc(
        `${body.matchId}_${body.teamId}_${body.event}_${eventMillis}`,
      );

    const shouldSend = await adminDb.runTransaction(async (transaction) => {
      const existing = await transaction.get(markerRef);
      if (existing.exists) return false;

      transaction.set(markerRef, {
        matchId: body.matchId,
        teamId: body.teamId,
        event: body.event,
        eventMillis,
        createdBy: caller.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      return true;
    });

    if (!shouldSend) {
      return NextResponse.json({ sent: 0, duplicate: true });
    }

    let sent = 0;
    try {
      for (const to of recipients) {
        await sendMail({
          to,
          subject: email.subject,
          html: email.html,
        });
        sent += 1;
      }
    } catch {
      try {
        await markerRef.delete();
      } catch {
        // Best effort: a failed cleanup should not replace the send error.
      }
      console.error('[lineup-notify] failed to send notification');
      return NextResponse.json(
        { error: 'Failed to send notification' },
        { status: 500 },
      );
    }

    return NextResponse.json({ sent });
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    console.error('[lineup-notify] notification failed');
    return NextResponse.json(
      { error: 'Failed to send notification' },
      { status: 500 },
    );
  }
}
