// lib/server/emailTemplates.ts
//
// Pure email rendering helpers. Keep this module free of Firebase, Node
// mailer, and other server-only imports so it can be unit-tested directly.

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeSubjectPart(value: string): string {
  return escapeHtml(value).replace(/[\r\n]+/g, ' ').trim();
}

interface LayoutInput {
  title: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
}

function renderLayout({
  title,
  bodyHtml,
  ctaLabel,
  ctaUrl,
}: LayoutInput): string {
  const safeTitle = escapeHtml(title);
  const cta =
    ctaLabel && ctaUrl
      ? `<p style="text-align:center;margin:24px 0 8px;">
          <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#f5c22d;color:#0d111a;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">${escapeHtml(ctaLabel)}</a>
        </p>`
      : '';

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body style="margin:0;padding:0;background:#0d111a;font-family:Arial,Helvetica,sans-serif;color:#f5f5f5;line-height:1.6;">
    <div style="max-width:600px;margin:40px auto;background:#111625;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.6);">
      <div style="background:#1f2937;color:#f5f5f5;padding:24px 30px;text-align:center;font-size:20px;font-weight:600;letter-spacing:0.4px;">Kickoff</div>
      <div style="padding:30px;">
        <h1 style="margin:0 0 16px;font-size:20px;line-height:1.4;color:#f5f5f5;">${safeTitle}</h1>
        ${bodyHtml}
        ${cta}
        <p style="margin:24px 0 0;color:#d1d5db;">Regards,<br />Kickoff</p>
      </div>
      <div style="text-align:center;font-size:12px;color:#888;padding:20px;">&copy; 2026 Kickoff. All rights reserved.</div>
    </div>
  </body>
</html>`;
}

export interface LineupEmailData {
  teamName: string;
  homeName: string;
  awayName: string;
  kickoffText: string;
  actionUrl: string;
  changeSummary?: string;
  reason?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
}

function fixtureDetails(data: LineupEmailData): string {
  const kickoff = data.kickoffText
    ? `<br /><strong>Kickoff:</strong> ${escapeHtml(data.kickoffText)}`
    : '';
  return `<p><strong>Fixture:</strong> ${escapeHtml(data.homeName)} vs ${escapeHtml(data.awayName)}${kickoff}</p>`;
}

export function renderLineupSubmittedEmail(
  data: LineupEmailData,
): RenderedEmail {
  const subject = `Lineup approval needed: ${safeSubjectPart(data.teamName)} (${safeSubjectPart(data.homeName)} vs ${safeSubjectPart(data.awayName)})`;
  const changes = data.changeSummary
    ? `<p><strong>Changes:</strong> ${escapeHtml(data.changeSummary)}</p>`
    : '';

  return {
    subject,
    html: renderLayout({
      title: 'Lineup approval required',
      bodyHtml: `<p>Dear League Manager,</p>
<p>A changed lineup has been submitted for approval by ${escapeHtml(data.teamName)}.</p>
${fixtureDetails(data)}
${changes}
<p>Please review the lineup at your earliest convenience.</p>`,
      ctaLabel: 'Review lineup',
      ctaUrl: data.actionUrl,
    }),
  };
}

export function renderLineupApprovedEmail(data: LineupEmailData): RenderedEmail {
  const subject = `Lineup approved: ${safeSubjectPart(data.teamName)} (${safeSubjectPart(data.homeName)} vs ${safeSubjectPart(data.awayName)})`;
  const changes = data.changeSummary
    ? `<p><strong>Changes:</strong> ${escapeHtml(data.changeSummary)}</p>`
    : '';

  return {
    subject,
    html: renderLayout({
      title: 'Lineup approved',
      bodyHtml: `<p>Dear Team Manager,</p>
<p>The lineup for ${escapeHtml(data.teamName)} has been approved and is now the team's current lineup.</p>
${fixtureDetails(data)}
${changes}
<p>You can view the match using the link below.</p>`,
      ctaLabel: 'View match',
      ctaUrl: data.actionUrl,
    }),
  };
}

export function renderLineupRejectedEmail(data: LineupEmailData): RenderedEmail {
  const subject = `Lineup rejected: ${safeSubjectPart(data.teamName)} (${safeSubjectPart(data.homeName)} vs ${safeSubjectPart(data.awayName)})`;
  const reason = data.reason
    ? `<p><strong>Reason:</strong> ${escapeHtml(data.reason)}</p>`
    : '';
  const changes = data.changeSummary
    ? `<p><strong>Changes:</strong> ${escapeHtml(data.changeSummary)}</p>`
    : '';

  return {
    subject,
    html: renderLayout({
      title: 'Lineup rejected',
      bodyHtml: `<p>Dear Team Manager,</p>
<p>The lineup for ${escapeHtml(data.teamName)} was rejected.</p>
${fixtureDetails(data)}
${reason}
${changes}
<p>Please edit the lineup and resubmit it for approval.</p>`,
      ctaLabel: 'Edit lineup',
      ctaUrl: data.actionUrl,
    }),
  };
}
