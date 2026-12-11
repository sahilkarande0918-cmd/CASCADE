// What the city should do about a failure: where traffic must be diverted,
// which links matter most, which hospitals will be overwhelmed, and which
// recovery actions buy back the most access.

import type { Assumptions } from '../assumptions';
import type { CityData } from '../engine/types';
import {
  bestExit, campsIn, BRIDGE, CLOSED, DEBRIS, deployAt, dijkstra, driveFrom, FLOOD, network, NO_FAILURE, roadGraph, stateAt, transitGraph,
  type DestKind, type Frame, type MobScenario, type Net, type Recovery, type State,
} from './engine';

const WEIGHT: [DestKind, number][] = [['hospital', 1], ['school', 0.5], ['market', 0.5]];

/** People routed over each road segment on their way to the nearest hospital, school and market. */
export function usage(net: Net, st: State, a: Assumptions): Float64Array {
  const g = roadGraph(net, st.drive, st.vOpen);
  const use = new Float64Array(net.eA.length);
  for (const [k] of WEIGHT) {
    const r = driveFrom(net, g, st, [k], a);
    for (const d of net.districts) {
      let v = bestExit(r.dist, d, a).v;
      for (let guard = 0; r.from[v] >= 0 && guard < net.nV; guard++) { use[r.prev[v]] += d.pop; v = r.from[v]; }
    }
  }
  return use;
}

/** Person-hours to reach essential places, with no route counted at the isolation penalty. Lower is better. */
/** Minutes from a neighbourhood to the nearest place, counting a running relief camp for hospital trips. */
function homeTime(dist: Float64Array, d: Net['districts'][number], k: number, kind: DestKind, camps: Map<number, number>, a: Assumptions) {
  const t = bestExit(dist, d, a).t;
  return kind === 'hospital' && camps.has(k) ? Math.min(t, (d.gap / a['mob.accessKmh']) * 60) : t;
}

function roadCost(net: Net, st: State, a: Assumptions, drive = st.drive): number {
  const g = roadGraph(net, drive, st.vOpen);
  const pen = a['mob.isolationPenalty'];
  const camps = campsIn(net, st);
  let j = 0;
  for (const [k, w] of WEIGHT) {
    const r = driveFrom(net, g, st, [k], a);
    net.districts.forEach((d, i) => { j += w * d.pop * Math.min(pen, homeTime(r.dist, d, i, k, camps, a)); });
  }
  return j / 60;
}

function ptCost(city: CityData, net: Net, st: State, a: Assumptions, g = roadGraph(net, st.drive, st.vOpen)): number {
  const tg = transitGraph(city, net, st, a, g);
  const src: [number, number][] = [];
  net.dests.forEach((d, i) => { if (d.kind === 'hospital' && st.destOpen[i]) src.push([d.road, (d.gap / a['mob.accessKmh']) * 60]); });
  const dist = dijkstra(tg, src).dist;
  const pen = a['mob.isolationPenalty'];
  const camps = campsIn(net, st);
  return net.districts.reduce((j, d, i) => j + d.pop * Math.min(pen, homeTime(dist, d, i, 'hospital', camps, a)), 0) / 60;
}

// ---- hospital load (C3) -----------------------------------------------------------

export type Load = { dest: number; name: string; before: number; failure: number; plan: number; closed: boolean };

/** Daily arrivals at each hospital when everyone goes to the nearest one they can reach by road. */
export function hospitalLoad(net: Net, f: Frame, a: Assumptions): Float64Array {
  const load = new Float64Array(net.dests.length);
  net.districts.forEach((d, i) => { const h = f.acc.dHospital[i]; if (h >= 0) load[h] += (d.pop * a['mob.erPer1000']) / 1000; });
  return load;
}

/** Hospitals whose arrivals change against a normal day, or that are closed. */
export function surge(net: Net, base: Frame, fail: Frame, plan: Frame, a: Assumptions): Load[] {
  const [b, f, p] = [base, fail, plan].map((x) => hospitalLoad(net, x, a));
  return net.dests.flatMap((d, i) => (d.kind === 'hospital' && (Math.abs(f[i] - b[i]) > 1e-9 || Math.abs(p[i] - b[i]) > 1e-9 || (b[i] > 0 && !fail.destOpen[i]))
    ? [{ dest: i, name: d.name, before: b[i], failure: f[i], plan: p[i], closed: !fail.destOpen[i] }] : []));
}

// ---- criticality (C4) -------------------------------------------------------------------

