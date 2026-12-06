import nodemailer from 'nodemailer';
import { NextRequest, NextResponse } from 'next/server';
import { HttpError, requireLeagueManager } from '@/lib/server/requireLeagueManager';
import { adminDb } from '@/lib/server/firebaseAdmin';

// Force Node.js runtime — Nodemailer requires it
export const runtime = 'nodejs';

const FROM_NAME = 'Team Management';
const EMAIL_SUBJECT = "🎉 You're Invited to Join Team Management";
const MAX_EMAIL_LENGTH = 254;
const MAX_INVITE_CODE_LENGTH = 64;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Roles the app recognises. Invite creation currently offers league_manager and
// player, but legacy/admin roles are accepted by the same rules as a manager.
const KNOWN_ROLES = new Set([
  'league_manager',
  'team_manager',
  'player',
  'admin',
  'user',
]);

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER!,
    pass: process.env.EMAIL_PASS!,
  },
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function POST(request: NextRequest) {
  try {
    const { leagueId } = await requireLeagueManager(request);

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw new HttpError(400, 'A valid invite code is required.');
    }

    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new HttpError(400, 'A valid invite code is required.');
    }

    const body = raw as { inviteCode?: unknown; email?: unknown };
    const inviteCode =
      typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';

    if (!inviteCode || inviteCode.length > MAX_INVITE_CODE_LENGTH) {
      throw new HttpError(400, 'A valid invite code is required.');
    }

    const inviteSnap = await adminDb
      .collection('user_invites')
      .doc(inviteCode)
      .get();

    if (!inviteSnap.exists) {
      throw new HttpError(404, 'Invite not found.');
    }

    const invite = inviteSnap.data() ?? {};

    if (invite.used) {
      throw new HttpError(409, 'This invite has already been used.');
    }

    const inviteLeagueId =
      typeof invite.leagueId === 'string' && invite.leagueId
        ? invite.leagueId
        : null;

    if (inviteLeagueId && leagueId && inviteLeagueId !== leagueId) {
      throw new HttpError(403, 'You do not have permission to send this invite.');
    }

    const storedEmail =
      typeof invite.email === 'string' ? invite.email.trim() : '';
    if (
      !storedEmail ||
      storedEmail.length > MAX_EMAIL_LENGTH ||
      !EMAIL_PATTERN.test(storedEmail)
    ) {
      throw new HttpError(400, 'The invite has an invalid email address.');
    }

    if (body.email !== undefined && body.email !== null) {
      if (
        typeof body.email !== 'string' ||
        body.email.trim().toLowerCase() !== storedEmail.toLowerCase()
      ) {
        throw new HttpError(400, 'The email does not match this invite.');
      }
    }

    const storedRole = typeof invite.role === 'string' ? invite.role : '';
    if (!KNOWN_ROLES.has(storedRole)) {
      throw new HttpError(400, 'The invite has an invalid role.');
    }

    const missingEnv = ['EMAIL_USER', 'EMAIL_PASS', 'NEXT_PUBLIC_APP_URL'].filter(
      (name) => !process.env[name],
    );
    if (missingEnv.length > 0) {
      console.error(
        `[send-invite] missing environment variables: ${missingEnv.join(', ')}`,
      );
      return NextResponse.json(
        { error: 'Failed to send email' },
        { status: 500 }
      );
    }

    const signupUrl = `${process.env.NEXT_PUBLIC_APP_URL}/auth?inviteCode=${encodeURIComponent(inviteCode)}`;
    const safeRole = escapeHtml(storedRole);
    const safeInviteCode = escapeHtml(inviteCode);
    const safeSignupUrl = escapeHtml(signupUrl);

    const html = `
<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Invite to Kickoff</title>
    <style>
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap');
      body {
        margin:0;
        padding:0;
        background: #0d111a;
        font-family: 'Inter', sans-serif;
        color: #f5f5f5;
        line-height:1.6;
      }
      .wrapper {
        max-width:600px;
        margin:40px auto;
        background: rgba(17,22,37,0.8);
        backdrop-filter: blur(10px);
        border-radius:12px;
        overflow:hidden;
        box-shadow:0 8px 32px rgba(0,0,0,0.6);
      }
      .header {
        background:#1fad66;
        color:#fff;
        padding:30px;
        text-align:center;
        font-size:24px;
        font-weight:600;
      }
      .content {
        padding:30px;
      }
      .invite-code {
        background:#111625;
        color:#f5c22d;
        padding:15px;
        border-radius:8px;
        text-align:center;
        font-family:monospace;
        font-size:20px;
        letter-spacing:2px;
        margin:20px 0;
      }
      .btn {
        display:inline-block;
        background:#f5c22d;
        color:#0d111a;
        padding:12px 24px;
        border-radius:6px;
        text-decoration:none;
        font-weight:600;
        margin-top:10px;
      }
      .footer {
        text-align:center;
        font-size:12px;
        color:#888;
        padding:20px;
      }
    </style>
  </head>
  <body>
    <div class="wrapper">
      <div class="header">🎉 You're Invited!</div>
      <div class="content">
        <p>Hi,</p>
        <p>You've been invited to join our Team Management system as a <strong>${safeRole}</strong>.</p>
        <p>Use the invite code below to create your account:</p>
        <div class="invite-code">${safeInviteCode}</div>
        <p style="text-align:center;">
          <a href="${safeSignupUrl}" class="btn">Sign Up Now</a>
        </p>
        <p>Or visit: <strong>${safeSignupUrl}</strong></p>
        <p style="margin-top:30px;">If you have any questions, please contact the admin.</p>
      </div>
      <div class="footer">© 2026 Kickoff. All rights reserved.</div>
    </div>
  </body>
</html>
`;

    await transporter.sendMail({
      from: `"${FROM_NAME}" <${process.env.EMAIL_USER}>`,
      to: storedEmail,
      subject: EMAIL_SUBJECT,
      html,
    });

    return NextResponse.json(
      { success: true, message: 'Invite sent successfully' },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error('[send-invite] failed to send invite email:', error);
    return NextResponse.json(
      { error: 'Failed to send email' },
      { status: 500 }
    );
  }
}
