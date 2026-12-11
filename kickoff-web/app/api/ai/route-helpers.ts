// app/api/ai/route-helpers.ts
// Shared query parsing and error mapping for the AI REST endpoints.

import { NextResponse } from 'next/server';

type Params = URLSearchParams;

export type Venue = 'all' | 'home' | 'away';

export function requireParam(params: Params, key: string): string {
  const value = params.get(key);
  if (!value || value.trim() === '') {
    throw new Error(`${key} query parameter is required.`);
  }
  return value;
}

export function optionalParam(params: Params, key: string): string | null {
  const value = params.get(key);
  return value && value.trim() !== '' ? value : null;
}

export function readSeason(params: Params): string | null {
  return optionalParam(params, 'season') ?? optionalParam(params, 'seasonId');
}

export function readLimit(params: Params, fallback = 10): number {
  const raw = Number.parseInt(params.get('limit') ?? '', 10);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(Math.max(raw, 1), 50);
}

export function readVenue(params: Params): Venue {
  const value = params.get('venue');
  return value === 'home' || value === 'away' ? value : 'all';
}

export function errorResponse(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : 'Internal server error.';
  if (message.includes('is required')) {
    return NextResponse.json({ error: message }, { status: 400 });
  }
  if (message.includes('not found') || message.includes('not part of')) {
    return NextResponse.json({ error: message }, { status: 404 });
  }
  if (message.includes('API key') || message.includes('Authorization')) {
    return NextResponse.json({ error: message }, { status: 401 });
  }
  return NextResponse.json({ error: message }, { status: 500 });
}