export type Critical = { kind: 'bridge' | 'road' | 'line'; key: string; name: string; edges: number[]; lossHours: number; isolates: number };

/** The links whose loss costs the most access, under the current scenario (or none). */
export function criticality(city: CityData, s: MobScenario, a: Assumptions, onProgress?: (f: number) => void): Critical[] {
  const net = network(city, a);
  const st = stateAt(city, s, a, 72, true);
  const base = roadCost(net, st, a);
  const use = usage(net, st, a);
  const g0 = roadGraph(net, st.drive, st.vOpen);
  const isolatedWith = (drive: Float64Array) => {
    const r = driveFrom(net, roadGraph(net, drive, st.vOpen), st, ['hospital'], a);
    return net.districts.filter((d) => !Number.isFinite(bestExit(r.dist, d, a).t)).length;
  };
  const h0 = driveFrom(net, g0, st, ['hospital'], a).dist;
  const iso0 = net.districts.filter((d) => !Number.isFinite(bestExit(h0, d, a).t)).length;

  const cands: Omit<Critical, 'lossHours' | 'isolates'>[] = [];
  const byBridge = new Map<string, number[]>();
  net.bridge.forEach((b, i) => { if (b && b !== 'flyover' && Number.isFinite(st.drive[i])) (byBridge.get(b) ?? byBridge.set(b, []).get(b)!).push(i); });
  for (const [id, edges] of byBridge) cands.push({ kind: 'bridge', key: id, name: city.nodes.find((n) => n.id === id)?.name ?? id, edges });
  // Busiest ordinary segments, one per street name so the list is not one road ten times.
  const seen = new Set<string>();
  [...use.keys()].filter((i) => use[i] > 0 && !net.bridge[i]).sort((x, y) => use[y] - use[x]).forEach((i) => {
    const name = city.road.e[i][7] || '';
    if (cands.length >= byBridge.size + 40 || (name && seen.has(name))) return;
    if (name) seen.add(name);
    cands.push({ kind: 'road', key: String(i), name: name || `Unnamed ${['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'][net.cls[i]]} road`, edges: [i] });
  });

  const out: Critical[] = [];
  cands.forEach((c, n) => {
    const drive = st.drive.slice();
    for (const e of c.edges) drive[e] = Infinity;
    out.push({ ...c, lossHours: roadCost(net, st, a, drive) - base, isolates: isolatedWith(drive) - iso0 });
    onProgress?.((n + 1) / (cands.length + 1));
  });

  // Transit lines: the person-hours lost on the walk-and-transit trip to hospital.
  const routes = city.transit?.routes ?? [];
  const lines = routes.map((r, i) => ({ r, i })).filter(({ i }) => st.route[i] !== 0).sort((x, y) => y.r.stops.length - x.r.stops.length).slice(0, 20);
  if (lines.length) {
    // Taking a line out leaves the roads as they are, so every evaluation shares one road graph (and its bus times).
    const pt0 = ptCost(city, net, st, a, g0);
    for (const { r, i } of lines) {
      const route = st.route.slice();
      route[i] = 0;
      out.push({ kind: 'line', key: r.id, name: `${r.mode} ${r.ref}`, edges: [], lossHours: ptCost(city, net, { ...st, route }, a, g0) - pt0, isolates: 0 });
    }
  }
  onProgress?.(1);
  return out.filter((c) => c.lossHours > 0.5).sort((x, y) => y.lossHours - x.lossHours).slice(0, 15);
}

// ---- detours and barricades (C5) ------------------------------------------------------------

export type Detour = {
  edges: number[]; reason: string; streets: string[];
  barricades: [number, number][]; via: string[]; extraMin: number | null; coords: number[]; people: number;
};

const REASON: Record<number, string> = { [FLOOD]: 'flooded', [CLOSED]: 'closed', [BRIDGE]: 'bridge out', [DEBRIS]: 'blocked by debris' };

