// The mobility engine: how a city's roads and public transport hold up when
// parts of them fail, and how much a recovery plan gives back.
//
// A failure scenario (flood, earthquake, closed roads, failed bridges, transit
// lines down) is turned into a network state for each hour of the 72-hour
// horizon: which road segments are blocked or slowed, which stations are shut,
// which lines run. On each state, shortest-path searches from every open
// essential place (hospitals, schools, markets, fire stations) give the travel
// time from every junction and neighbourhood, by road and by walking plus
// public transport. The metrics compare three worlds: the baseline (nothing
// failed), the disruption, and the disruption with the recovery plan.
//
// Deterministic for a given scenario. Every speed, threshold and delay is an
// assumption from lib/assumptions.ts.

import type { Assumptions } from '../assumptions';
import { km } from '../engine/infer';
import { ROAD_CLASSES, type CityData, type TransitMode } from '../engine/types';
import { cellOf, pondingAt } from './rain';

export const DEST_KINDS = ['hospital', 'school', 'market', 'fire_station'] as const;
export type DestKind = (typeof DEST_KINDS)[number];

export type Quake = { lng: number; lat: number; mag: number };
export type Recovery =
  | { kind: 'reopen'; edge: number }
  | { kind: 'bridge'; node: string }
  | { kind: 'pump'; edge: number }
  | { kind: 'shuttle'; from: number; to: number }
  | { kind: 'bus'; route: string }
  /** A relief medical camp set up inside a cut-off neighbourhood (district node id). */
  | { kind: 'camp'; node: string };
export type MobScenario = {
  /** Peak river stage above drainage, metres. */
  stage: number;
  closures: number[];
  bridges: string[];
  transitOff: string[];
  quake: Quake | null;
  recovery: Recovery[];
  /** Hourly rainfall, mm, from hour 0. Empty for none. */
  rain?: number[];
  /** Segments a field report says are open: trusted over the model's flood, debris or closure (not a failed bridge). */
  cleared?: number[];
};
export const NO_FAILURE: MobScenario = { stage: 0, closures: [], bridges: [], transitOff: [], quake: null, recovery: [], rain: [] };

/** Why a road segment is out. 0 = open. */
export const OK = 0, FLOOD = 1, CLOSED = 2, BRIDGE = 3, DEBRIS = 4;
export const HOURS = 72;

// ---- the static network ------------------------------------------------------

export type Dest = { kind: DestKind; id: string; name: string; road: number; gap: number; hand: number; beds?: number; lng: number; lat: number; camp?: string };
/** A neighbourhood and the junctions its people can leave by (nearest first). */
export type Home = { node: number; road: number; gap: number; pop: number; name: string; exits: { road: number; gap: number }[] };
export type Net = {
  nV: number;
  eA: Int32Array; eB: Int32Array; len: Float64Array; cls: Uint8Array; lit: Int8Array;
  bridge: (string | null)[];
  /** Lowest ground (height above drainage) along a segment, NaN if it has no interior points. */
  interior: Float64Array;
  vHand: Float64Array;
  /** Bridge deck level per segment (Infinity for flyovers and ordinary roads). */
  deck: Float64Array;
  start: Int32Array; adj: Int32Array;
  dests: Dest[];
  districts: Home[];
  /** City node ids, by node index. */
  nodeIds: string[];
  bridgeHand: Map<string, number>;
  /** Grid cells under each segment, junction, place and stop, for rain ponding. */
  eCells: Int32Array[]; vCell: Int32Array; dCell: Int32Array; sCell: Int32Array;
};

