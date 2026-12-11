// Imports an outside dataset (for example the organisers' common snapshot) into
// a city file the mobility view can open. Run:
//
//   npx tsx scripts/import-dataset.ts --key mycity --name "My City" --country India \
//     --osm roads.geojson [--gtfs ./gtfs-folder] [--places destinations.geojson|.csv] [--failures failures.geojson|.json]
//
// --osm       Overpass JSON ({ elements: [...] }) or GeoJSON whose feature properties are OSM tags
//             (what `osmium export` writes). Roads, waterways, power lines and facilities are read from it.
// --gtfs      An unzipped GTFS folder (stops.txt, routes.txt, trips.txt, stop_times.txt; frequencies.txt
//             and shapes.txt are used when present). Replaces transit read from OSM.
// --places    Extra destinations: GeoJSON points or CSV with columns name,type,lat,lon. type is one of
//             hospital, school, market, fire_station.
// --failures  Failure scenarios: either our FailurePreset JSON array, or GeoJSON features with properties
//             { scenario, type } where type is road_closure | bridge_failure | transit_outage (route_id) |
//             flood (stage, metres) | earthquake (magnitude, at the point).
//
// Elevation still comes from open terrain tiles, so flooding works on any imported city.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assemble, type El } from './build-city';
import type { CityData, FailurePreset, Transit, TransitMode } from '../lib/engine/types';

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

type Geo = { type: string; coordinates: unknown };
type Feature = { type: 'Feature'; geometry: Geo | null; properties: Record<string, unknown> | null };

/** GeoJSON features (properties = OSM tags) to Overpass-style elements. Shared vertices become shared node ids. */
export function geojsonToElements(features: Feature[]): El[] {
  const ids = new Map<string, number>();
  const nodeId = ([x, y]: number[]) => {
    const k = `${x.toFixed(6)},${y.toFixed(6)}`;
    let i = ids.get(k);
    if (i === undefined) ids.set(k, (i = ids.size + 1));
    return i;
  };
  const out: El[] = [];
  features.forEach((f, n) => {
    if (!f.geometry) return;
    const tags = Object.fromEntries(Object.entries(f.properties ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
    const g = f.geometry;
    const lines: number[][][] = g.type === 'LineString' ? [g.coordinates as number[][]] : g.type === 'MultiLineString' ? (g.coordinates as number[][][]) : [];
    if (lines.length && (tags.highway || tags.waterway || tags.natural || tags.power || tags.railway)) {
      lines.forEach((line, j) => out.push({
        type: 'way', id: n * 100 + j, tags, nodes: line.map(nodeId), geometry: line.map(([lon, lat]) => ({ lat, lon })),
      }));
      return;
    }
    const pts: number[][] = g.type === 'Point' ? [g.coordinates as number[]]
      : g.type === 'Polygon' ? (g.coordinates as number[][][])[0]
        : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][])[0][0] : lines.flat();
    if (!pts.length) return;
    const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length, lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    out.push({ type: 'node', id: n, tags, lat, lon });
  });
  return out;
}

/** Minimal RFC 4180 CSV: quoted fields, doubled quotes, CRLF. Returns rows as objects keyed by header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.trim().replace(/^﻿/, ''));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const GTFS_MODE = (t: number): TransitMode =>
  t === 0 || (t >= 900 && t < 1000) ? 'tram' : t === 1 || (t >= 400 && t < 500) ? 'metro' : t === 2 || (t >= 100 && t < 200) ? 'rail' : 'bus';
const secs = (s: string) => { const [h, m, x] = s.split(':').map(Number); return h * 3600 + m * 60 + (x || 0); };

/**
 * Reads a GTFS folder into our transit shape: one stop pattern (the longest trip) per route.
 * Big city feeds have thousands of bus routes; `maxBus` keeps the most frequent ones that run in the area.
 */
