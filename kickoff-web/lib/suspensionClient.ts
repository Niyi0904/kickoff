// lib/suspensionClient.ts
// Client helper for requesting a server-side suspension reconcile.
//
// Requests are serialised per league so that rapid sequences (edit match ->
// clear events -> record new stats) always apply in order and the final
// reconcile reflects the final source data.

import { getAuth } from 'firebase/auth';

type ReconcileResponse = Record<string, unknown>;
const queues = new Map<string, Promise<ReconcileResponse | null>>();

export function queueSuspensionReconcile(
  leagueId: string | null | undefined,
  playerIds?: string[],
  matchId?: string,
): Promise<ReconcileResponse | null> {
  const key = leagueId || 'default';
  const previous = queues.get(key) ?? Promise.resolve(null);

  const run = previous
    .catch(() => null)
    .then(async () => {
      const user = getAuth().currentUser;
      if (!user) throw new Error('You must be signed in.');

      const token = await user.getIdToken();
      const res = await fetch('/api/suspensions/reconcile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ leagueId: leagueId ?? undefined, playerIds, matchId }),
      });

      const json = (await res.json().catch(() => ({}))) as ReconcileResponse;
      if (!res.ok) {
        throw new Error(
          typeof json.error === 'string' ? json.error : 'Suspension reconcile failed.',
        );
      }
      return json;
    });

  // Keep the chain alive even when a link fails.
  queues.set(key, run.catch(() => null));
  return run;
}
