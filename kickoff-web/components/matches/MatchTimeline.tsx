'use client';

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import type { TimelineEvent, UnmatchedAssist } from "@/lib/matchTimeline";

const EVENT_ICON: Record<TimelineEvent["type"], string> = {
  goal: "⚽",
  yellow: "🟨",
  red: "🟥",
};

interface MatchTimelineProps {
  events: TimelineEvent[];
  unmatchedAssists: UnmatchedAssist[];
  homeName: string;
  awayName: string;
}

function minuteLabel(minute: number | null): string {
  return minute === null || minute === undefined ? "-" : `${minute}'`;
}

function EventCard({ event, align }: { event: TimelineEvent; align: "left" | "right" }) {
  return (
    <div className={cn("flex min-w-0 max-w-full", align === "right" ? "justify-end" : "justify-start")}>
      <div className="min-w-0 break-words rounded-xl border border-border bg-background/60 px-3 py-2 text-sm">
        <span className="mr-1.5">{EVENT_ICON[event.type]}</span>
        <span className="font-semibold">{event.playerName}</span>
        {event.assistName && (
          <p className="mt-0.5 text-xs text-muted-foreground">Assist: {event.assistName}</p>
        )}
      </div>
    </div>
  );
}

export function MatchTimeline({ events, unmatchedAssists, homeName, awayName }: MatchTimelineProps) {
  if (events.length === 0 && unmatchedAssists.length === 0) {
    return (
      <div className="glass-card flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border p-10 text-center">
        <span className="text-3xl" aria-hidden>📋</span>
        <p className="text-sm text-muted-foreground">No events recorded for this match.</p>
      </div>
    );
  }

  const teamName = (side: "home" | "away") => (side === "home" ? homeName : awayName);

  return (
    <div className="glass-card rounded-xl border border-border p-4 sm:p-6">
      <div className="relative">
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border" aria-hidden />

        <div className="space-y-5">
          {events.map((event, index) => {
            const isHome = event.side === "home";
            return (
              <motion.div
                key={event.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: index * 0.03 }}
                className="grid grid-cols-[1fr_auto_1fr] items-start gap-3"
              >
                <div className="min-w-0">
                  {isHome ? <EventCard event={event} align="right" /> : null}
                </div>
                <div className="relative z-10 flex shrink-0 flex-col items-center gap-1 pt-1">
                  <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-border bg-background">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                  </span>
                  <span className="text-[10px] font-bold tabular-nums text-muted-foreground">
                    {minuteLabel(event.minute)}
                  </span>
                </div>
                <div className="min-w-0">
                  {!isHome ? <EventCard event={event} align="left" /> : null}
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      {unmatchedAssists.length > 0 && (
        <div className="mt-5 border-t border-border/50 pt-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Assists</p>
          <ul className="space-y-1">
            {unmatchedAssists.map((assist) => (
              <li key={assist.id} className="text-sm text-foreground">
                👟 {assist.playerName} <span className="text-muted-foreground">({teamName(assist.side)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}