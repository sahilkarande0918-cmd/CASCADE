// Crowding in the busiest hour: where the trips that used to take a closed road
// or a stopped line end up, against the capacity of what is left.
//
// Every neighbourhood makes peak-hour trips to its nearest hospital, school and
// market. Road trips follow the fastest open road route; the rest follow the
// fastest walk-and-transit route. Loads are compared with capacity per road
// class and per line (vehicles an hour times people per vehicle).

import type { Assumptions } from '../assumptions';
import type { CityData } from '../engine/types';
import { ROAD_CLASSES } from '../engine/types';
import {
  bestExit, dijkstra, driveFrom, network, NO_FAILURE, roadGraph, stateAt, TAG_RIDE, transitGraph,
  type DestKind, type MobScenario, type Net, type State,
} from './engine';

const KINDS: DestKind[] = ['hospital', 'school', 'market'];

export type Crowding = {
  /** Per road segment: peak-hour vehicles divided by capacity. */
  road: Float32Array;
  /** Per transit line: peak-hour riders divided by capacity. */
  line: Float32Array;
};

function load(city: CityData, net: Net, st: State, a: Assumptions): Crowding {
  const g = roadGraph(net, st.drive, st.vOpen);
  const tg = transitGraph(city, net, st, a, g);
  const vol = new Float64Array(net.eA.length);
  const routes = city.transit?.routes ?? [];
  const riders = new Float64Array(routes.length);
  const share = a['crowd.carShare'];
  for (const k of KINDS) {
    const r = driveFrom(net, g, st, [k], a);
    const src: [number, number][] = [];
    net.dests.forEach((d, i) => { if (d.kind === k && st.destOpen[i]) src.push([d.road, 0]); });
    const p = dijkstra(tg, src);
    for (const d of net.districts) {
      const trips = (d.pop * a['crowd.tripRate']) / KINDS.length;
      // Road vehicles along the fastest road route.
      let v = bestExit(r.dist, d, a).v;
      if (Number.isFinite(r.dist[v])) {
        const cars = (trips * share) / a['crowd.occupancy'];
        for (let guard = 0; r.from[v] >= 0 && guard < net.nV; guard++) { vol[r.prev[v]] += cars; v = r.from[v]; }
      }
      // Riders along the fastest walk-and-transit route: count each line once per trip.
      v = bestExit(p.dist, d, a).v;
      if (Number.isFinite(p.dist[v])) {
        const seen = new Set<number>();
        for (let guard = 0; p.from[v] >= 0 && guard < tg.n; guard++) {
          const tag = p.prev[v];
          if ((tag & ~0xffffff) === TAG_RIDE) seen.add(tag & 0xffffff);
          v = p.from[v];
        }
        for (const ri of seen) riders[ri] += trips * (1 - share);
      }
    }
  }
  const road = Float32Array.from(vol, (x, i) => x / a[`cap.${ROAD_CLASSES[net.cls[i]]}` as keyof Assumptions]);
  const line = Float32Array.from(riders, (x, i) => {
    const r = routes[i];
    const perHour = 60 / (r.headway ?? a[`headway.${r.mode}` as keyof Assumptions]);
    return x / (perHour * a[`cap.${r.mode}` as keyof Assumptions]);
  });
  return { road, line };
}

export type CrowdReport = {
  before: Crowding; now: Crowding;
  /** Busiest roads now, one per street name, with their load before. */
  roads: { edges: number[]; name: string; before: number; now: number }[];
  lines: { route: number; name: string; before: number; now: number }[];
};

export function crowding(city: CityData, s: MobScenario, a: Assumptions, h: number, withRecovery: boolean): CrowdReport {
  const net = network(city, a);
  const before = load(city, net, stateAt(city, NO_FAILURE, a, 0, false), a);
  const now = load(city, net, stateAt(city, s, a, h, withRecovery), a);
  const byName = new Map<string, { edges: number[]; name: string; before: number; now: number }>();
  now.road.forEach((x, i) => {
    if (x < 0.8) return;
    const name = city.road.e[i][7] || `Unnamed ${ROAD_CLASSES[net.cls[i]]} road`;
    const row = byName.get(name) ?? byName.set(name, { edges: [], name, before: 0, now: 0 }).get(name)!;
    row.edges.push(i);
    if (x > row.now) { row.now = x; row.before = before.road[i]; }
  });
  const routes = city.transit?.routes ?? [];
  return {
    before, now,
    roads: [...byName.values()].sort((x, y) => (y.now - y.before) - (x.now - x.before)).slice(0, 10),
    lines: routes.map((r, i) => ({ route: i, name: `${r.mode} ${r.ref}`, before: before.line[i], now: now.line[i] }))
      .filter((x) => x.now >= 0.8 || x.before >= 0.8).sort((x, y) => (y.now - y.before) - (x.now - x.before)).slice(0, 8),
  };
}
