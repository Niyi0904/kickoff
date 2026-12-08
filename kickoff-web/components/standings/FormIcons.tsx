import { cn } from "@/lib/utils";
import { buildFormSlots } from "@/lib/standingsView";
import type { FormEntry, FormResult } from "@/lib/teamForm";

const RESULT_CLASSES: Record<FormResult, string> = {
  W: "bg-emerald-500 text-white",
  D: "bg-amber-400 text-amber-950",
  L: "bg-destructive text-white",
};

const RESULT_LABELS: Record<FormResult, string> = {
  W: "Win",
  D: "Draw",
  L: "Loss",
};

export interface FormIconsProps {
  entries: readonly FormEntry[];
  limit?: number;
  className?: string;
}

export function FormIcons({
  entries,
  limit = 5,
  className,
}: FormIconsProps) {
  const slots = buildFormSlots(entries, limit);

  return (
    <div
      className={cn("flex items-center gap-1", className)}
      aria-label={entries.length === 0 ? "No recent form" : "Recent form"}
    >
      {slots.map((entry, index) =>
        entry ? (
          <span
            key={entry.matchId}
            role="img"
            aria-label={RESULT_LABELS[entry.result]}
            title={RESULT_LABELS[entry.result]}
            className={cn(
              "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[10px] font-black leading-none",
              RESULT_CLASSES[entry.result],
            )}
          >
            {entry.result}
          </span>
        ) : (
          <span
            key={`empty-${index}`}
            aria-hidden="true"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-secondary/50 text-[10px] font-black leading-none text-muted-foreground/40"
          >
            –
          </span>
        ),
      )}
    </div>
  );
}
