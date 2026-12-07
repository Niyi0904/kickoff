"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "framer-motion";
import { Download, RefreshCw, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/app/hooks/use-toast";
import type { PitchTeam } from "@/lib/matchPitch";
import { pickAwayColor } from "@/lib/matchPitch";
import { FlatPitch, TeamHalfLabel } from "@/components/matches/FlatPitch";
import { FormationExportCard } from "@/components/matches/FormationExportCard";
import { buildFormationFilename } from "@/lib/exportFormation";
import {
  canShareFiles,
  downloadBlob,
  exportNodeToBlob,
  shareFile,
} from "@/lib/client/exportImage";

type PitchMode = "3d" | "2d";
type ExportAction = "download" | "share";

const NEUTRAL_COLOR = "#e5e7eb";
const MODE_STORAGE_KEY = "kickoff-match-pitch-mode";

function subscribeToPitchPreferences(onChange: () => void): () => void {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  window.addEventListener("resize", onChange);
  window.addEventListener("storage", onChange);
  reducedMotion.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    window.removeEventListener("storage", onChange);
    reducedMotion.removeEventListener("change", onChange);
  };
}

function preferredMode(): PitchMode {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "2d" || saved === "3d") return saved;
  } catch {
    // Storage is optional; use the browser defaults.
  }
  return window.innerWidth < 640 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "2d"
    : "3d";
}

function preferredNames(): boolean {
  return window.innerWidth >= 640;
}

function savePreference(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage is optional; the component state still applies.
  }
}

const MatchPitch3D = dynamic(
  () =>
    import("@/components/formation/Pitch3D").then((module) => module.MatchPitch3D),
  {
    ssr: false,
    loading: () => (
      <div className="aspect-[4/5] w-full animate-pulse rounded-xl border border-border/50 bg-[#07130f] sm:aspect-[3/4]" />
    ),
  },
);

function TeamLegend({ team }: { team: PitchTeam | null }) {
  if (!team) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/30"
        style={{ backgroundColor: team.color }}
      />
      <span className="truncate font-semibold">{team.teamName}</span>
      <span className="shrink-0 text-muted-foreground">{team.formationLabel}</span>
    </div>
  );
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function resolveAppHost(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      return new URL(configured).host;
    } catch {
      return configured
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "");
    }
  }
  if (typeof window !== "undefined") return window.location.host;
  return "kickoff";
}

export interface MatchPitchProps {
  home: PitchTeam | null;
  away: PitchTeam | null;
  fixtureTitle?: string;
  kickoffText?: string;
  matchDayText?: string;
  leagueName?: string;
  homeNote?: string | null;
  awayNote?: string | null;
}

export function MatchPitch({
  home,
  away,
  fixtureTitle,
  kickoffText,
  matchDayText,
  leagueName,
  homeNote,
  awayNote,
}: MatchPitchProps) {
  const preferredDisplayMode = useSyncExternalStore(
    subscribeToPitchPreferences,
    preferredMode,
    () => "2d",
  );
  const preferredNameVisibility = useSyncExternalStore(
    subscribeToPitchPreferences,
    preferredNames,
    () => false,
  );
  const [modeOverride, setModeOverride] = useState<PitchMode | null>(null);
  const [namesOverride, setNamesOverride] = useState<boolean | null>(null);
  const [shareSupported, setShareSupported] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [busyAction, setBusyAction] = useState<ExportAction | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const mode = modeOverride ?? preferredDisplayMode;
  const showNames = namesOverride ?? preferredNameVisibility;

  useEffect(() => {
    if (typeof File === "undefined") return;
    try {
      const probe = new File([""], "formation.png", { type: "image/png" });
      setShareSupported(canShareFiles(probe));
    } catch {
      setShareSupported(false);
    }
  }, []);

  if (!home && !away) return null;

  const awayColor = away
    ? home
      ? pickAwayColor(home.color, away.color, NEUTRAL_COLOR)
      : away.color
    : NEUTRAL_COLOR;
  const resolvedFixtureTitle =
    fixtureTitle ??
    `${home?.teamName ?? "Home"} vs ${away?.teamName ?? "Away"}`;

  const handleExport = async (action: ExportAction) => {
    if (busyAction || (!home && !away)) return;
    setBusyAction(action);
    setShowExport(true);

    try {
      await nextFrame();
      await nextFrame();
      const node = exportRef.current;
      if (!node) throw new Error("Export container did not mount.");

      const blob = await exportNodeToBlob(node);
      const filename = buildFormationFilename({
        homeName: home?.teamName ?? "home",
        awayName: away?.teamName ?? "away",
      });

      if (action === "download") {
        downloadBlob(blob, filename);
      } else {
        const file = new File([blob], filename, { type: "image/png" });
        await shareFile(file, resolvedFixtureTitle);
      }
    } catch {
      toast({
        title: "Couldn't create the image. Please try again.",
        variant: "destructive",
      });
    } finally {
      setShowExport(false);
      setBusyAction(null);
    }
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card min-w-0 space-y-3 rounded-xl border border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="shrink-0 text-sm font-black uppercase tracking-widest text-muted-foreground">
          Formation
        </h2>
        <div className="flex max-w-full flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <TeamLegend team={home} />
            <TeamLegend team={away} />
          </div>
          <div
            role="group"
            aria-label="Pitch view"
            className="flex rounded-lg border border-border/70 bg-secondary/30 p-0.5"
          >
            {(["3d", "2d"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={mode === view}
                onClick={() => {
                  setModeOverride(view);
                  savePreference(MODE_STORAGE_KEY, view);
                }}
                className={`rounded-md px-2.5 py-1 text-[10px] font-bold uppercase ${
                  mode === view
                    ? "bg-background text-primary shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {view}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={showNames}
            onClick={() => {
              const next = !showNames;
              setNamesOverride(next);
            }}
            className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold ${
              showNames
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border/70 bg-secondary/30 text-muted-foreground"
            }`}
          >
            Names
          </button>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Download formation image"
              title="Download formation image"
              className="h-7 w-7"
              disabled={busyAction !== null}
              onClick={() => {
                void handleExport("download");
              }}
            >
              {busyAction === "download" ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
            </Button>
            {shareSupported && (
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Share formation image"
                title="Share formation image"
                className="h-7 w-7"
                disabled={busyAction !== null}
                onClick={() => {
                  void handleExport("share");
                }}
              >
                {busyAction === "share" ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
              </Button>
            )}
          </div>
        </div>
      </div>

      {mode === "3d" ? (
        <div className="relative">
          <MatchPitch3D
            home={home}
            away={away}
            awayColor={awayColor}
            showNames={showNames}
          />
          <TeamHalfLabel team={away} side="away" />
          <TeamHalfLabel team={home} side="home" />
        </div>
      ) : (
        <FlatPitch home={home} away={away} showNames={showNames} />
      )}

      {showExport && (
        <div
          ref={exportRef}
          aria-hidden="true"
          style={{
            position: "fixed",
            left: "-10000px",
            top: 0,
            pointerEvents: "none",
          }}
        >
          <FormationExportCard
            home={home}
            away={away}
            fixtureTitle={resolvedFixtureTitle}
            kickoffText={kickoffText ?? ""}
            matchDayText={matchDayText ?? ""}
            leagueName={leagueName ?? ""}
            appHost={resolveAppHost()}
            homeNote={homeNote ?? null}
            awayNote={awayNote ?? null}
          />
        </div>
      )}
    </motion.section>
  );
}