export function detours(city: CityData, s: MobScenario, a: Assumptions, h: number, withRecovery: boolean): Detour[] {
  const net = network(city, a);
  const base = stateAt(city, NO_FAILURE, a, 0, false);
  const cur = stateAt(city, s, a, h, withRecovery);
  const use = usage(net, base, a);
  const blocked = (i: number) => cur.reason[i] !== 0 && use[i] > 0;

  // Group blocked, used segments that share a junction.
  const parent = new Int32Array(net.eA.length).map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (let v = 0; v < net.nV; v++) {
    let first = -1;
    for (let k = net.start[v]; k < net.start[v + 1]; k++) {
      const e = net.adj[k];
      if (!blocked(e)) continue;
      if (first < 0) first = e; else parent[find(e)] = find(first);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < net.eA.length; i++) if (blocked(i)) (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(i);

  const gCur = roadGraph(net, cur.drive, cur.vOpen), gBase = roadGraph(net, base.drive, base.vOpen);
  const comp = components(gCur);
  const name = (i: number) => city.road.e[i][7] || '';
  const out: Detour[] = [];
  for (const edges of groups.values()) {
    const inGroup = new Set(edges);
    // Barricades go where an open road meets the blocked stretch.
    const ends = new Set<number>();
    for (const e of edges) for (const v of [net.eA[e], net.eB[e]]) {
      if (!cur.vOpen[v]) continue;
      for (let k = net.start[v]; k < net.start[v + 1]; k++) if (!inGroup.has(net.adj[k]) && Number.isFinite(cur.drive[net.adj[k]])) { ends.add(v); break; }
    }
    const pts = [...ends];
    let best: [number, number] | null = null, far = -1;
    for (const x of pts) for (const y of pts) {
      if (comp[x] !== comp[y]) continue;
      const d = (city.road.v[x][0] - city.road.v[y][0]) ** 2 + (city.road.v[x][1] - city.road.v[y][1]) ** 2;
      if (d > far) { far = d; best = [x, y]; }
    }
    let via: string[] = [], coords: number[] = [], extraMin: number | null = null;
    if (best && best[0] !== best[1]) {
      const r = dijkstra(gCur, [[best[1], 0]], best[0]);
      if (Number.isFinite(r.dist[best[0]])) {
        const t0 = dijkstra(gBase, [[best[1], 0]], best[0]).dist[best[0]];
        extraMin = Math.max(0, r.dist[best[0]] - t0);
        let v = best[0];
        while (r.from[v] >= 0) {
          const e = r.prev[v];
          coords.push(...city.road.e[e][4]);
          const nm = name(e);
          if (nm && via[via.length - 1] !== nm) via.push(nm);
          v = r.from[v];
        }
      }
    } else { coords = []; via = []; }
    const why = [...new Set(edges.map((e) => REASON[cur.reason[e]]))].join(', ');
    out.push({
      edges, reason: why, streets: [...new Set(edges.map(name).filter(Boolean))].slice(0, 3),
      barricades: pts.map((v) => [city.road.v[v][0], city.road.v[v][1]]), via: via.slice(0, 5), extraMin, coords,
      people: Math.max(...edges.map((e) => use[e])),
    });
  }
  return out.sort((x, y) => y.people - x.people).slice(0, 12);
}

function components(g: { n: number; start: Int32Array; to: Int32Array }): Int32Array {
  const c = new Int32Array(g.n).fill(-1);
  let id = 0;
  for (let s = 0; s < g.n; s++) {
    if (c[s] >= 0) continue;
    const stack = [s];
    c[s] = id;
    while (stack.length) {
      const u = stack.pop()!;
      for (let k = g.start[u]; k < g.start[u + 1]; k++) if (c[g.to[k]] < 0) { c[g.to[k]] = id; stack.push(g.to[k]); }
    }
    id++;
  }
  return c;
}

// ---- recovery optimizer (C6) --------------------------------------------------------------------

export type PlanOption = { actions: Recovery[]; steps: { action: Recovery; gainHours: number }[]; gainHours: number; isolatedBefore: number; isolatedAfter: number };

/** Candidate actions that could help this scenario: clear what blocks a used road, bridge what failed, pump what is shallow, replace lines that are down. */
export function recoveryCandidates(city: CityData, s: MobScenario, a: Assumptions): Recovery[] {
  const net = network(city, a);
  const st = stateAt(city, s, a, 72, true);
  const use = usage(net, stateAt(city, NO_FAILURE, a, 0, false), a);
  const top = (pred: (i: number) => boolean, n: number) => [...use.keys()].filter((i) => use[i] > 0 && pred(i)).sort((x, y) => use[y] - use[x]).slice(0, n);
  const out: Recovery[] = [];
  for (const e of top((i) => st.reason[i] === CLOSED || st.reason[i] === DEBRIS, 20)) out.push({ kind: 'reopen', edge: e });
  for (const b of new Set(net.bridge.filter((b, i) => b && st.reason[i] === BRIDGE) as string[])) out.push({ kind: 'bridge', node: b });
  for (const e of top((i) => st.reason[i] === FLOOD && st.depth[i] < a['road.passable'] + a['rec.pumpMetres'], 20)) out.push({ kind: 'pump', edge: e });
  (city.transit?.routes ?? []).forEach((r, i) => { if (st.route[i] === 0) out.push({ kind: 'bus', route: r.id }); });
  // Where no road can be reopened, bring care to the people: a relief medical camp in each cut-off neighbourhood.
  const h = driveFrom(net, roadGraph(net, st.drive, st.vOpen), st, ['hospital'], a).dist;
  for (const d of net.districts) if (!Number.isFinite(bestExit(h, d, a).t)) out.push({ kind: 'camp', node: city.nodes[d.node].id });
  const have = new Set(s.recovery.map((r) => JSON.stringify(r)));
  return out.filter((r) => !have.has(JSON.stringify(r)));
}

/**
 * Best k actions on top of the plan already in the scenario. Greedy with lazy evaluation (an action's
 * gain only shrinks as others are added, so a stale gain is an upper bound). Three options: the greedy
 * plan, then the greedy plan forced to start with the second and third best first moves.
 */
export function optimizeRecovery(city: CityData, s: MobScenario, a: Assumptions, k: number, onProgress?: (f: number) => void) {
  const net = network(city, a);
  const cands = recoveryCandidates(city, s, a);
  const withPt = cands.some((c) => c.kind === 'bus');
  const h = Math.max(72, ...cands.map((c) => deployAt(c, a)));
  let evaluated = 0;
  const cost = (rec: Recovery[]) => {
    evaluated++;
    const st = stateAt(city, { ...s, recovery: [...s.recovery, ...rec] }, a, h, true);
    return roadCost(net, st, a) + (withPt ? 0.5 * ptCost(city, net, st, a) : 0);
  };
  const isolated = (rec: Recovery[]) => {
    const st = stateAt(city, { ...s, recovery: [...s.recovery, ...rec] }, a, h, true);
    const r = driveFrom(net, roadGraph(net, st.drive, st.vOpen), st, ['hospital'], a);
    const camps = campsIn(net, st);
    return net.districts.filter((d, i) => !Number.isFinite(homeTime(r.dist, d, i, 'hospital', camps, a))).length;
  };
  const j0 = cost([]);
  const first = cands.map((c, i) => ({ c, gain: j0 - cost([c]), i }));
  onProgress?.(0.3);
  first.sort((x, y) => y.gain - x.gain);

  const greedy = (banned: Set<Recovery>): Recovery[] => {
    const plan: Recovery[] = [];
    let j = j0;
    const heap = first.filter((x) => !banned.has(x.c)).map((x) => ({ c: x.c, gain: x.gain, fresh: true }));
    while (plan.length < k && heap.length) {
      heap.sort((x, y) => y.gain - x.gain);
      const top = heap[0];
      if (top.gain <= 0.01) break;
      if (!top.fresh) {
        top.gain = j - cost([...plan, top.c]);
        top.fresh = true;
        continue;
      }
      plan.push(top.c);
      j -= top.gain;
      heap.shift();
      heap.forEach((x) => (x.fresh = false));
    }
    return plan;
  };

  const options: PlanOption[] = [];
  const iso0 = isolated([]);
  // Option 1 is the greedy plan; options 2 and 3 must do without the first one or two best moves,
  // which shows the planner what the next-best ways in look like.
  const bans = [new Set<Recovery>(), new Set([first[0]?.c]), new Set([first[0]?.c, first[1]?.c])];
  const seenPlans = new Set<string>();
  bans.forEach((ban, n) => {
    const plan = greedy(ban);
    const key = JSON.stringify([...plan].map((x) => JSON.stringify(x)).sort());
    if (!plan.length || seenPlans.has(key)) return;
    seenPlans.add(key);
    const steps: PlanOption['steps'] = [];
    let prev = j0;
    plan.forEach((act, i) => { const jj = cost(plan.slice(0, i + 1)); steps.push({ action: act, gainHours: prev - jj }); prev = jj; });
    options.push({ actions: plan, steps, gainHours: j0 - prev, isolatedBefore: iso0, isolatedAfter: isolated(plan) });
    onProgress?.(0.3 + (0.7 * (n + 1)) / bans.length);
  });
  return { options, evaluated, candidates: cands.length, baselineHours: j0 };
}
