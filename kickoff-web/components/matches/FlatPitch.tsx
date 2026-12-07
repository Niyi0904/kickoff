"use client";

import type { PitchTeam, PitchToken } from "@/lib/matchPitch";
import { pickAwayColor } from "@/lib/matchPitch";

const NEUTRAL_COLOR = "#e5e7eb";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function tokenLabel(token: PitchToken): string {
  const side = token.side === "home" ? "Home" : "Away";
  const number = token.number === undefined ? null : `number ${token.number}`;
  return [side, number, token.name, token.position].filter(Boolean).join(", ");
}

export function TeamHalfLabel({
  team,
  side,
}: {
  team: PitchTeam | null;
  side: "home" | "away";
}) {
  if (!team) return null;
  return (
    <div
      className={`pointer-events-none absolute z-20 flex max-w-[48%] flex-col text-[9px] font-semibold text-white/65 [text-shadow:0_1px_3px_rgba(0,0,0,0.95)] ${
        side === "away" ? "left-2 top-2 text-left" : "bottom-2 right-2 text-right"
      }`}
    >
      <span className="truncate">{team.teamName}</span>
      <span className="truncate">{team.formationLabel}</span>
    </div>
  );
}

function PitchLines() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-[1%] border border-white/75">
      <div className="absolute inset-x-0 top-1/2 border-t border-white/70" />
      <div className="absolute left-1/2 top-1/2 aspect-square w-[22%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70" />
      <div className="absolute left-[30%] top-0 h-[16%] w-[40%] border-x border-b border-white/70" />
      <div className="absolute left-[38%] top-0 h-[6%] w-[24%] border-x border-b border-white/70" />
      <div className="absolute bottom-0 left-[30%] h-[16%] w-[40%] border-x border-t border-white/70" />
      <div className="absolute bottom-0 left-[38%] h-[6%] w-[24%] border-x border-t border-white/70" />
    </div>
  );
}

function FlatToken({
  token,
  color,
  showNames,
  tokenSize,
  nameMaxWidth,
  nameFontSize,
}: {
  token: PitchToken;
  color: string;
  showNames: boolean;
  tokenSize?: number;
  nameMaxWidth?: number;
  nameFontSize?: number;
}) {
  const markerText = token.number === undefined ? initials(token.name) : String(token.number);
  const label = tokenLabel(token);

  return (
    <div
      className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${token.x}%`, top: `${token.y}%` }}
    >
      <div
        role="img"
        aria-label={label}
        title={label}
        className="flex h-8 min-w-8 items-center justify-center rounded-full border-2 border-white/90 px-1 text-[10px] font-black text-white shadow-lg"
        style={{
          backgroundColor: color,
          ...(tokenSize
            ? {
                height: tokenSize,
                minWidth: tokenSize,
                fontSize: Math.max(10, Math.round(tokenSize * 0.3)),
              }
            : {}),
        }}
      >
        {markerText}
      </div>
      {showNames && (
        <span
          className="absolute left-1/2 top-[calc(100%+1px)] max-w-[13vw] -translate-x-1/2 truncate rounded-sm bg-black/55 px-1 text-[8px] font-semibold leading-3 text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]"
          style={
            nameMaxWidth || nameFontSize
              ? {
                  maxWidth: nameMaxWidth,
                  fontSize: nameFontSize,
                  lineHeight: nameFontSize
                    ? `${Math.round(nameFontSize * 1.5)}px`
                    : undefined,
                }
              : undefined
          }
        >
          {token.shortName}
        </span>
      )}
    </div>
  );
}

export interface FlatPitchProps {
  home: PitchTeam | null;
  away: PitchTeam | null;
  showNames: boolean;
  /** Optional fixed CSS width. Defaults to the responsive page pitch. */
  size?: number;
}

export function FlatPitch({ home, away, showNames, size }: FlatPitchProps) {
  const awayColor = away
    ? home
      ? pickAwayColor(home.color, away.color, NEUTRAL_COLOR)
      : away.color
    : NEUTRAL_COLOR;
  const tokenSize = size ? Math.round(size * 0.052) : undefined;
  const nameMaxWidth = size ? Math.round(size * 0.13) : undefined;
  const nameFontSize = size ? Math.max(9, Math.round(size * 0.014)) : undefined;

  return (
    <div
      id={size ? undefined : "match-pitch-flat"}
      data-match-pitch="flat"
      role="group"
      aria-label="Flat formation pitch"
      className="relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-border/50 bg-[#14532d] sm:aspect-[3/4]"
      style={{
        backgroundImage:
          "repeating-linear-gradient(0deg, #14532d 0%, #14532d 10%, #166534 10%, #166534 20%)",
        ...(size
          ? {
              width: size,
              height: size * 1.25,
              borderColor: "rgba(255,255,255,0.18)",
            }
          : {}),
      }}
    >
      <PitchLines />
      <TeamHalfLabel team={away} side="away" />
      <TeamHalfLabel team={home} side="home" />
      {home?.tokens.map((token) => (
        <FlatToken
          key={`${token.playerId}-${token.side}`}
          token={token}
          color={home.color}
          showNames={showNames}
          tokenSize={tokenSize}
          nameMaxWidth={nameMaxWidth}
          nameFontSize={nameFontSize}
        />
      ))}
      {away?.tokens.map((token) => (
        <FlatToken
          key={`${token.playerId}-${token.side}`}
          token={token}
          color={awayColor}
          showNames={showNames}
          tokenSize={tokenSize}
          nameMaxWidth={nameMaxWidth}
          nameFontSize={nameFontSize}
        />
      ))}
    </div>
  );
}
