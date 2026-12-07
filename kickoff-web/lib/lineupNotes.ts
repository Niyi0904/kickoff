// lib/lineupNotes.ts
// Pure message-building helpers for lineup approval. No React, no Firebase.

export interface ApprovalRequestNoteInput {
  teamName: string;
  homeName: string;
  awayName: string;
  kickoffText: string;
  matchUrl: string;
}

/**
 * Build a short WhatsApp-friendly note asking the league manager to review a
 * submitted lineup. The kickoff is omitted when there is no formatted text.
 */
export function buildApprovalRequestNote({
  teamName,
  homeName,
  awayName,
  kickoffText,
  matchUrl,
}: ApprovalRequestNoteInput): string {
  const kickoff = kickoffText.trim();
  const kickoffPart = kickoff ? ` (${kickoff})` : "";

  return `Hello 👋 ${teamName} has submitted a new lineup for ${homeName} vs ${awayName}${kickoffPart}. Please review and approve it here: ${matchUrl}`;
}
