'use client';

import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapGeoJSONFeature, MapMouseEvent } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { drawFlood } from '@/components/dashboard/CascadeMap';
import type { CityData } from '@/lib/engine/types';
import { BRIDGE, CLOSED, DEBRIS, FLOOD, pga, type Frame, type Quake, type Recovery } from '@/lib/mobility/engine';
import type { Leg } from '@/lib/mobility/route';
import { mapStyle } from '@/lib/mapStyle';
import { mix, P, rgbArray } from '@/lib/palette';

maplibregl.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');

export type Tool = 'inspect' | 'report' | 'close' | 'bridge' | 'quake' | 'route' | 'reopen' | 'pump' | 'tempbridge' | 'shuttle';
export type Overlay = { kind: 'line'; coords: number[]; color: string; width?: number } | { kind: 'point'; lng: number; lat: number; label: string; color: string };

export type MobView = {
  frame: Frame | null;
  stage: number;
  /** Rain ponding depth per grid cell, metres. */
  pond: Float32Array | null;
  quake: Quake | null;
  quakeRings: number[];
  closures: number[];
  bridgesFailed: string[];
  recovery: Recovery[];
  legs: Leg[];
  origin: [number, number] | null;
  selectedDistrict: number;
  overlays: Overlay[];
  /** Colour roads by: drive time to hospital, or street lighting. */
  roadColour: 'time' | 'lit' | 'load';
  load: Float32Array | null;
};

type Props = {
  city: CityData;
  view: MobView;
  tool: Tool;
  onRoad: (edge: number) => void;
  onBridge: (id: string) => void;
  onStop: (i: number) => void;
  onDistrict: (i: number) => void;
  onPoint: (lng: number, lat: number) => void;
  onReady?: (m: maplibregl.Map) => void;
};

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const MODE_COLOUR: Record<string, string> = { bus: P.dusk, metro: P.plum, rail: mix(P.plum, P.ink, 0.4), tram: P.ember, shuttle: P.amber, walk: mix(P.ink, P.cream, 0.35), drive: P.coral };
const pairs = (flat: number[]) => { const out: [number, number][] = []; for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };

export default function MobilityMap({ city, view, tool, onRoad, onBridge, onStop, onDistrict, onPoint, onReady }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const cb = useRef({ onRoad, onBridge, onStop, onDistrict, onPoint, tool });
  const latest = useRef({ city, view });
  const prevFrame = useRef<Frame | null>(null);
  const prevColour = useRef<string>('');
  useEffect(() => {
    cb.current = { onRoad, onBridge, onStop, onDistrict, onPoint, tool };
    latest.current = { city, view };
  });

  useEffect(() => {
    if (!holder.current) return;
    const [w, s, e, n] = city.bbox;
    const c = document.createElement('canvas');
    c.width = city.grid.nx; c.height = city.grid.ny;
    canvas.current = c;
    const m = new maplibregl.Map({
      container: holder.current, style: mapStyle(), bounds: [[w, s], [e, n]], fitBoundsOptions: { padding: 20 },
      maxBounds: [[w - 0.08, s - 0.08], [e + 0.08, n + 0.08]], attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap contributors · OpenFreeMap' }), 'bottom-left');
    m.on('error', (ev) => console.warn('[map]', ev.error?.message ?? ev));

    m.on('load', () => {
      m.addSource('flood', { type: 'canvas', canvas: c, animate: true, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
      m.addLayer({ id: 'flood', type: 'raster', source: 'flood', paint: { 'raster-opacity': 0.75, 'raster-fade-duration': 0 } });

      m.addSource('quake', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'quake-rings', type: 'line', source: 'quake', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': P.signal, 'line-width': 1.2, 'line-dasharray': [3, 2], 'line-opacity': 0.7 } });

      m.addSource('roads', {
        type: 'geojson', promoteId: 'i',
        data: { type: 'FeatureCollection', features: city.road.e.map(([, , , br, flat], i) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: pairs(flat) }, properties: { i, b: br && br !== 'flyover' ? 1 : 0 } })) },
      });
      const timeColour = ['interpolate', ['linear'], ['coalesce', ['feature-state', 't'], 0], 0, P.lagoon, 10, mix(P.lagoon, P.amber, 0.6), 20, P.amber, 35, P.coral, 60, P.dusk, 998, P.dusk, 999, P.plum] as maplibregl.ExpressionSpecification;
      m.addLayer({
        id: 'roads', type: 'line', source: 'roads',
        paint: {
          'line-color': ['case',
            ['==', ['coalesce', ['feature-state', 'r'], 0], FLOOD], mix(P.lagoon, P.plum, 0.45),
            ['>', ['coalesce', ['feature-state', 'r'], 0], 0], P.signal,
            ['==', ['feature-state', 'mode'], 1], ['match', ['coalesce', ['feature-state', 'lit'], -1], 1, P.amber, 0, P.plum, mix(P.ink, P.cream, 0.6)],
            ['==', ['feature-state', 'mode'], 2], ['interpolate', ['linear'], ['coalesce', ['feature-state', 'load'], 0], 0, mix(P.lagoon, P.cream, 0.3), 0.6, P.amber, 1, P.coral, 1.5, P.signal],
            timeColour] as maplibregl.ExpressionSpecification,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, ['case', ['>', ['coalesce', ['feature-state', 'r'], 0], 0], 2.6, 1.3], 16, ['case', ['>', ['coalesce', ['feature-state', 'r'], 0], 0], 7, 4]],
          'line-opacity': 0.9,
        },
      });
      m.addLayer({ id: 'roads-hit', type: 'line', source: 'roads', paint: { 'line-color': P.ink, 'line-width': 10, 'line-opacity': 0 } });
      m.addLayer({
        id: 'pumped', type: 'line', source: 'roads', filter: ['==', ['get', 'i'], -1],
        paint: { 'line-color': P.lagoon, 'line-width': 8, 'line-opacity': 0.35 },
      });

      const t = city.transit;
      m.addSource('transit', {
        type: 'geojson', promoteId: 'i',
        data: { type: 'FeatureCollection', features: (t?.routes ?? []).flatMap((r, i) => (r.shape.length ? r.shape : [r.stops.flatMap((k) => [t!.stops[k].lng, t!.stops[k].lat])]).map((f) => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: pairs(f) }, properties: { i, mode: r.mode } }))) },
      });
      m.addLayer({
        id: 'transit', type: 'line', source: 'transit',
        paint: {
          'line-color': ['match', ['get', 'mode'], 'metro', MODE_COLOUR.metro, 'rail', MODE_COLOUR.rail, 'tram', MODE_COLOUR.tram, MODE_COLOUR.bus],
          'line-width': ['match', ['get', 'mode'], 'bus', 1.6, 3],
          'line-opacity': ['match', ['coalesce', ['feature-state', 's'], 1], 0, 0.12, 2, 0.5, 0.75],
          'line-dasharray': [2, 1],
        },
      });
      m.addSource('broken', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'broken', type: 'line', source: 'broken', paint: { 'line-color': P.signal, 'line-width': 3, 'line-opacity': 0.85 } });
      m.addSource('stops', {
        type: 'geojson', promoteId: 'i',
        data: { type: 'FeatureCollection', features: (t?.stops ?? []).map((s, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { i, n: s.name } })) },
      });
      m.addLayer({
        id: 'stops', type: 'circle', source: 'stops', minzoom: 12,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2, 16, 5],
          'circle-color': ['case', ['==', ['coalesce', ['feature-state', 'open'], 1], 0], P.signal, P.cream],
          'circle-stroke-color': P.plum, 'circle-stroke-width': 1,
        },
      });

      m.addSource('bridges', {
        type: 'geojson', promoteId: 'i',
        data: { type: 'FeatureCollection', features: city.nodes.flatMap((n, i) => (n.kind === 'bridge' ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [n.lng, n.lat] }, properties: { i, id: n.id, n: n.name } }] : [])) },
      });
      m.addLayer({
        id: 'bridges', type: 'circle', source: 'bridges',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 4, 16, 9],
          'circle-color': ['case', ['boolean', ['feature-state', 'failed'], false], P.signal, ['boolean', ['feature-state', 'temp'], false], P.lagoon, P.cream],
          'circle-stroke-color': P.ink, 'circle-stroke-width': 1.4,
        },
      });

      m.addSource('dests', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'dests', type: 'circle', source: 'dests', minzoom: 11.5,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 11.5, ['match', ['get', 'k'], 'hospital', 3.5, 2.2], 16, ['match', ['get', 'k'], 'hospital', 8, 5]],
          'circle-color': ['case', ['==', ['get', 'open'], 0], P.signal, ['match', ['get', 'k'], 'hospital', P.coral, 'school', P.amber, 'market', P.ember, P.dusk]],
          'circle-stroke-color': P.cream, 'circle-stroke-width': 1,
        },
      });
      m.addLayer({
        id: 'dest-letters', type: 'symbol', source: 'dests', minzoom: 14.5,
        layout: { 'text-field': ['get', 'l'], 'text-font': ['Noto Sans Regular'], 'text-size': 9, 'text-allow-overlap': true },
        paint: { 'text-color': P.ink },
      });

      m.addSource('districts', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'districts', type: 'circle', source: 'districts',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 9, 15, 24],
          'circle-color': ['case', ['==', ['get', 'iso'], 1], P.signal, ['==', ['get', 'late'], 1], P.amber, P.lagoon],
          'circle-opacity': ['case', ['==', ['get', 'sel'], 1], 0.45, 0.16],
          'circle-stroke-width': ['case', ['==', ['get', 'sel'], 1], 2.5, 1],
          'circle-stroke-color': ['case', ['==', ['get', 'iso'], 1], P.signal, ['==', ['get', 'late'], 1], P.amber, P.lagoon],
        },
      });
      m.addLayer({
        id: 'district-names', type: 'symbol', source: 'districts', minzoom: 13,
        layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.6], 'text-anchor': 'top', 'text-max-width': 9 },
        paint: { 'text-color': P.ink, 'text-halo-color': P.cream, 'text-halo-width': 1.6 },
      });

      m.addSource('trip', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'trip-casing', type: 'line', source: 'trip', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.cream, 'line-width': ['+', ['coalesce', ['get', 'w'], 4], 3] } });
      m.addLayer({ id: 'trip', type: 'line', source: 'trip', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['coalesce', ['get', 'w'], 4] } });
      m.addLayer({
        id: 'marks', type: 'circle', source: 'trip', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 9, 'circle-color': ['get', 'c'], 'circle-stroke-color': P.ink, 'circle-stroke-width': 1.5 },
      });
      m.addLayer({
        id: 'mark-letters', type: 'symbol', source: 'trip', filter: ['==', ['geometry-type'], 'Point'],
        layout: { 'text-field': ['get', 'l'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-allow-overlap': true },
        paint: { 'text-color': P.ink },
      });

      const idOf = (ev: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => Number(ev.features?.[0]?.properties?.i);
      const on = (layer: string, f: (ev: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => void) => {
        m.on('click', layer, f);
        m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'));
        m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''));
      };
      let handled = false;
      on('bridges', (ev) => { const tl = cb.current.tool; if (tl === 'bridge' || tl === 'tempbridge' || tl === 'inspect') { handled = true; cb.current.onBridge(String(ev.features?.[0]?.properties?.id)); } });
      on('stops', (ev) => { if (cb.current.tool === 'shuttle' && !handled) { handled = true; cb.current.onStop(idOf(ev)); } });
      on('districts', (ev) => { if ((cb.current.tool === 'inspect') && !handled) { handled = true; cb.current.onDistrict(idOf(ev)); } });
      on('roads-hit', (ev) => { const tl = cb.current.tool; if ((tl === 'close' || tl === 'reopen' || tl === 'pump' || tl === 'report') && !handled) { handled = true; cb.current.onRoad(idOf(ev)); } });
      m.on('click', (ev) => {
        if (!handled && (cb.current.tool === 'quake' || cb.current.tool === 'route')) cb.current.onPoint(ev.lngLat.lng, ev.lngLat.lat);
        handled = false;
      });

      ready.current = true;
      prevFrame.current = null;
      prevColour.current = '';
      paint(m, latest.current, c, prevFrame, prevColour);
      onReady?.(m);
    });
    return () => { ready.current = false; m.remove(); map.current = null; };
    // A new city is a new map; everything else updates in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city.key]);

  useEffect(() => {
    if (map.current && ready.current && canvas.current) paint(map.current, latest.current, canvas.current, prevFrame, prevColour);
  });

  return <div ref={holder} className="h-full w-full" role="application" aria-label={`Map of ${city.name}: roads, public transport and simulated failures`} />;
}