const netCache = new WeakMap<CityData, Net>();
export function network(city: CityData, a: Assumptions): Net {
  const hit = netCache.get(city);
  if (hit) return hit;
  const nV = city.road.v.length, nE = city.road.e.length;
  const eA = new Int32Array(nE), eB = new Int32Array(nE), len = new Float64Array(nE), cls = new Uint8Array(nE), lit = new Int8Array(nE);
  const interior = new Float64Array(nE), deck = new Float64Array(nE).fill(Infinity);
  const bridge: (string | null)[] = [];
  const bridgeHand = new Map(city.nodes.filter((n) => n.kind === 'bridge').map((n) => [n.id, n.hand]));
  const deg = new Int32Array(nV + 1);
  city.road.e.forEach(([x, y, inner, br, flat, c, l], i) => {
    eA[i] = x; eB[i] = y;
    let d = 0;
    for (let k = 2; k < flat.length; k += 2) d += km({ lng: flat[k - 2], lat: flat[k - 1] }, { lng: flat[k], lat: flat[k + 1] });
    len[i] = Math.max(d, 0.005);
    cls[i] = c ?? ROAD_CLASSES.length - 1;
    lit[i] = l ?? -1;
    interior[i] = inner ?? NaN;
    bridge.push(br);
    if (br && br !== 'flyover') deck[i] = (bridgeHand.get(br) ?? 0) + a['bridge.clearance'];
    deg[x]++; deg[y]++;
  });
  const start = new Int32Array(nV + 1);
  for (let v = 0; v < nV; v++) start[v + 1] = start[v] + deg[v];
  const fill = start.slice(0, nV);
  const adj = new Int32Array(start[nV]);
  for (let i = 0; i < nE; i++) { adj[fill[eA[i]]++] = i; adj[fill[eB[i]]++] = i; }

  const gap = (p: { lng: number; lat: number }, r: number) => (r >= 0 ? km(p, { lng: city.road.v[r][0], lat: city.road.v[r][1] }) : Infinity);
  const dests = destList(city);
  // A neighbourhood is an area, not a point: its people can leave by any of the nearest few junctions.
  const districts: Home[] = city.nodes.flatMap((n, i) => {
    if (n.kind !== 'district' || n.road < 0) return [];
    const near = city.road.v.map(([x, y], r) => ({ road: r, gap: km(n, { lng: x, lat: y }) }))
      .filter((x) => x.gap <= 1.2).sort((x, y) => x.gap - y.gap);
    const exits: Home['exits'] = [];
    for (const x of near) {
      if (exits.length >= 3) break;
      // Skip junctions right next to one already chosen: they are the same way out.
      if (exits.some((e) => km({ lng: city.road.v[e.road][0], lat: city.road.v[e.road][1] }, { lng: city.road.v[x.road][0], lat: city.road.v[x.road][1] }) < 0.25)) continue;
      exits.push(x);
    }
    if (!exits.length) exits.push({ road: n.road, gap: gap(n, n.road) });
    return [{ node: i, road: n.road, gap: gap(n, n.road), pop: n.pop ?? a['pop.district'], name: n.name, exits }];
  });
  const eCells = city.road.e.map(([, , , , flat]) => { const cs = new Set<number>(); for (let k = 0; k < flat.length; k += 2) cs.add(cellOf(city, flat[k], flat[k + 1])); return Int32Array.from(cs); });
  const vCell = Int32Array.from(city.road.v, ([x, y]) => cellOf(city, x, y));
  const dCell = Int32Array.from(dests, (d) => cellOf(city, city.road.v[d.road][0], city.road.v[d.road][1]));
  const sCell = Int32Array.from(city.transit?.stops ?? [], (st) => cellOf(city, st.lng, st.lat));
  const net: Net = {
    nV, eA, eB, len, cls, lit, bridge, interior, vHand: Float64Array.from(city.road.v, (v) => v[2]), deck, start, adj, dests, districts, bridgeHand,
    nodeIds: city.nodes.map((n) => n.id),
    eCells, vCell, dCell, sCell,
  };
  netCache.set(city, net);
  return net;
}

/**
 * Every essential place, in one fixed order used by the engine, the map and the panels:
 * hospitals, then schools, markets and fire stations, then one possible relief camp per neighbourhood.
 */
const destCache = new WeakMap<CityData, Dest[]>();
export function destList(city: CityData): Dest[] {
  const hit = destCache.get(city);
  if (hit) return hit;
  const at = (r: number, p: { lng: number; lat: number }) => km(p, { lng: city.road.v[r][0], lat: city.road.v[r][1] });
  const out: Dest[] = [];
  for (const n of city.nodes) if (n.kind === 'hospital' && n.road >= 0) out.push({ kind: 'hospital', id: n.id, name: n.name, road: n.road, gap: at(n.road, n), hand: n.hand, beds: n.beds, lng: n.lng, lat: n.lat });
  for (const p of city.places ?? []) if (p.road >= 0) out.push({ kind: p.kind, id: p.id, name: p.name, road: p.road, gap: at(p.road, p), hand: handAt(city, p), lng: p.lng, lat: p.lat });
  // Camps are pitched on the highest open ground nearby, so water does not close them.
  for (const n of city.nodes) if (n.kind === 'district' && n.road >= 0) out.push({ kind: 'hospital', id: `camp-${n.id}`, name: `Relief medical camp, ${n.name}`, road: n.road, gap: at(n.road, n), hand: Infinity, lng: n.lng, lat: n.lat, camp: n.id });
  destCache.set(city, out);
  return out;
}

/**
 * Neighbourhoods with a relief camp running: people walk to it, whatever the roads are like.
 * Maps the neighbourhood's index in net.districts to the camp's index in net.dests.
 */
export function campsIn(net: Net, st: State): Map<number, number> {
  const byId = new Map(net.districts.map((d, k) => [net.nodeIds[d.node], k]));
  const out = new Map<number, number>();
  net.dests.forEach((d, i) => {
    const k = d.camp && st.destOpen[i] ? byId.get(d.camp) : undefined;
    if (k !== undefined) out.set(k, i);
  });
  return out;
}

/** Fastest way out of a neighbourhood given travel times to junctions: minutes and the junction used. */
export function bestExit(dist: ArrayLike<number>, d: Home, a: Assumptions): { t: number; v: number } {
  let t = Infinity, v = d.road;
  for (const e of d.exits) {
    const x = dist[e.road] + (e.gap / a['mob.accessKmh']) * 60;
    if (x < t) { t = x; v = e.road; }
  }
  return { t, v };
}

