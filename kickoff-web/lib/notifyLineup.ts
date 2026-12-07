// lib/notifyLineup.ts
// Client-side helper for the lineup notification route. Never throws: a failed
// notification must not roll back the lineup action that already succeeded.

import { auth } from '@/lib/firebase';

export type LineupNotificationEvent = 'submitted' | 'approved' | 'rejected';

export async function notifyLineupEvent(
  event: LineupNotificationEvent,
  matchId: string,
  teamId: string,
): Promise<boolean> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) return false;

    const token = await currentUser.getIdToken();
    const response = await fetch('/api/lineup-notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ event, matchId, teamId }),
    });

    return response.status === 200;
  } catch {
    return false;
  }
}
