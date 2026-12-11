// Turning a shortest-path search into a route a person can follow: legs of
// walking, driving and riding, with the line to take and the minutes each costs.

import type { Assumptions } from '../assumptions';
import type { CityData } from '../engine/types';
import { analyse, dijkstra, network, stateAt, TAG_ALIGHT, TAG_BOARD, TAG_RIDE, TAG_SHUTTLE, type DestKind, type MobScenario } from './engine';

export type Leg = { mode: 'drive' | 'walk' | 'bus' | 'metro' | 'rail' | 'tram' | 'shuttle'; label: string; minutes: number; coords: number[] };
export type Trip = { minutes: number; legs: Leg[]; dest: string } | null;
export type RouteAnswer = { drive: Trip; pt: Trip };

/** Fastest trip from junction `origin` to the nearest open place of `kind`, by car and by walking plus transit. */
export function routeFrom(city: CityData, s: MobScenario, a: Assumptions, h: number, rec: boolean, origin: number, kind: DestKind): RouteAnswer {
  const net = network(city, a);
  const st = stateAt(city, s, a, h, rec);
  const { g, tg } = analyse(city, net, st, a);
  const src: [number, number][] = [];
  const srcDest = new Map<number, string>();
  net.dests.forEach((d, i) => {
    if (d.kind !== kind || !st.destOpen[i]) return;
    const c = (d.gap / a['mob.accessKmh']) * 60;
    src.push([d.road, c]);
    if (!srcDest.has(d.road)) srcDest.set(d.road, d.name);
  });
  const seg = (e: number) => city.road.e[e][4];

  // Driving: the search ran outwards from the destinations, so `from` points towards one.
  const dg = dijkstra(g, src.filter(([r]) => st.vOpen[r]));
  let drive: Trip = null;
  if (Number.isFinite(dg.dist[origin])) {
    const coords: number[] = [];
    let v = origin;
    while (dg.from[v] >= 0) { coords.push(...seg(dg.prev[v])); v = dg.from[v]; }
    drive = { minutes: dg.dist[origin], dest: srcDest.get(v) ?? '', legs: [{ mode: 'drive', label: 'Drive', minutes: dg.dist[origin], coords }] };
  }

  // Walking plus public transport, on the reversed graph: following `from` walks forwards in time.
  const pg = dijkstra(tg, src);
  let pt: Trip = null;
  if (Number.isFinite(pg.dist[origin])) {
    const stops = city.transit?.stops ?? [], routes = city.transit?.routes ?? [];
    const legs: Leg[] = [];
    const push = (mode: Leg['mode'], label: string, minutes: number, coords: number[]) => {
      const last = legs[legs.length - 1];
      if (last && last.mode === mode && last.label === label) { last.minutes += minutes; last.coords.push(...coords); }
      else legs.push({ mode, label, minutes, coords: [...coords] });
    };
    let v = origin;
    while (pg.from[v] >= 0) {
      const u = pg.from[v], tag = pg.prev[v], w = pg.dist[v] - pg.dist[u];
      const kindTag = tag & ~0xffffff, idx = tag & 0xffffff;
      if (kindTag === 0) push('walk', 'Walk', w, seg(idx));
      else if (kindTag === TAG_RIDE || kindTag === TAG_BOARD || kindTag === TAG_ALIGHT) {
        const r = routes[idx];
        const p = (n: number) => (n >= net.nV ? [stops[tg.nodeStop[n - net.nV]].lng, stops[tg.nodeStop[n - net.nV]].lat] : [city.road.v[n][0], city.road.v[n][1]]);
        if (kindTag === TAG_RIDE) push(r.mode, `${r.mode === 'bus' ? 'Bus' : r.mode === 'metro' ? 'Metro' : r.mode === 'rail' ? 'Train' : 'Tram'} ${r.ref}`, w, [...p(v), ...p(u)]);
        else push('walk', 'Walk', w, [...p(v), ...p(u)]);
      } else if (kindTag === TAG_SHUTTLE) push('shuttle', 'Shuttle bus', w, [city.road.v[v][0], city.road.v[v][1], city.road.v[u][0], city.road.v[u][1]]);
      v = u;
    }
    // Boarding arcs carry the wait; fold tiny walk legs (the stop's access) into a clear sequence.
    pt = { minutes: pg.dist[origin], dest: srcDest.get(v) ?? '', legs: legs.filter((l) => l.minutes > 0.05 || l.mode !== 'walk') };
  }
  return { drive, pt };
}