/** Height above drainage at a point, from the city's grid. */
export function handAt(city: CityData, p: { lng: number; lat: number }): number {
  const { bbox, nx, ny, h } = city.grid;
  const i = Math.min(nx - 1, Math.max(0, Math.floor(((p.lng - bbox[0]) / (bbox[2] - bbox[0])) * nx)));
  const j = Math.min(ny - 1, Math.max(0, Math.floor(((bbox[3] - p.lat) / (bbox[3] - bbox[1])) * ny)));
  const v = h[j * nx + i];
  return v === -32768 ? Infinity : v / 10;
}

// ---- hazards -------------------------------------------------------------------

/**
 * Peak ground acceleration in g at `dKm` from the epicentre, Joyner and Boore (1981):
 * log10(PGA) = -1.02 + 0.249 M - log10(r) - 0.00255 r, with r = sqrt(d² + 7.3²).
 * A simple, published attenuation; good for screening, not for design.
 */
export function pga(mag: number, dKm: number): number {
  const r = Math.sqrt(dKm * dKm + 7.3 * 7.3);
  return 10 ** (-1.02 + 0.249 * mag - Math.log10(r) - 0.00255 * r);
}

/** Speed factor for driving through `depthM` of water, Pregnolato et al. (2017) depth-disruption function. */
export function depthFactor(depthM: number, passable: number): number {
  if (depthM <= 0) return 1;
  if (depthM >= passable) return 0;
  const d = depthM * 1000;
  return Math.max(0, Math.min(1, (0.0009 * d * d - 0.5529 * d + 86.9448) / 86.9448));
}

/** Stable pseudo-random number in [0, 1) for item `i` under `seed`. */
function unit(i: number, seed: number): number {
  let x = (Math.imul(i + 1, 2654435761) ^ seed) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 2246822507) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 3266489909) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// ---- network state at an hour ------------------------------------------------------

export type State = {
  sig: string;
  /** Minutes to drive each segment, Infinity when blocked. */
  drive: Float64Array;
  walk: Float64Array;
  reason: Uint8Array;
  depth: Float32Array;
  /** Junction passable by vehicle. */
  vOpen: Uint8Array;
  destOpen: Uint8Array;
  stopOpen: Uint8Array;
  /** Per route: 0 off, 1 running, 2 replaced by a bus that follows the roads. */
  route: Uint8Array;
  shuttles: [number, number][];
  /** Pumped segments (for the map). */
  pumped: Uint8Array;
};

const SPEED_KEY = (c: number) => `speed.${ROAD_CLASSES[c]}` as keyof Assumptions;
const HEADWAY_KEY = (m: TransitMode) => `headway.${m}` as keyof Assumptions;

/** When each recovery action is in place, in hours from the start. */
export function deployAt(r: Recovery, a: Assumptions): number {
  return r.kind === 'reopen' ? a['rec.reopenHours'] : r.kind === 'bridge' ? a['rec.bridgeHours'] : r.kind === 'pump' ? a['rec.pumpHours']
    : r.kind === 'camp' ? a['rec.campHours'] : a['rec.shuttleHours'];
}

export function stageAt(s: MobScenario, a: Assumptions, h: number): number {
  const rise = a['hazard.riseHours'];
  return rise > 0 ? s.stage * Math.min(1, h / rise) : s.stage;
}

type Damage = { debris: Uint8Array; bridges: Set<string>; stopsShaken: Uint8Array; destShaken: Uint8Array };
const dmgCache = new Map<string, Damage>();
function quakeDamage(city: CityData, net: Net, q: Quake | null, a: Assumptions): Damage {
  const key = `${city.key}|${JSON.stringify(q)}|${a['quake.bridgePga']}|${a['quake.roadPga']}|${a['quake.roadPgaFull']}|${a['quake.transitPga']}|${a['quake.roadBlockMax']}`;
  const hit = dmgCache.get(key);
  if (hit) return hit;
  const stops = city.transit?.stops ?? [];
  const d: Damage = { debris: new Uint8Array(net.eA.length), bridges: new Set(), stopsShaken: new Uint8Array(stops.length), destShaken: new Uint8Array(net.dests.length) };
  if (q) {
    const seed = Math.round(q.lng * 1e4) ^ Math.round(q.lat * 1e4) * 31 ^ Math.round(q.mag * 10);
    const lo = a['quake.roadPga'], hi = Math.max(lo + 1e-6, a['quake.roadPgaFull']);
    city.road.e.forEach(([x, y], i) => {
      const mid = { lng: (city.road.v[x][0] + city.road.v[y][0]) / 2, lat: (city.road.v[x][1] + city.road.v[y][1]) / 2 };
      const g = pga(q.mag, km(q, mid));
      const br = net.bridge[i];
      if (br && br !== 'flyover') { if (g >= a['quake.bridgePga']) d.bridges.add(br); return; }
      if (unit(i, seed) < a['quake.roadBlockMax'] * Math.min(1, Math.max(0, (g - lo) / (hi - lo)))) d.debris[i] = 1;
    });
    stops.forEach((s, i) => { if (pga(q.mag, km(q, s)) >= a['quake.transitPga']) d.stopsShaken[i] = 1; });
  }
  if (dmgCache.size > 20) dmgCache.clear();
  dmgCache.set(key, d);
  return d;
}

