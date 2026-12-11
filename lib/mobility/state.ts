// Mobility scenario state, round-tripped through the URL hash so any view can be shared.
// The hash is untrusted input: everything is validated and clamped on the way in.

import { ASSUMPTION_META, type AssumptionKey, type Assumptions, DEFAULT_ASSUMPTIONS } from '../assumptions';
import { NO_FAILURE, type MobScenario, type Recovery } from './engine';

export type MobState = { city: string; s: MobScenario; a: Partial<Assumptions> };

export const MAX_STAGE = 10;
const CITY = /^[a-z0-9-]{2,30}$/;
const NODE = /^[a-z]{2}\d{1,15}$|^bw\d{1,15}$/;
const ROUTE = /^[rg][\w.:-]{1,60}$/;

export const initialMob = (city = 'pune'): MobState => ({ city, s: { ...NO_FAILURE }, a: {} });
export const mobAssumptions = (st: MobState): Assumptions => ({ ...DEFAULT_ASSUMPTIONS, ...st.a });

export function encodeMob(st: MobState): string {
  const json = JSON.stringify({ c: st.city, s: st.s, a: st.a });
  return btoa(String.fromCharCode(...new TextEncoder().encode(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const int = (x: unknown, max: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < max;

function recovery(x: unknown): Recovery | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if ((r.kind === 'reopen' || r.kind === 'pump') && int(r.edge, 1e6)) return { kind: r.kind, edge: r.edge };
  if (r.kind === 'bridge' && typeof r.node === 'string' && NODE.test(r.node)) return { kind: 'bridge', node: r.node };
  if (r.kind === 'shuttle' && int(r.from, 1e6) && int(r.to, 1e6)) return { kind: 'shuttle', from: r.from, to: r.to };
  if (r.kind === 'camp' && typeof r.node === 'string' && NODE.test(r.node)) return { kind: 'camp', node: r.node };
  if (r.kind === 'bus' && typeof r.route === 'string' && ROUTE.test(r.route)) return { kind: 'bus', route: r.route };
  return null;
}

export function decodeMob(hash: string): MobState | null {
  try {
    const bin = atob(hash.replace(/^#/, '').replace(/-/g, '+').replace(/_/g, '/'));
    const raw = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    if (!raw || typeof raw.c !== 'string' || !CITY.test(raw.c)) return null;
    const s = raw.s ?? {};
    const list = <T,>(x: unknown, ok: (v: unknown) => v is T, max: number): T[] => (Array.isArray(x) ? [...new Set(x.filter(ok))].slice(0, max) : []);
    const q = s.quake;
    const quake = q && Number.isFinite(q.lng) && Number.isFinite(q.lat) && Number.isFinite(q.mag)
      ? { lng: clamp(q.lng, -180, 180), lat: clamp(q.lat, -90, 90), mag: clamp(q.mag, 4, 9) } : null;
    const a: Partial<Assumptions> = {};
    for (const [k, v] of Object.entries(raw.a ?? {})) {
      if (k in ASSUMPTION_META && typeof v === 'number' && Number.isFinite(v)) a[k as AssumptionKey] = clamp(v, 0, 1e6);
    }
    return {
      city: raw.c,
      s: {
        stage: clamp(Number(s.stage) || 0, 0, MAX_STAGE),
        closures: list(s.closures, (v): v is number => int(v, 1e6), 500),
        bridges: list(s.bridges, (v): v is string => typeof v === 'string' && NODE.test(v), 100),
        transitOff: list(s.transitOff, (v): v is string => typeof v === 'string' && ROUTE.test(v), 200),
        quake,
        cleared: list(s.cleared, (v): v is number => int(v, 1e6), 500),
        rain: Array.isArray(s.rain) ? s.rain.slice(0, 72).map((x: unknown) => clamp(Number(x) || 0, 0, 500)) : [],
        recovery: (Array.isArray(s.recovery) ? s.recovery : []).map(recovery).filter((r: Recovery | null): r is Recovery => !!r).slice(0, 40),
      },
      a,
    };
  } catch {
    return null;
  }
}
