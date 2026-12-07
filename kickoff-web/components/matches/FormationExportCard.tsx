import type { PitchTeam } from "@/lib/matchPitch";
import { FlatPitch } from "@/components/matches/FlatPitch";

const EXPORT_BG = "#0A0A0F";
const EXPORT_ACCENT = "#00FF87";
const EXPORT_MUTED = "#A1A1AA";
const EXPORT_DIM = "#71717A";
const EXPORT_BORDER = "rgba(255,255,255,0.14)";
const EXPORT_FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function TeamLogo({
  src,
  name,
  color,
  size,
}: {
  src?: string | null;
  name: string;
  color: string;
  size: number;
}) {
  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        flexShrink: 0,
        overflow: "hidden",
        borderRadius: Math.round(size * 0.24),
        backgroundColor: color,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <span
        style={{
          color: "#ffffff",
          fontSize: Math.round(size * 0.34),
          fontWeight: 900,
          lineHeight: 1,
        }}
      >
        {initials(name) || "?"}
      </span>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "contain",
            backgroundColor: color,
          }}
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      ) : null}
    </div>
  );
}

function TeamLegendItem({
  team,
  note,
}: {
  team: PitchTeam | null;
  note?: string | null;
}) {
  if (!team) return null;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        minWidth: 0,
        flex: "1 1 0",
      }}
    >
      <TeamLogo src={team.logo} name={team.teamName} color={team.color} size={54} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span
            aria-hidden="true"
            style={{
              width: 10,
              height: 10,
              borderRadius: "999px",
              flexShrink: 0,
              backgroundColor: team.color,
              border: "1px solid rgba(255,255,255,0.35)",
            }}
          />
          <span
            style={{
              color: "#ffffff",
              fontSize: 23,
              fontWeight: 800,
              lineHeight: 1.15,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {team.teamName}
          </span>
        </div>
        <div
          style={{
            marginTop: 4,
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            fontSize: 15,
            lineHeight: 1.2,
            color: EXPORT_MUTED,
          }}
        >
          <span>{team.formationLabel}</span>
          {note ? (
            <span
              style={{
                color: note === "Default lineup" ? EXPORT_MUTED : "#FBBF24",
                fontWeight: 700,
              }}
            >
              {note}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export interface FormationExportCardProps {
  home: PitchTeam | null;
  away: PitchTeam | null;
  fixtureTitle: string;
  kickoffText: string;
  matchDayText: string;
  leagueName: string;
  appHost: string;
  homeNote?: string | null;
  awayNote?: string | null;
}

export function FormationExportCard({
  home,
  away,
  fixtureTitle,
  kickoffText,
  matchDayText,
  leagueName,
  appHost,
  homeNote,
  awayNote,
}: FormationExportCardProps) {
  const generatedOn = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const hasBothSides = !!home && !!away;

  return (
    <div
      style={{
        width: 1080,
        height: 1350,
        boxSizing: "border-box",
        padding: "40px 56px",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        backgroundColor: EXPORT_BG,
        color: "#ffffff",
        fontFamily: EXPORT_FONT,
      }}
    >
      <header
        style={{
          height: 56,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18, minWidth: 0 }}>
          <div
            style={{
              position: "relative",
              width: 206,
              height: 54,
              flexShrink: 0,
            }}
          >
            <span
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                color: EXPORT_ACCENT,
                fontSize: 32,
                fontWeight: 900,
                letterSpacing: 1.5,
                lineHeight: 1,
              }}
            >
              KICKOFF
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/kickoff-logo-wordmark.png"
              alt=""
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "contain",
                objectPosition: "left center",
                backgroundColor: EXPORT_BG,
              }}
              onError={(event) => {
                event.currentTarget.style.display = "none";
              }}
            />
          </div>
          {leagueName ? (
            <>
              <span
                aria-hidden="true"
                style={{
                  width: 1,
                  height: 30,
                  flexShrink: 0,
                  backgroundColor: EXPORT_BORDER,
                }}
              />
              <span
                style={{
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: EXPORT_MUTED,
                  fontSize: 19,
                  fontWeight: 700,
                  letterSpacing: 1.6,
                  textTransform: "uppercase",
                }}
              >
                {leagueName}
              </span>
            </>
          ) : null}
        </div>
        <span
          style={{
            flexShrink: 0,
            color: EXPORT_ACCENT,
            fontSize: 15,
            fontWeight: 800,
            letterSpacing: 2,
            textTransform: "uppercase",
          }}
        >
          Lineups
        </span>
      </header>

      <div style={{ marginTop: 18, minWidth: 0 }}>
        <h1
          style={{
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: 2,
            overflow: "hidden",
            margin: 0,
            color: "#ffffff",
            fontSize: 46,
            fontWeight: 900,
            lineHeight: 1.1,
            letterSpacing: -1,
            overflowWrap: "anywhere",
          }}
        >
          {fixtureTitle}
        </h1>
        <div
          style={{
            marginTop: 8,
            display: "flex",
            alignItems: "center",
            gap: 18,
            flexWrap: "wrap",
            color: EXPORT_MUTED,
            fontSize: 19,
            fontWeight: 600,
          }}
        >
          {kickoffText ? <span>{kickoffText}</span> : null}
          {matchDayText ? (
            <span style={{ color: EXPORT_ACCENT }}>{matchDayText}</span>
          ) : null}
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          marginTop: 14,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <FlatPitch home={home} away={away} showNames size={700} />
      </div>

      <div
        style={{
          marginTop: 16,
          paddingTop: 16,
          borderTop: `1px solid ${EXPORT_BORDER}`,
          display: "flex",
          justifyContent: hasBothSides ? "space-between" : "center",
          gap: 26,
        }}
      >
        <TeamLegendItem team={home} note={homeNote} />
        <TeamLegendItem team={away} note={awayNote} />
      </div>

      <footer
        style={{
          marginTop: 14,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          color: EXPORT_DIM,
          fontSize: 15,
          fontWeight: 600,
        }}
      >
        <span>Generated on {generatedOn}</span>
        <span>{appHost}</span>
      </footer>
    </div>
  );
}