export function stateAt(city: CityData, s: MobScenario, a: Assumptions, h: number, withRecovery: boolean): State {
  const net = network(city, a);
  const stage = stageAt(s, a, h);
  const active = withRecovery ? s.recovery.filter((r) => deployAt(r, a) <= h) : [];
  const nE = net.eA.length;
  const pass = a['road.passable'], wade = a['mob.wadeDepth'];
  const dmg = quakeDamage(city, net, s.quake, a);
  const closed = new Set(s.closures);
  const cleared = new Set(s.cleared ?? []);
  const failedBridges = new Set([...s.bridges, ...dmg.bridges]);
  const reopened = new Set<number>(), tempBridge = new Set<string>(), pumped = new Uint8Array(nE);
  for (const r of active) {
    if (r.kind === 'reopen') reopened.add(r.edge);
    else if (r.kind === 'bridge') tempBridge.add(r.node);
    else if (r.kind === 'pump' && r.edge >= 0 && r.edge < nE) {
      pumped[r.edge] = 1;
      for (const v of [net.eA[r.edge], net.eB[r.edge]]) for (let k = net.start[v]; k < net.start[v + 1]; k++) pumped[net.adj[k]] = 1;
    }
  }
  const pumpM = a['rec.pumpMetres'];
  const pond = s.rain?.length ? pondingAt(city, s.rain, a, h) : null;
  const vDepth = (v: number, lower: number) => Math.max(stage - net.vHand[v], pond ? pond[net.vCell[v]] : 0) - lower;

  const drive = new Float64Array(nE), walk = new Float64Array(nE), reason = new Uint8Array(nE), depth = new Float32Array(nE);
  const vOpen = new Uint8Array(net.nV);
  for (let v = 0; v < net.nV; v++) vOpen[v] = vDepth(v, 0) < pass ? 1 : 0;
  for (let i = 0; i < nE; i++) {
    const lower = pumped[i] ? pumpM : 0;
    const br = net.bridge[i];
    const onBridge = br && br !== 'flyover';
    const flyover = br === 'flyover';
    let d = 0;
    if (onBridge) d = stage - net.deck[i];
    else if (!flyover) {
      d = Math.max(Number.isNaN(net.interior[i]) ? -Infinity : stage - net.interior[i], vDepth(net.eA[i], 0), vDepth(net.eB[i], 0));
      if (pond) for (const c of net.eCells[i]) d = Math.max(d, pond[c]);
    }
    d = Math.max(0, d - lower);
    depth[i] = d;
    const base = (net.len[i] / a[SPEED_KEY(net.cls[i])]) * 60;
    let why = OK;
    if (onBridge && failedBridges.has(br!) && !tempBridge.has(br!)) why = BRIDGE;
    else if (cleared.has(i)) why = OK;
    else if (closed.has(i) && !reopened.has(i)) why = CLOSED;
    else if (dmg.debris[i] && !reopened.has(i)) why = DEBRIS;
    else if (d >= pass) why = FLOOD;
    reason[i] = why;
    drive[i] = why ? Infinity : cleared.has(i) ? base : base / Math.max(0.05, depthFactor(d, pass));
    // Pedestrians step round debris and barriers, not round water or a missing bridge.
    walk[i] = why === BRIDGE || d >= wade ? Infinity : (net.len[i] / a['speed.walk']) * 60;
  }
  // A junction under water blocks every segment through it, unless a pump has drained it.
  for (let v = 0; v < net.nV; v++) {
    if (vOpen[v]) continue;
    let drained = false;
    for (let k = net.start[v]; k < net.start[v + 1]; k++) if (pumped[net.adj[k]]) drained = true;
    if (drained && vDepth(v, pumpM) < pass) { vOpen[v] = 1; continue; }
    let reported = false;
    for (let k = net.start[v]; k < net.start[v + 1]; k++) if (cleared.has(net.adj[k])) reported = true;
    if (reported) { vOpen[v] = 1; continue; }
    for (let k = net.start[v]; k < net.start[v + 1]; k++) {
      const e = net.adj[k];
      if (!reason[e]) { reason[e] = FLOOD; drive[e] = Infinity; }
      if (vDepth(v, drained ? pumpM : 0) >= wade) walk[e] = Infinity;
    }
  }

  const camps = new Set(active.filter((r) => r.kind === 'camp').map((r) => (r as { node: string }).node));
  const destOpen = new Uint8Array(net.dests.length);
  net.dests.forEach((d, i) => {
    if (d.camp) { destOpen[i] = camps.has(d.camp) ? 1 : 0; return; }
    const limit = d.kind === 'hospital' ? a['depth.hospital'] : a['mob.placeDepth'];
    destOpen[i] = Math.max(stage - d.hand, pond ? pond[net.dCell[i]] : 0) < limit ? 1 : 0;
  });

  const stops = city.transit?.stops ?? [], routes = city.transit?.routes ?? [];
  const stopOpen = new Uint8Array(stops.length);
  stops.forEach((st, i) => { stopOpen[i] = st.road >= 0 && Math.max(stage - st.hand, pond ? pond[net.sCell[i]] : 0) < a['mob.stationDepth'] ? 1 : 0; });
  const off = new Set(s.transitOff);
  const replaced = new Set(active.filter((r) => r.kind === 'bus').map((r) => (r as { route: string }).route));
  const route = new Uint8Array(routes.length);
  routes.forEach((r, i) => {
    const shaken = r.mode !== 'bus' && r.stops.some((k) => dmg.stopsShaken[k]);
    route[i] = (off.has(r.id) || shaken) ? (replaced.has(r.id) ? 2 : 0) : 1;
  });
  const shuttles = active.filter((r) => r.kind === 'shuttle').map((r) => [(r as { from: number }).from, (r as { to: number }).to] as [number, number])
    .filter(([x, y]) => x >= 0 && y >= 0 && x < stops.length && y < stops.length);

  const sig = `${stage.toFixed(3)}|${pond ? pond.reduce((x, y) => x + y, 0).toFixed(4) : 0}|${active.map((r) => JSON.stringify(r)).join(',')}|${JSON.stringify(s.closures)}|${JSON.stringify(s.bridges)}|${JSON.stringify(s.transitOff)}|${JSON.stringify(s.quake)}|${JSON.stringify(s.cleared ?? [])}`;
  return { sig, drive, walk, reason, depth, vOpen, destOpen, stopOpen, route, shuttles, pumped };
}