export function readGtfs(dir: string, bbox: [number, number, number, number], maxBus = 200): Transit {
  const read = (f: string) => (existsSync(join(dir, f)) ? parseCsv(readFileSync(join(dir, f), 'utf8')) : []);
  const pad = 0.01;
  const inside = (lon: number, lat: number) => lon >= bbox[0] - pad && lon <= bbox[2] + pad && lat >= bbox[1] - pad && lat <= bbox[3] + pad;
  const stopRows = read('stops.txt');
  const routes = read('routes.txt'), trips = read('trips.txt'), times = read('stop_times.txt');
  if (!stopRows.length || !routes.length || !trips.length || !times.length) throw new Error(`${dir} is missing stops, routes, trips or stop_times`);

  const stops: Transit['stops'] = [];
  const stopIndex = new Map<string, number>();
  for (const s of stopRows) {
    const lon = Number(s.stop_lon), lat = Number(s.stop_lat);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !inside(lon, lat) || s.location_type === '1') continue;
    stopIndex.set(s.stop_id, stops.length);
    const wc = s.wheelchair_boarding;
    stops.push({ id: `g${s.stop_id}`, name: s.stop_name || s.stop_id, lng: lon, lat, road: -1, hand: 0, step: wc === '1' ? 1 : wc === '2' ? 0 : -1 });
  }

  const byTrip = new Map<string, { seq: number; stop: string; dep: string }[]>();
  for (const t of times) (byTrip.get(t.trip_id) ?? byTrip.set(t.trip_id, []).get(t.trip_id)!).push({ seq: Number(t.stop_sequence), stop: t.stop_id, dep: t.departure_time || t.arrival_time });
  const freq = read('frequencies.txt');
  const shapes = new Map<string, { s: number; p: number[] }[]>();
  for (const r of read('shapes.txt')) (shapes.get(r.shape_id) ?? shapes.set(r.shape_id, []).get(r.shape_id)!).push({ s: Number(r.shape_pt_sequence), p: [Number(r.shape_pt_lon), Number(r.shape_pt_lat)] });

  const agencies = new Map(read('agency.txt').map((x) => [x.agency_id, x.agency_name]));
  const tripsOf = new Map<string, Record<string, string>[]>();
  for (const t of trips) (tripsOf.get(t.route_id) ?? tripsOf.set(t.route_id, []).get(t.route_id)!).push(t);
  const freqOf = new Map(freq.map((x) => [x.trip_id, x]));
  const out: (Transit['routes'][number] & { trips: number })[] = [];
  for (const r of routes) {
    const rt = tripsOf.get(r.route_id) ?? [];
    let best: { trip: Record<string, string>; seq: number[] } | null = null;
    for (const trip of rt) {
      const st = (byTrip.get(trip.trip_id) ?? []).sort((a, b) => a.seq - b.seq);
      const seq = st.map((x) => stopIndex.get(x.stop)).filter((x): x is number => x !== undefined);
      if (!best || seq.length > best.seq.length) best = { trip, seq };
    }
    if (!best || best.seq.length < 2) continue;
    // Headway: frequencies.txt if given, else morning-peak departures (07:00 to 10:00) in one direction.
    const f = rt.map((t) => freqOf.get(t.trip_id)).find(Boolean);
    let headway: number | null = f ? Number(f.headway_secs) / 60 : null;
    if (headway === null) {
      const dir = best.trip.direction_id;
      const n = rt.filter((t) => (t.direction_id ?? '') === (dir ?? '')).filter((t) => {
        const first = (byTrip.get(t.trip_id) ?? [])[0];
        return first && secs(first.dep) >= 7 * 3600 && secs(first.dep) < 10 * 3600;
      }).length;
      headway = n > 0 ? 180 / n : null;
    }
    const pts = (shapes.get(best.trip.shape_id) ?? []).sort((a, b) => a.s - b.s).map((x) => x.p).filter(([x, y]) => inside(x, y));
    const shape = pts.length >= 2 ? [pts.flat()] : [best.seq.flatMap((i) => [stops[i].lng, stops[i].lat])];
    out.push({
      id: `g${r.route_id}`, ref: r.route_short_name || r.route_id, name: r.route_long_name || r.route_short_name || r.route_id,
      // Some feeds file national suburban trains as subway; a "Railway" agency that is not a metro is rail.
      mode: GTFS_MODE(Number(r.route_type)) === 'metro' && /railways?$/i.test(agencies.get(r.agency_id) ?? '') && !/metro/i.test(agencies.get(r.agency_id) ?? '') ? 'rail' : GTFS_MODE(Number(r.route_type)), headway: headway && headway > 0 && headway < 240 ? Math.round(headway * 10) / 10 : null,
      stops: best.seq, shape, trips: rt.length,
    });
  }
  // Keep every rail and metro line; of the buses, the most frequent that stop at least three times in the area.
  const bus = out.filter((r) => r.mode === 'bus' && r.stops.length >= 3).sort((x, y) => y.trips - x.trips).slice(0, maxBus);
  // Rail feeds often list every train as its own route: keep one per distinct stop pattern.
  const seen = new Set<string>();
  const kept = [...out.filter((r) => r.mode !== 'bus').sort((x, y) => y.trips - x.trips), ...bus]
    .filter((r) => { const k = `${r.mode}|${[...r.stops].sort((x, y) => x - y).join(',')}`; return !seen.has(k) && (seen.add(k), true); })
    .map((r) => ({ id: r.id, ref: r.ref, name: r.name, mode: r.mode, headway: r.headway, stops: r.stops, shape: r.shape }));
  // Drop stops no kept route uses, and renumber.
  const used = new Set(kept.flatMap((r) => r.stops));
  const remap = new Map<number, number>();
  const keptStops = stops.filter((_, i) => used.has(i) && (remap.set(i, remap.size), true));
  return { source: `GTFS (${dir.split(/[\\/]/).slice(-1)[0]})`, stops: keptStops, routes: kept.map((r) => ({ ...r, stops: r.stops.map((i) => remap.get(i)!) })) };
}

