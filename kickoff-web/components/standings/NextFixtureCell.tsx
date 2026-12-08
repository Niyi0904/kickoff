import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { NextFixture } from "@/lib/standingsCalc";

export interface NextFixtureTeam {
  id: string;
  name: string;
  abbreviation: string;
  logo?: string | null;
  primaryColor: string;
}

function formatFixtureDate(
  fixture: NextFixture,
  scheduledDate?: string | null,
  time?: string | null,
): string {
  if (fixture.kickoffMs != null) {
    const date = new Date(fixture.kickoffMs);
    const dateText = date.toLocaleDateString(undefined, {
      timeZone: "Africa/Lagos",
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    const timeText = date.toLocaleTimeString(undefined, {
      timeZone: "Africa/Lagos",
      hour: "numeric",
      minute: "2-digit",
    });
    return `${dateText}, ${timeText}`;
  }
  if (scheduledDate) {
    const date = new Date(scheduledDate);
    if (!Number.isNaN(date.getTime())) {
      const dateText = date.toLocaleDateString(undefined, {
        timeZone: "Africa/Lagos",
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      if (time) return `${dateText}, ${time}`;
      return dateText;
    }
  }
  return "Date TBD";
}

export function NextFixtureCell({
  fixture,
  opponent,
  hrefBase,
  scheduledDate,
  time,
}: {
  fixture: NextFixture | null;
  opponent?: NextFixtureTeam | null;
  hrefBase: string;
  scheduledDate?: string | null;
  time?: string | null;
}) {
  if (!fixture) {
    return <span className="text-muted-foreground">-</span>;
  }

  const opponentName = opponent?.name?.trim() || "Unknown team";
  const initials = opponent
    ? (opponent.abbreviation?.trim() || opponent.name.substring(0, 2).toUpperCase())
    : "??";
  const venue = fixture.wasHome ? "Home" : "Away";
  const dateText = formatFixtureDate(fixture, scheduledDate, time);
  const label = `${venue} vs ${opponentName}, ${dateText}`;

  return (
    <Link
      href={`${hrefBase}/${fixture.matchId}`}
      className="inline-flex min-w-[92px] items-center gap-2 rounded-md text-sm font-semibold text-foreground transition-colors hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title={label}
      aria-label={label}
    >
      <Avatar className="h-5 w-5 shrink-0 rounded-md border border-border">
        <AvatarImage src={opponent?.logo || undefined} />
        <AvatarFallback
          style={{ backgroundColor: opponent?.primaryColor || "#52525b" }}
          className="text-[7px] font-bold text-white"
        >
          {initials}
        </AvatarFallback>
      </Avatar>
      <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-secondary text-[9px] font-black">
        {fixture.wasHome ? "H" : "A"}
      </span>
      <span className="hidden min-w-0 truncate sm:block">{opponentName}</span>
    </Link>
  );
}