// ---- shortest paths ------------------------------------------------------------------

export class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const { k, v } = this;
    const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = lk;
        if (l < k.length && k[l] < mk) { m = l; mk = k[l]; }
        if (r < k.length && k[r] < mk) m = r;
        if (m === i) break;
        k[i] = k[m]; v[i] = v[m]; i = m;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

/** A directed graph in compressed form; arcs out of u are [start[u], start[u+1]). */
export type Graph = { n: number; start: Int32Array; to: Int32Array; w: Float64Array; tag: Int32Array };

export function buildGraph(n: number, arcs: { from: number; to: number; w: number; tag: number }[]): Graph {
  const start = new Int32Array(n + 1);
  for (const x of arcs) start[x.from + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const to = new Int32Array(arcs.length), w = new Float64Array(arcs.length), tag = new Int32Array(arcs.length);
  for (const x of arcs) { const k = fill[x.from]++; to[k] = x.to; w[k] = x.w; tag[k] = x.tag; }
  return { n, start, to, w, tag };
}

/**
 * Multi-source Dijkstra. `prev` holds the arc used to reach each node (its tag), -1 at sources;
 * `from` the node it came from; `src` which source (index into `sources`) it is nearest to.
 */
export function dijkstra(g: Graph, sources: [number, number][], target = -1) {
  const dist = new Float64Array(g.n).fill(Infinity);
  const prev = new Int32Array(g.n).fill(-1);
  const from = new Int32Array(g.n).fill(-1);
  const src = new Int32Array(g.n).fill(-1);
  const heap = new MinHeap();
  sources.forEach(([s, c], i) => { if (c < dist[s]) { dist[s] = c; src[s] = i; heap.push(c, s); } });
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > dist[u]) continue;
    if (u === target) break;
    for (let k = g.start[u]; k < g.start[u + 1]; k++) {
      const v = g.to[k], nd = d + g.w[k];
      if (nd < dist[v]) { dist[v] = nd; prev[v] = g.tag[k]; from[v] = u; src[v] = src[u]; heap.push(nd, v); }
    }
  }
  return { dist, prev, from, src };
}

/** Road graph for driving (or walking): both directions of every open segment. Tag = segment index. */
export function roadGraph(net: Net, cost: Float64Array, vOpen?: Uint8Array): Graph {
  const n = net.nV, m = net.eA.length;
  const ok = (i: number) => Number.isFinite(cost[i]) && (!vOpen || (vOpen[net.eA[i]] && vOpen[net.eB[i]]));
  const start = new Int32Array(n + 1);
  for (let i = 0; i < m; i++) if (ok(i)) { start[net.eA[i] + 1]++; start[net.eB[i] + 1]++; }
  for (let v = 0; v < n; v++) start[v + 1] += start[v];
  const fill = start.slice(0, n);
  const to = new Int32Array(start[n]), w = new Float64Array(start[n]), tag = new Int32Array(start[n]);
  for (let i = 0; i < m; i++) {
    if (!ok(i)) continue;
    const x = net.eA[i], y = net.eB[i];
    let k = fill[x]++; to[k] = y; w[k] = cost[i]; tag[k] = i;
    k = fill[y]++; to[k] = x; w[k] = cost[i]; tag[k] = i;
  }
  return { n, start, to, w, tag };
}

// ---- public transport -------------------------------------------------------------------

