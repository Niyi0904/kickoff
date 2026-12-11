// app/api/mcp/route.ts
// MCP server endpoint using Streamable HTTP transport.
// Handles GET for SSE-style init and POST for tool calls.
// Every tool delegates to the same core lib/ai-access.ts functions.

import { NextRequest, NextResponse } from 'next/server';
import {
  checkApiKey,
  getLeagueSummary,
  getSeasons,
  getStandings,
  getRecentResults,
  getUpcomingFixtures,
  getLiveMatches,
  getMatch,
  getTopScorers,
  getTopAssists,
  getCardLeaders,
  getSuspensions,
  getTransfers,
  getTeamRoster,
  getPlayer,
  getTeamForm,
  getHeadToHead,
} from '@/lib/ai-access';

export const runtime = 'nodejs';

type Venue = 'all' | 'home' | 'away';

const seasonProperty = {
  type: 'string',
  description:
    'Optional season id or name. Omit for the current season; archived seasons fall back to current if unknown.',
} as const;

const leagueProperty = {
  type: 'string',
  description: 'The ID of the league (use "league" for the current league)',
} as const;

const limitProperty = (what: string) =>
  ({ type: 'number', description: `Maximum number of ${what} to return (default 10, max 50)` }) as const;

const venueProperty = {
  type: 'string',
  enum: ['all', 'home', 'away'],
  description: 'Which venue split to use for the table (default "all")',
} as const;

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TOOLS: ToolDefinition[] = [
  {
    name: 'get_league_summary',
    description:
      'Returns a summary of the league including name, season, team count, and player count.',
    inputSchema: {
      type: 'object',
      properties: { leagueId: leagueProperty, season: seasonProperty },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_seasons',
    description:
      'Lists every season in the league with id, name, status, and which one is current. Use this to discover archived season ids before requesting them.',
    inputSchema: {
      type: 'object',
      properties: { leagueId: leagueProperty },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_standings',
    description:
      'Returns the computed standings table for the league, sorted by points with tiebreakers. Supports a home/away venue split.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        venue: venueProperty,
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_recent_results',
    description:
      'Returns the most recent completed match results for the league, with scores and team names.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('results'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_upcoming_fixtures',
    description:
      'Returns upcoming scheduled fixtures for the league, with match day and team names.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('fixtures'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_live_matches',
    description:
      'Returns matches currently in play, including live phase/timer and possession, shots, corners and fouls where recorded.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('live matches'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_match',
    description:
      'Returns one match with its score, status, live stats and a chronological timeline of goals, assists, yellow cards and red cards.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        matchId: { type: 'string', description: 'The ID of the match' },
        season: seasonProperty,
      },
      required: ['leagueId', 'matchId'],
    },
  },
  {
    name: 'get_top_scorers',
    description: 'Returns the top goal scorers in the league, sorted by goal count descending.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('scorers'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_top_assists',
    description: 'Returns the top assist providers in the league, sorted by assist count descending.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('assists'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_card_leaders',
    description:
      'Returns players ranked by total cards, with separate yellow and red card counts.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('players'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_suspensions',
    description:
      'Returns active disciplinary suspensions with the reason, matches banned, served and remaining.',
    inputSchema: {
      type: 'object',
      properties: { leagueId: leagueProperty, season: seasonProperty },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_transfers',
    description: 'Returns player transfers for the league, newest first, with from/to team names.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        season: seasonProperty,
        limit: limitProperty('transfers'),
      },
      required: ['leagueId'],
    },
  },
  {
    name: 'get_team_roster',
    description:
      'Returns the player roster for a specific team, including player name, position, number, and manager status.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        teamId: { type: 'string', description: 'The ID of the team' },
        season: seasonProperty,
      },
      required: ['leagueId', 'teamId'],
    },
  },
  {
    name: 'get_player',
    description:
      'Returns a player profile with current-season and career totals for goals, assists, cards and appearances.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        playerId: { type: 'string', description: 'The ID of the player' },
        season: seasonProperty,
      },
      required: ['leagueId', 'playerId'],
    },
  },
  {
    name: 'get_team_form',
    description:
      'Returns a team\'s most recent results (W/D/L) with a form summary. Supports a home/away venue split.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        teamId: { type: 'string', description: 'The ID of the team' },
        season: seasonProperty,
        limit: limitProperty('matches'),
        venue: venueProperty,
      },
      required: ['leagueId', 'teamId'],
    },
  },
  {
    name: 'get_head_to_head',
    description:
      'Returns the head-to-head record between two teams for the season, including wins, draws, goals and recent meetings.',
    inputSchema: {
      type: 'object',
      properties: {
        leagueId: leagueProperty,
        teamAId: { type: 'string', description: 'The ID of the first team' },
        teamBId: { type: 'string', description: 'The ID of the second team' },
        season: seasonProperty,
      },
      required: ['leagueId', 'teamAId', 'teamBId'],
    },
  },
];

