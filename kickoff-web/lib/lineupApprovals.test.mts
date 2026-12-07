import test from "node:test";
import assert from "node:assert/strict";
import {
  describeLockCountdown,
  sortPendingByKickoff,
} from "./lineupApprovals.ts";

test("sortPendingByKickoff sorts dated items first and missing dates by submission", () => {
  const early = new Date("2026-04-01T10:00:00Z");
  const later = new Date("2026-04-02T10:00:00Z");
  const olderSubmission = new Date("2026-03-01T10:00:00Z");
  const newerSubmission = new Date("2026-03-02T10:00:00Z");
  const items = [
    { id: "missing-new", submittedAt: newerSubmission },
    { id: "later", kickoffAt: later, submittedAt: olderSubmission },
    { id: "missing-old", kickoffAt: null, submittedAt: olderSubmission },
    { id: "early", kickoffAt: early, submittedAt: newerSubmission },
  ];

  assert.deepEqual(
    sortPendingByKickoff(items).map((item) => item.id),
    ["early", "later", "missing-old", "missing-new"],
  );
});

test("describeLockCountdown formats days and hours", () => {
  const now = new Date("2026-04-01T00:00:00Z");
  const lockAt = new Date(now.getTime() + (3 * 24 + 4) * 60 * 60 * 1000);
  const kickoffAt = new Date(lockAt.getTime() + 24 * 60 * 60 * 1000);

  assert.deepEqual(describeLockCountdown(kickoffAt, now, 24), {
    label: "Locks in 3d 4h",
    urgent: false,
    locked: false,
  });
});

test("describeLockCountdown formats hours and minutes", () => {
  const now = new Date("2026-04-01T00:00:00Z");
  const lockAt = new Date(now.getTime() + (5 * 60 + 20) * 60 * 1000);
  const kickoffAt = new Date(lockAt.getTime() + 24 * 60 * 60 * 1000);

  assert.equal(describeLockCountdown(kickoffAt, now, 24).label, "Locks in 5h 20m");
});

test("describeLockCountdown formats minutes only", () => {
  const now = new Date("2026-04-01T00:00:00Z");
  const kickoffAt = new Date(now.getTime() + 24 * 60 * 60 * 1000 + 12 * 60 * 1000);

  assert.equal(describeLockCountdown(kickoffAt, now, 24).label, "Locks in 12m");
});

test("six hours remaining is not urgent", () => {
  const now = new Date("2026-04-01T00:00:00Z");
  const kickoffAt = new Date(now.getTime() + 30 * 60 * 60 * 1000);

  assert.equal(describeLockCountdown(kickoffAt, now, 24).urgent, false);
});

test("no kickoff time is informational and unlocked", () => {
  assert.deepEqual(
    describeLockCountdown(null, new Date("2026-04-01T00:00:00Z"), 24),
    { label: "No kickoff time", urgent: false, locked: false },
  );
});

test("the lock moment and one minute before it are handled exactly", () => {
  const lockAt = new Date("2026-04-01T00:00:00Z");
  const kickoffAt = new Date(lockAt.getTime() + 24 * 60 * 60 * 1000);

  assert.deepEqual(describeLockCountdown(kickoffAt, lockAt, 24), {
    label: "Locked",
    urgent: true,
    locked: true,
  });
  assert.deepEqual(
    describeLockCountdown(kickoffAt, new Date(lockAt.getTime() - 60_000), 24),
    { label: "Locks in 1m", urgent: true, locked: false },
  );
});