/** Distance in km from a point to the nearest vertex of a road edge. */
function edgeDist(flat: number[], lon: number, lat: number) {
  let best = Infinity;
  const c = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i < flat.length; i += 2) best = Math.min(best, Math.hypot((flat[i] - lon) * c, flat[i + 1] - lat) * 111.32);
  return best;
}

export function readFailures(raw: unknown, city: CityData): FailurePreset[] {
  if (Array.isArray(raw)) return raw as FailurePreset[];
  const feats = ((raw as { features?: Feature[] })?.features ?? []).filter((f) => f.geometry);
  const sets = new Map<string, FailurePreset>();
  for (const f of feats) {
    const p = f.properties ?? {};
    const name = String(p.scenario ?? p.name ?? 'Imported failures');
    const set = sets.get(name) ?? sets.set(name, { id: `imp${sets.size}`, name, source: 'Imported failure file', closures: [], transitOff: [], bridges: [] }).get(name)!;
    const g = f.geometry!;
    const pts: number[][] = g.type === 'Point' ? [g.coordinates as number[]] : g.type === 'LineString' ? (g.coordinates as number[][])
      : g.type === 'Polygon' ? (g.coordinates as number[][][])[0] : [];
    const type = String(p.type ?? 'road_closure');
    if (type === 'transit_outage' && p.route_id != null) set.transitOff.push(`g${p.route_id}`);
    else if (type === 'flood') set.stage = Number(p.stage) || 1;
    else if (type === 'earthquake' && pts[0]) set.quake = { lng: pts[0][0], lat: pts[0][1], mag: Number(p.magnitude) || 6 };
    else if (type === 'bridge_failure') {
      for (const [lon, lat] of pts) {
        const b = city.nodes.filter((n) => n.kind === 'bridge').sort((x, y) => Math.hypot(x.lng - lon, x.lat - lat) - Math.hypot(y.lng - lon, y.lat - lat))[0];
        if (b && !set.bridges.includes(b.id)) set.bridges.push(b.id);
      }
    } else {
      // A point closes the nearest segment; a line or area closes every segment it touches.
      const near = city.road.e.map((e, i) => ({ i, d: Math.min(...pts.map(([lon, lat]) => edgeDist(e[4], lon, lat))) }));
      const hit = g.type === 'Point' ? near.sort((a, b) => a.d - b.d).slice(0, 1).filter((x) => x.d < 0.15) : near.filter((x) => x.d < 0.03);
      for (const { i } of hit) if (!set.closures.includes(i)) set.closures.push(i);
    }
  }
  return [...sets.values()];
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/import-dataset.ts')) (async () => {
  const key = arg('key'), osm = arg('osm');
  if (!key || !/^[a-z0-9-]{2,30}$/.test(key) || !osm) {
    console.error('usage: --key <a-z0-9-> --name <name> --country <country> --osm <file> [--gtfs <dir>] [--places <file>] [--failures <file>]');
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(osm, 'utf8'));
  const els: El[] = raw.elements ?? geojsonToElements(raw.features ?? []);
  const extra = arg('places');
  if (extra) {
    const txt = readFileSync(extra, 'utf8');
    const rows = extra.endsWith('.csv')
      ? parseCsv(txt).map((r) => ({ name: r.name, type: r.type, lat: Number(r.lat ?? r.latitude), lon: Number(r.lon ?? r.lng ?? r.longitude) }))
      : (JSON.parse(txt).features as Feature[]).map((f) => ({ name: String(f.properties?.name ?? ''), type: String(f.properties?.type ?? ''), lon: (f.geometry?.coordinates as number[])[0], lat: (f.geometry?.coordinates as number[])[1] }));
    const tag: Record<string, Record<string, string>> = {
      hospital: { amenity: 'hospital' }, school: { amenity: 'school' }, market: { amenity: 'marketplace' }, fire_station: { amenity: 'fire_station' },
    };
    rows.forEach((r, i) => { if (tag[r.type] && Number.isFinite(r.lat)) els.push({ type: 'node', id: 9e9 + i, lat: r.lat, lon: r.lon, tags: { ...tag[r.type], name: r.name } }); });
  }
  const roads = els.filter((e) => e.type === 'way' && /^(motorway|trunk|primary|secondary|tertiary|unclassified)(_link)?$/.test(e.tags?.highway ?? ''));
  if (!roads.length) throw new Error('no roads (highway=motorway..unclassified) found in the OSM file');
  const xs = roads.flatMap((r) => (r.geometry ?? []).flatMap((g) => (g ? [g.lon] : []))), ys = roads.flatMap((r) => (r.geometry ?? []).flatMap((g) => (g ? [g.lat] : [])));
  const bbox: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const gtfsDir = arg('gtfs');
  const data = await assemble(
    { key, name: arg('name') ?? key, country: arg('country') ?? '', center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2], bbox },
    {
      facilities: els.filter((e) => e.type === 'node' || (e.type !== 'way' && e.center)),
      roads,
      water: els.filter((e) => e.type === 'way' && (/^(river|canal)$/.test(e.tags?.waterway ?? '') || e.tags?.natural === 'coastline')),
      power: els.filter((e) => e.type === 'way' && /^(line|minor_line|cable)$/.test(e.tags?.power ?? '')),
      transit: els.filter((e) => e.type === 'relation'),
      gtfs: gtfsDir ? readGtfs(gtfsDir, bbox) : undefined,
    },
  );
  const fail = arg('failures');
  if (fail) data.presets = readFailures(JSON.parse(readFileSync(fail, 'utf8')), data);
  const file = join(process.cwd(), 'public', 'data', `${key}.json`);
  writeFileSync(file, JSON.stringify(data));
  const indexFile = join(process.cwd(), 'public', 'data', 'index.json');
  const index: { key: string; name: string; country: string }[] = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : [];
  writeFileSync(indexFile, JSON.stringify([...index.filter((c) => c.key !== key), { key, name: data.name, country: data.country }], null, 1));
  console.log(`wrote ${file}; ${data.presets?.length ?? 0} failure scenarios; added to public/data/index.json`);
})();
