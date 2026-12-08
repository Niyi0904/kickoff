import { ChevronDown, ChevronUp, Minus } from "lucide-react";

export function PositionMovement({
  movement,
  weekLabel,
}: {
  movement: number | null;
  weekLabel?: number;
}) {
  if (movement === null) {
    return <span className="inline-flex h-5 w-12 items-center" aria-hidden="true" />;
  }

  const since = weekLabel == null ? "" : ` since match week ${weekLabel}`;
  if (movement > 0) {
    return (
      <span
        className="inline-flex h-5 w-12 items-center justify-center gap-0.5 text-emerald-500"
        aria-label={`Up ${movement} place${movement === 1 ? "" : "s"}${since}`}
        title={`Up ${movement} place${movement === 1 ? "" : "s"}${since}`}
      >
        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="text-[11px] font-bold">{movement}</span>
      </span>
    );
  }
  if (movement < 0) {
    const places = Math.abs(movement);
    return (
      <span
        className="inline-flex h-5 w-12 items-center justify-center gap-0.5 text-destructive"
        aria-label={`Down ${places} place${places === 1 ? "" : "s"}${since}`}
        title={`Down ${places} place${places === 1 ? "" : "s"}${since}`}
      >
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="text-[11px] font-bold">{places}</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex h-5 w-12 items-center justify-center text-muted-foreground"
      aria-label={`No change${since}`}
      title={`No change${since}`}
    >
      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
    </span>
  );
}