function readString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function readLimit(args: Record<string, unknown>, fallback = 10): number {
  const raw = args.limit;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(Math.max(Math.floor(raw), 1), 50);
}

function readVenue(args: Record<string, unknown>): Venue {
  return args.venue === 'home' || args.venue === 'away' ? args.venue : 'all';
}

async function runTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const leagueId = readString(args, 'leagueId');
  if (!leagueId) throw new Error('leagueId is required.');
  const season = readString(args, 'season') ?? readString(args, 'seasonId') ?? null;

  switch (name) {
    case 'get_league_summary':
      return getLeagueSummary(leagueId, season);
    case 'get_seasons':
      return getSeasons(leagueId);
    case 'get_standings':
      return getStandings(leagueId, season, readVenue(args));
    case 'get_recent_results':
      return getRecentResults(leagueId, readLimit(args), season);
    case 'get_upcoming_fixtures':
      return getUpcomingFixtures(leagueId, readLimit(args), season);
    case 'get_live_matches':
      return getLiveMatches(leagueId, readLimit(args), season);
    case 'get_match':
      return getMatch(leagueId, requireArg(args, 'matchId'), season);
    case 'get_top_scorers':
      return getTopScorers(leagueId, readLimit(args), season);
    case 'get_top_assists':
      return getTopAssists(leagueId, readLimit(args), season);
    case 'get_card_leaders':
      return getCardLeaders(leagueId, readLimit(args), season);
    case 'get_suspensions':
      return getSuspensions(leagueId, season);
    case 'get_transfers':
      return getTransfers(leagueId, readLimit(args), season);
    case 'get_team_roster':
      return getTeamRoster(leagueId, requireArg(args, 'teamId'), season);
    case 'get_player':
      return getPlayer(leagueId, requireArg(args, 'playerId'), season);
    case 'get_team_form':
      return getTeamForm(leagueId, requireArg(args, 'teamId'), readLimit(args, 5), season, readVenue(args));
    case 'get_head_to_head':
      return getHeadToHead(
        leagueId,
        requireArg(args, 'teamAId'),
        requireArg(args, 'teamBId'),
        season,
      );
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function requireArg(args: Record<string, unknown>, key: string): string {
  const value = readString(args, key);
  if (!value) throw new Error(`${key} is required.`);
  return value;
}

// ─────────────────────────────────────────────
// API key check helper for MCP
// ─────────────────────────────────────────────

function checkAuth(request: NextRequest): void {
  const authHeader = request.headers.get('Authorization');
  checkApiKey(authHeader);
}

// ─────────────────────────────────────────────
// GET — MCP Streamable HTTP initialisation
// Returns protocol metadata so MCP clients can discover capabilities.
// ─────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    checkAuth(request);

    const response = {
      protocol: '2025-03-26',
      serverInfo: { name: 'kickoff-ai-access', version: '1.0.0' },
      capabilities: {
        tools: {},
      },
      streamableHttp: true,
    };

    return NextResponse.json(response, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unauthorized.';
    return NextResponse.json({ error: message }, { status: 401 });
  }
}

// ─────────────────────────────────────────────
// POST — MCP tool invocation
// Uses MCP Streamable HTTP transport semantics:
// each request includes a JSON-RPC body that the MCP Server processes.
// ─────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    checkAuth(request);

    const body = await request.json();

    // Support JSON-RPC style request with method and params
    const method = body?.method;
    const params = body?.params ?? {};

    if (method === 'tools/list') {
      return NextResponse.json(
        {
          jsonrpc: '2.0',
          id: body.id ?? 1,
          result: { tools: TOOLS },
        },
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = (params?.arguments ?? {}) as Record<string, unknown>;

      if (!toolName) {
        return NextResponse.json(
          {
            jsonrpc: '2.0',
            id: body.id ?? 1,
            error: { code: -32602, message: 'Tool name is required.' },
          },
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }

      try {
        const result = await runTool(toolName, toolArgs);
        return NextResponse.json(
          {
            jsonrpc: '2.0',
            id: body.id ?? 1,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            },
          },
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Internal error.';
        const isUnknownTool = message.includes('Unknown tool');
        const isBadParams = message.includes('is required');
        const status = isUnknownTool || isBadParams ? 400 : 500;
        const code = isUnknownTool ? -32601 : isBadParams ? -32602 : -32000;
        return NextResponse.json(
          {
            jsonrpc: '2.0',
            id: body.id ?? 1,
            error: { code, message },
          },
          { status, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    // Unknown JSON-RPC method
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: body.id ?? 1,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error.';
    if (message.includes('API key') || message.includes('Authorization')) {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