function paint(m: maplibregl.Map, cur: { city: CityData; view: MobView }, cv: HTMLCanvasElement, prevFrame: { current: Frame | null }, prevColour: { current: string }) {
  const { city: c, view: v } = cur;
  drawFlood(cv, c, v.stage);
  if (v.pond) {
    // Blue spots on top of the river flood.
    const ctx = cv.getContext('2d')!;
    const img = ctx.getImageData(0, 0, cv.width, cv.height);
    const [r, g, b] = rgbArray(mix(P.dusk, P.lagoon, 0.35));
    v.pond.forEach((d, i) => {
      if (d < 0.05) return;
      img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = Math.max(img.data[i * 4 + 3], Math.round(120 + 100 * Math.min(1, d / 1.5)));
    });
    ctx.putImageData(img, 0, 0);
  }
  const f = v.frame;
  const colourKey = `${v.roadColour}|${v.load ? v.load.length : 0}`;
  if (f && (f !== prevFrame.current || colourKey !== prevColour.current)) {
    const mode = v.roadColour === 'lit' ? 1 : v.roadColour === 'load' ? 2 : 0;
    c.road.e.forEach(([x, y, , , , , lit], i) => {
      const t = Math.max(f.vHospital[x], f.vHospital[y]);
      m.setFeatureState({ source: 'roads', id: i }, { r: f.reason[i], t: Number.isFinite(t) ? Math.min(998, t) : 999, mode, lit: lit ?? -1, load: v.load?.[i] ?? 0 });
    });
    (c.transit?.routes ?? []).forEach((_, i) => m.setFeatureState({ source: 'transit', id: i }, { s: f.route[i] }));
    (c.transit?.stops ?? []).forEach((_, i) => m.setFeatureState({ source: 'stops', id: i }, { open: f.stopOpen[i] }));
    const segs: GeoJSON.Feature[] = [];
    (c.transit?.routes ?? []).forEach((r, ri) => f.broken[ri]?.forEach((b, j) => {
      if (!b || f.route[ri] === 0) return;
      const a = c.transit!.stops[r.stops[j]], z = c.transit!.stops[r.stops[j + 1]];
      segs.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[a.lng, a.lat], [z.lng, z.lat]] }, properties: {} });
    }));
    (m.getSource('broken') as GeoJSONSource).setData({ type: 'FeatureCollection', features: segs });
    m.setFilter('pumped', ['in', ['get', 'i'], ['literal', [...f.pumped].flatMap((p, i) => (p ? [i] : []))]]);
    prevFrame.current = f;
    prevColour.current = colourKey;
  }
  // Destinations and neighbourhoods are few enough to resend.
  const net = f ? f : null;
  const dests: GeoJSON.Feature[] = [];
  const LETTER: Record<string, string> = { hospital: 'H', school: 'S', market: 'M', fire_station: 'F' };
  let di = 0;
  for (const n of c.nodes) if (n.kind === 'hospital' && n.road >= 0) dests.push(point(n, { k: 'hospital', l: 'H', open: net ? net.acc.destReach[di++] : 1 }));
  for (const p of c.places ?? []) if (p.road >= 0) dests.push(point(p, { k: p.kind, l: LETTER[p.kind], open: net ? net.acc.destReach[di++] : 1 }));
  (m.getSource('dests') as GeoJSONSource).setData({ type: 'FeatureCollection', features: dests });

  const districts: GeoJSON.Feature[] = [];
  let k = 0;
  c.nodes.forEach((n) => {
    if (n.kind !== 'district' || n.road < 0) return;
    const t = f ? f.acc.dDrive.hospital[k] : 0;
    const resp = f ? f.acc.dResponse[k] : 0;
    districts.push(point(n, { i: k, n: n.name, iso: Number.isFinite(t) ? 0 : 1, late: resp > 30 ? 1 : 0, sel: v.selectedDistrict === k ? 1 : 0 }));
    k++;
  });
  (m.getSource('districts') as GeoJSONSource).setData({ type: 'FeatureCollection', features: districts });

  const failed = new Set(v.bridgesFailed), temp = new Set(v.recovery.filter((r) => r.kind === 'bridge').map((r) => (r as { node: string }).node));
  c.nodes.forEach((n, i) => { if (n.kind === 'bridge') m.setFeatureState({ source: 'bridges', id: i }, { failed: failed.has(n.id), temp: temp.has(n.id) }); });

  const q = v.quake;
  const rings: GeoJSON.Feature[] = q ? v.quakeRings.filter((r) => r > 0).map((r) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: circle(q, r) }, properties: {} })) : [];
  (m.getSource('quake') as GeoJSONSource).setData({ type: 'FeatureCollection', features: rings });

  const trip: GeoJSON.Feature[] = [];
  for (const o of v.overlays) {
    if (o.kind === 'line') trip.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pairs(o.coords) }, properties: { c: o.color, w: o.width ?? 3 } });
  }
  for (const l of v.legs) trip.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pairs(l.coords) }, properties: { c: MODE_COLOUR[l.mode] ?? P.coral, w: l.mode === 'walk' ? 3 : 5 } });
  for (const o of v.overlays) if (o.kind === 'point') trip.push(point(o, { c: o.color, l: o.label }));
  if (v.origin) trip.push({ type: 'Feature', geometry: { type: 'Point', coordinates: v.origin }, properties: { c: P.amber, l: 'A' } });
  if (q) trip.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [q.lng, q.lat] }, properties: { c: P.signal, l: 'Q' } });
  for (const r of v.recovery) {
    if (r.kind === 'reopen' || r.kind === 'pump') {
      const [x, y] = c.road.e[r.edge] ?? [];
      if (x === undefined) continue;
      const p = { lng: (c.road.v[x][0] + c.road.v[y][0]) / 2, lat: (c.road.v[x][1] + c.road.v[y][1]) / 2 };
      trip.push(point(p, { c: P.lagoon, l: r.kind === 'pump' ? 'P' : 'R' }));
    } else if (r.kind === 'shuttle') {
      const s = c.transit!.stops;
      trip.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[s[r.from].lng, s[r.from].lat], [s[r.to].lng, s[r.to].lat]] }, properties: { c: P.amber, w: 4 } });
    }
  }
  (m.getSource('trip') as GeoJSONSource).setData({ type: 'FeatureCollection', features: trip });
}

function point(p: { lng: number; lat: number }, properties: Record<string, unknown>): GeoJSON.Feature {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties };
}

/** A ring of radius `rKm` around a point, as map coordinates. */
function circle(c: { lng: number; lat: number }, rKm: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * 2 * Math.PI;
    out.push([c.lng + (rKm / (111.32 * Math.cos((c.lat * Math.PI) / 180))) * Math.cos(t), c.lat + (rKm / 111.32) * Math.sin(t)]);
  }
  return out;
}

/** Distance in km at which shaking falls to `g`, or 0 if it never reaches it. */
export function radiusFor(mag: number, g: number): number {
  if (pga(mag, 0) < g) return 0;
  let lo = 0, hi = 500;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (pga(mag, mid) >= g) lo = mid; else hi = mid; }
  return lo;
}

export const REASON_LABEL: Record<number, string> = { [FLOOD]: 'flooded', [CLOSED]: 'closed', [BRIDGE]: 'bridge out', [DEBRIS]: 'debris' };
