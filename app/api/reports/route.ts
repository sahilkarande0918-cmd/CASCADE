import { neon } from '@neondatabase/serverless';
import type { NextRequest } from 'next/server';

// Field reports: someone on the ground marks a road flooded, blocked or clear.
// Stored in Postgres (Neon, via DATABASE_URL, which the Vercel Neon integration sets).
// Without a database the route says so and the client keeps reports on the device.
//
// Reports are anonymous by design: no names, phones or locations of people, only
// a road segment, a status, an optional depth and a short note. The demo marks
// every report as simulated, as the event rules require.

const CITY = /^[a-z0-9-]{2,30}$/;
const STATUS = ['flooded', 'blocked', 'clear'] as const;
type Status = (typeof STATUS)[number];

const url = process.env.DATABASE_URL;
const sql = url ? neon(url) : null;
let ready: Promise<unknown> | null = null;
const ensureTable = () => (ready ??= sql!`
  CREATE TABLE IF NOT EXISTS field_reports (
    id bigserial PRIMARY KEY,
    city text NOT NULL,
    edge integer NOT NULL CHECK (edge >= 0),
    status text NOT NULL CHECK (status IN ('flooded', 'blocked', 'clear')),
    depth_cm integer CHECK (depth_cm BETWEEN 0 AND 500),
    note text CHECK (char_length(note) <= 200),
    simulated boolean NOT NULL DEFAULT true,
    client text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`.catch((e) => { ready = null; throw e; }));

// Best effort, per server instance: a client may post 20 reports a minute.
const recent = new Map<string, number[]>();
function limited(client: string) {
  const now = Date.now();
  const list = (recent.get(client) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  recent.set(client, list);
  if (recent.size > 5000) recent.clear();
  return list.length > 20;
}

export async function GET(req: NextRequest) {
  const city = req.nextUrl.searchParams.get('city') ?? '';
  if (!CITY.test(city)) return Response.json({ error: 'bad city' }, { status: 400 });
  if (!sql) return Response.json({ storage: 'none', reports: [] });
  try {
    await ensureTable();
    const rows = await sql`
      SELECT id, edge, status, depth_cm, note, simulated, created_at FROM field_reports
      WHERE city = ${city} AND created_at > now() - interval '72 hours'
      ORDER BY created_at DESC LIMIT 500`;
    return Response.json({ storage: 'shared', reports: rows });
  } catch (err) {
    console.error('[reports] read failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'storage unavailable' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  if (!sql) return Response.json({ error: 'shared storage not configured' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  const city = String(body.city ?? ''), client = String(body.client ?? '');
  const edge = Number(body.edge), status = body.status as Status;
  const depth = body.depth == null || body.depth === '' ? null : Math.round(Number(body.depth));
  // Keep notes short and plain; strip control characters.
  const note = String(body.note ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  if (!CITY.test(city) || !Number.isInteger(edge) || edge < 0 || edge > 1e6 || !STATUS.includes(status)
    || (depth !== null && !(depth >= 0 && depth <= 500)) || !/^[a-z0-9]{8,40}$/.test(client)) {
    return Response.json({ error: 'invalid report' }, { status: 400 });
  }
  if (limited(client)) return Response.json({ error: 'too many reports, wait a minute' }, { status: 429 });
  try {
    await ensureTable();
    const [row] = await sql`
      INSERT INTO field_reports (city, edge, status, depth_cm, note, simulated, client)
      VALUES (${city}, ${edge}, ${status}, ${depth}, ${note || null}, true, ${client})
      RETURNING id, edge, status, depth_cm, note, simulated, created_at`;
    return Response.json({ report: row }, { status: 201 });
  } catch (err) {
    console.error('[reports] write failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'storage unavailable' }, { status: 503 });
  }
}