/** Tags on transit arcs, above the road segment range. */
export const TAG_BOARD = 1 << 24, TAG_RIDE = 2 << 24, TAG_ALIGHT = 3 << 24, TAG_SHUTTLE = 4 << 24;

export type TransitGraph = Graph & { nodeRoute: Int32Array; nodeStop: Int32Array; broken: Uint8Array[] };
/** Trip options: at night walking avoids unlit streets; step-free skips stops tagged as not wheelchair accessible. */
export type TripOptions = { night?: boolean; stepFree?: boolean };

/**
 * Walking plus public transport, reversed (arcs point from destination towards origin),
 * so one search from the destinations gives every origin's time to the nearest one.
 * Nodes: road junctions, then one node per (route, stop position) so a transfer pays a wait.
 */
export function transitGraph(city: CityData, net: Net, st: State, a: Assumptions, driveGraph: Graph, opt: TripOptions = {}): TransitGraph {
  const stops = city.transit?.stops ?? [], routes = city.transit?.routes ?? [];
  const arcs: { from: number; to: number; w: number; tag: number }[] = [];
  const rev = (from: number, to: number, w: number, tag: number) => { if (Number.isFinite(w)) arcs.push({ from: to, to: from, w, tag }); };
  for (let i = 0; i < net.eA.length; i++) {
    const w = opt.night ? st.walk[i] * (net.lit[i] === 1 ? 1 : net.lit[i] === 0 ? a['safe.unlit'] : a['safe.unknownLit']) : st.walk[i];
    rev(net.eA[i], net.eB[i], w, i);
    rev(net.eB[i], net.eA[i], w, i);
  }
  const access = (k: number) => (km(stops[k], { lng: city.road.v[stops[k].road][0], lat: city.road.v[stops[k].road][1] }) / a['mob.accessKmh']) * 60;
  let n = net.nV;
  const nodeRoute: number[] = [], nodeStop: number[] = [];
  const broken: Uint8Array[] = [];
  const busTime = busTimer(driveGraph);
  routes.forEach((r, ri) => {
    const seg = new Uint8Array(Math.max(0, r.stops.length - 1));
    broken.push(seg);
    const mode = st.route[ri];
    if (mode === 0) { seg.fill(1); return; }
    const bus = r.mode === 'bus' || mode === 2;
    const wait = (mode === 2 ? a['rec.shuttleHeadway'] : r.headway ?? a[HEADWAY_KEY(r.mode)]) / 2;
    const base = n;
    r.stops.forEach((k, j) => {
      nodeRoute.push(ri); nodeStop.push(k);
      if (stops[k].road >= 0 && st.stopOpen[k] && !(opt.stepFree && stops[k].step === 0)) {
        rev(stops[k].road, base + j, access(k) + wait, TAG_BOARD | ri);
        rev(base + j, stops[k].road, access(k), TAG_ALIGHT | ri);
      }
    });
    for (let j = 0; j + 1 < r.stops.length; j++) {
      const x = r.stops[j], y = r.stops[j + 1];
      let w = Infinity;
      if (st.stopOpen[x] && st.stopOpen[y]) {
        w = bus ? busTime(stops[x].road, stops[y].road) * a['bus.factor']
          : (km(stops[x], stops[y]) * 1.2 / a[`speed.${r.mode}` as keyof Assumptions]) * 60;
      }
      if (!Number.isFinite(w)) { seg[j] = 1; continue; }
      rev(base + j, base + j + 1, w, TAG_RIDE | ri);
      rev(base + j + 1, base + j, w, TAG_RIDE | ri);
    }
    n += r.stops.length;
  });
  st.shuttles.forEach(([x, y], si) => {
    if (stops[x].road < 0 || stops[y].road < 0) return;
    const w = busTime(stops[x].road, stops[y].road) * a['bus.factor'] + a['rec.shuttleHeadway'] / 2;
    if (!Number.isFinite(w)) return;
    rev(stops[x].road, stops[y].road, w + access(x) + access(y), TAG_SHUTTLE | si);
    rev(stops[y].road, stops[x].road, w + access(x) + access(y), TAG_SHUTTLE | si);
  });
  const g = buildGraph(n, arcs);
  return { ...g, nodeRoute: Int32Array.from(nodeRoute), nodeStop: Int32Array.from(nodeStop), broken };
}

/** Drive minutes between two junctions on the current network, memoised per road graph. */
const busMemo = new WeakMap<Graph, Map<number, Float64Array>>();
function busTimer(g: Graph) {
  let memo = busMemo.get(g);
  if (!memo) busMemo.set(g, (memo = new Map()));
  const m = memo;
  return (x: number, y: number) => {
    if (x < 0 || y < 0) return Infinity;
    if (x === y) return 0.5;
    let d = m.get(x);
    if (!d) { d = dijkstra(g, [[x, 0]]).dist; m.set(x, d); }
    return d[y];
  };
}

// ---- metrics ---------------------------------------------------------------------------------

