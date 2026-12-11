// Rain waterlogging: a "blue spot" screening model.
//
// Road authorities screen for blue spots, the hollows where rain collects
// once the drains are full. The ground grid is filled with the Priority-Flood
// algorithm (Barnes, Lehman and Mulla, 2014); the difference between the
// filled surface and the ground is how deep each hollow can get before it
// spills. Each hour, rain beyond the drainage capacity adds to a running
// excess; a hollow holds that excess times a concentration factor (it collects
// from a catchment larger than itself), up to its spill depth. Drains keep
// emptying it after the rain stops.
//
// This is screening, not hydraulics: the grid is tens of metres, so a hollow
// the size of an underpass is invisible to it.

import type { Assumptions } from '../assumptions';
import type { CityData } from '../engine/types';
import { MinHeap } from './engine';

const holeCache = new WeakMap<CityData, Float32Array>();

/** Depth (m) each grid cell can hold before water spills out of its hollow. */
export function hollows(city: CityData): Float32Array {
  const hit = holeCache.get(city);
  if (hit) return hit;
  const { nx, ny } = city.grid;
  const e = city.grid.e ?? [];
  const out = new Float32Array(nx * ny);
  if (e.length !== nx * ny) { holeCache.set(city, out); return out; }
  const filled = Float64Array.from(e);
  const closed = new Uint8Array(nx * ny);
  const heap = new MinHeap();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) { const c = j * nx + i; closed[c] = 1; heap.push(filled[c], c); }
  }
  while (heap.size) {
    const [z, c] = heap.pop();
    const ci = c % nx, cj = (c - ci) / nx;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj;
      if ((!di && !dj) || i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const n = j * nx + i;
      if (closed[n]) continue;
      closed[n] = 1;
      filled[n] = Math.max(e[n], z);
      heap.push(filled[n], n);
    }
  }
  for (let c = 0; c < out.length; c++) out[c] = filled[c] - e[c];
  holeCache.set(city, out);
  return out;
}

/** Excess water per unit area (m) after each hour 0..len of the rain series. */
export function excessSeries(rain: number[], a: Assumptions, hours = 72): Float64Array {
  const w = new Float64Array(hours + 1);
  let x = 0;
  for (let h = 1; h <= hours; h++) {
    x = Math.max(0, x + ((rain[h - 1] ?? 0) - a['rain.drainMmh']) / 1000);
    w[h] = x;
  }
  return w;
}

/** Ponding depth (m) per grid cell at hour h. */
export function pondingAt(city: CityData, rain: number[], a: Assumptions, h: number): Float32Array {
  const holes = hollows(city);
  const w = excessSeries(rain, a)[Math.min(72, Math.max(0, Math.round(h)))] * a['rain.concentration'];
  return Float32Array.from(holes, (d) => (d > 0.05 ? Math.min(d, w) : 0));
}

/** Grid cell index of a point. */
export function cellOf(city: CityData, lng: number, lat: number): number {
  const { bbox, nx, ny } = city.grid;
  const i = Math.min(nx - 1, Math.max(0, Math.floor(((lng - bbox[0]) / (bbox[2] - bbox[0])) * nx)));
  const j = Math.min(ny - 1, Math.max(0, Math.floor(((bbox[3] - lat) / (bbox[3] - bbox[1])) * ny)));
  return j * nx + i;
}

/** Shapes a storm into an hourly series: `mmh` for `hours`, starting at hour 0. */
export function storm(mmh: number, hours: number): number[] {
  return Array.from({ length: Math.min(72, Math.max(0, Math.round(hours))) }, () => mmh);
}