export type Metrics = {
  /** % of road junctions with a road route to an open hospital, school and market. */
  connectedPct: number;
  connectedKind: Record<DestKind, number>;
  /** Neighbourhoods with no road route to any open hospital. */
  isolated: number;
  isolatedPop: number;
  /** Population-weighted mean drive minutes to the nearest open place of each kind (reachable neighbourhoods only). */
  avgMin: Record<DestKind, number>;
  /** Mean walk + public transport minutes to the nearest open hospital (reachable only). */
  ptAvgMin: number;
  /** % of people who reach a hospital by walking and public transport within the target. */
  ptReachPct: number;
  /** % of people within the emergency response target of a hospital or fire station, by road. */
  goldenPct: number;
  /** % of junctions in the largest piece of the road network that still connects. */
  lccPct: number;
  open: Record<DestKind, [number, number]>;
  /** Essential places no neighbourhood can reach by road (closed, or open but cut off), of each kind's total. */
  inaccessible: Record<DestKind, [number, number]>;
};

export type Access = {
  /** Per junction: drive minutes to the nearest open hospital. */
  vHospital: Float32Array;
  /** Per neighbourhood (net.districts order). */
  dDrive: Record<DestKind, Float32Array>;
  dPt: Float32Array;
  dResponse: Float32Array;
  /** Per neighbourhood: index into net.dests of the hospital its people would go to, -1 if none. */
  dHospital: Int32Array;
  /** Per essential place: 1 if open and at least one neighbourhood can reach it by road. */
  destReach: Uint8Array;
};

/** Drive minutes from the nearest open place of `kinds` to every junction. */
export function driveFrom(net: Net, g: Graph, st: State, kinds: DestKind[], a: Assumptions) {
  const src: [number, number][] = [], ids: number[] = [];
  net.dests.forEach((d, i) => {
    if (kinds.includes(d.kind) && st.destOpen[i] && st.vOpen[d.road]) { src.push([d.road, (d.gap / a['mob.accessKmh']) * 60]); ids.push(i); }
  });
  const r = dijkstra(g, src);
  /** Per node: index into net.dests of the nearest open place, -1 if none. */
  const dest = Int32Array.from(r.src, (s) => (s >= 0 ? ids[s] : -1));
  return { ...r, dest };
}

export function analyse(city: CityData, net: Net, st: State, a: Assumptions): { m: Metrics; acc: Access; g: Graph; tg: TransitGraph } {
  const g = roadGraph(net, st.drive, st.vOpen);
  const tg = transitGraph(city, net, st, a, g);
  const D = net.districts;
  const kindDist = {} as Record<DestKind, Float64Array>;
  let hospDest = new Int32Array(0);
  for (const k of DEST_KINDS) {
    const r = driveFrom(net, g, st, [k], a);
    kindDist[k] = r.dist;
    if (k === 'hospital') hospDest = r.dest;
  }
  const response = driveFrom(net, g, st, ['hospital', 'fire_station'], a).dist;
  const hospSrc: [number, number][] = [];
  net.dests.forEach((d, i) => { if (d.kind === 'hospital' && st.destOpen[i]) hospSrc.push([d.road, (d.gap / a['mob.accessKmh']) * 60]); });
  const pt = dijkstra(tg, hospSrc).dist;

  const walkGap = (gapKm: number) => (gapKm / a['mob.accessKmh']) * 60;
  const has = (k: DestKind) => net.dests.some((d) => d.kind === k);
  const need: DestKind[] = (['hospital', 'school', 'market'] as DestKind[]).filter(has);
  let conn = 0;
  const connectedKind = {} as Record<DestKind, number>;
  for (const k of DEST_KINDS) connectedKind[k] = 0;
  for (let v = 0; v < net.nV; v++) {
    let all = need.length > 0;
    for (const k of DEST_KINDS) {
      const ok = Number.isFinite(kindDist[k][v]);
      if (ok) connectedKind[k]++;
      if (need.includes(k) && !ok) all = false;
    }
    if (all) conn++;
  }
  for (const k of DEST_KINDS) connectedKind[k] = pct(connectedKind[k], net.nV);

  const dDrive = {} as Record<DestKind, Float32Array>;
  const avgMin = {} as Record<DestKind, number>;
  for (const k of DEST_KINDS) {
    dDrive[k] = Float32Array.from(D, (d) => bestExit(kindDist[k], d, a).t);
    avgMin[k] = wmean(D, dDrive[k]);
  }
  // A running camp serves its own neighbourhood on foot.
  const camps = campsIn(net, st);
  for (const [k] of camps) {
    const walk = (D[k].gap / a['mob.accessKmh']) * 60;
    dDrive.hospital[k] = Math.min(dDrive.hospital[k], walk);
  }
  if (camps.size) avgMin.hospital = wmean(D, dDrive.hospital);
  const dPt = Float32Array.from(D, (d, k) => (camps.has(k) ? Math.min(bestExit(pt, d, a).t, (d.gap / a['mob.accessKmh']) * 60) : bestExit(pt, d, a).t));
  const dResponse = Float32Array.from(D, (d) => bestExit(response, d, a).t);
  const totalPop = D.reduce((s, d) => s + d.pop, 0) || 1;
  let isolated = 0, isolatedPop = 0, golden = 0, ptOk = 0;
  D.forEach((d, i) => {
    if (!Number.isFinite(dDrive.hospital[i])) { isolated++; isolatedPop += d.pop; }
    if (dResponse[i] <= a['mob.goldenMinutes']) golden += d.pop;
    if (dPt[i] <= a['mob.transitMinutes']) ptOk += d.pop;
  });

  const open = {} as Record<DestKind, [number, number]>;
  for (const k of DEST_KINDS) open[k] = [0, 0];
  // Camps count only once they are set up.
  const counted = (i: number) => !net.dests[i].camp || st.destOpen[i] === 1;
  net.dests.forEach((d, i) => { if (!counted(i)) return; open[d.kind][1]++; if (st.destOpen[i]) open[d.kind][0]++; });
  // A place is accessible when it is open and some neighbourhood still has a road route to it.
  const fromHomes = dijkstra(g, D.flatMap((d) => d.exits.filter((e) => st.vOpen[e.road]).map((e) => [e.road, 0] as [number, number]))).dist;
  const campDests = new Set(camps.values());
  const destReach = Uint8Array.from(net.dests, (d, i) => (campDests.has(i) || (st.destOpen[i] && st.vOpen[d.road] && Number.isFinite(fromHomes[d.road])) ? 1 : 0));
  const inaccessible = {} as Record<DestKind, [number, number]>;
  for (const k of DEST_KINDS) inaccessible[k] = [0, open[k][1]];
  net.dests.forEach((d, i) => { if (counted(i) && !destReach[i]) inaccessible[d.kind][0]++; });

  const vHospital = Float32Array.from(kindDist.hospital);
  return {
    m: {
      connectedPct: pct(conn, net.nV), connectedKind, isolated, isolatedPop,
      avgMin, ptAvgMin: wmean(D, dPt), ptReachPct: (100 * ptOk) / totalPop, goldenPct: (100 * golden) / totalPop,
      lccPct: largestComponent(g), open, inaccessible,
    },
    acc: { vHospital, dDrive, dPt, dResponse, dHospital: Int32Array.from(D, (d, k) => camps.get(k) ?? hospDest[bestExit(kindDist.hospital, d, a).v]), destReach },
    g, tg,
  };
}

const pct = (x: number, n: number) => (n ? (100 * x) / n : 0);
function wmean(D: { pop: number }[], xs: Float32Array) {
  let s = 0, w = 0;
  D.forEach((d, i) => { if (Number.isFinite(xs[i])) { s += xs[i] * d.pop; w += d.pop; } });
  return w ? s / w : NaN;
}

function largestComponent(g: Graph): number {
  const seen = new Uint8Array(g.n);
  let best = 0;
  for (let s = 0; s < g.n; s++) {
    if (seen[s]) continue;
    let size = 0;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const u = stack.pop()!;
      size++;
      for (let k = g.start[u]; k < g.start[u + 1]; k++) if (!seen[g.to[k]]) { seen[g.to[k]] = 1; stack.push(g.to[k]); }
    }
    best = Math.max(best, size);
  }
  return pct(best, g.n);
}

// ---- the whole timeline -------------------------------------------------------------------

export type Frame = {
  /** Map data for this state. */
  reason: Uint8Array; depth: Float32Array; vHospital: Float32Array; pumped: Uint8Array;
  stopOpen: Uint8Array; route: Uint8Array; broken: Uint8Array[]; destOpen: Uint8Array;
  m: Metrics; acc: Access;
};
export type Timeline = {
  baseline: Frame;
  /** Unique network states; `disrupted[h]` and `recovered[h]` index into it for every hour 0..72. */
  frames: Frame[];
  disrupted: number[];
  recovered: number[];
};

export function frameOf(city: CityData, net: Net, st: State, a: Assumptions): Frame {
  const { m, acc, tg } = analyse(city, net, st, a);
  return { reason: st.reason, depth: st.depth, vHospital: acc.vHospital, pumped: st.pumped, stopOpen: st.stopOpen, route: st.route, broken: tg.broken, destOpen: st.destOpen, m, acc };
}

export function timeline(city: CityData, s: MobScenario, a: Assumptions, onProgress?: (f: number) => void): Timeline {
  const net = network(city, a);
  const baseline = frameOf(city, net, stateAt(city, NO_FAILURE, a, 0, false), a);
  const frames: Frame[] = [];
  const bySig = new Map<string, number>();
  const at = (h: number, rec: boolean) => {
    const st = stateAt(city, s, a, h, rec);
    let i = bySig.get(st.sig);
    if (i === undefined) { i = frames.length; bySig.set(st.sig, i); frames.push(frameOf(city, net, st, a)); }
    return i;
  };
  const disrupted: number[] = [], recovered: number[] = [];
  for (let h = 0; h <= HOURS; h++) {
    disrupted.push(at(h, false));
    recovered.push(at(h, true));
    onProgress?.((h + 1) / (HOURS + 1));
  }
  return { baseline, frames, disrupted, recovered };
}
