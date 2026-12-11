// Turns raw OSM around the Saidapet bridge (Chennai) and the city file into the
// small data files the film draws from. Everything on screen comes from these.
import { readFileSync, writeFileSync } from 'node:fs';

const osm = JSON.parse(readFileSync('assets/data/saidapet-osm.json', 'utf8')).elements;
const city = JSON.parse(readFileSync('../../public/data/chennai.json', 'utf8'));
const O = { lng: 80.225, lat: 13.0175 }; // the Maraimalai Adigal (Saidapet) bridge
const kx = 111320 * Math.cos((O.lat * Math.PI) / 180), ky = 110574;
const xy = (lng, lat) => [Math.round((lng - O.lng) * kx * 10) / 10, Math.round((lat - O.lat) * ky * 10) / 10];
const { bbox, nx, ny, h } = city.grid;
const hand = (lng, lat) => {
  const i = Math.min(nx - 1, Math.max(0, Math.floor(((lng - bbox[0]) / (bbox[2] - bbox[0])) * nx)));
  const j = Math.min(ny - 1, Math.max(0, Math.floor(((bbox[3] - lat) / (bbox[3] - bbox[1])) * ny)));
  const v = h[j * nx + i];
  return v === -32768 ? 99 : v / 10;
};
const R = 900; // metres from the bridge
const inside = ([x, y]) => Math.abs(x) <= R && Math.abs(y) <= R;
const ring = (g) => (g ?? []).filter(Boolean).map((p) => xy(p.lon, p.lat));
const area = (pts) => Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y; }, 0)) / 2;

const buildings = [];
let tagged = 0;
for (const e of osm) {
  if (e.type !== 'way' || !e.tags?.building) continue;
  const pts = ring(e.geometry);
  if (pts.length < 4) continue;
  const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
  if (!inside(c)) continue;
  const lv = Number(e.tags['building:levels']), ht = Number(String(e.tags.height ?? '').replace(/m$/, ''));
  let height;
  if (ht > 0) { height = ht; tagged++; } else if (lv > 0) { height = lv * 3.2; tagged++; } else height = area(pts) > 800 ? 12.8 : 6.4; // assumed: 2 floors, or 4 for big footprints
  const g = e.geometry.filter(Boolean);
  const lng = g.reduce((s, p) => s + p.lon, 0) / g.length, lat = g.reduce((s, p) => s + p.lat, 0) / g.length;
  buildings.push({ p: pts.slice(0, -1), h: Math.round(height * 10) / 10, w: hand(lng, lat) });
}
// Water: closed areas as polygons (multipolygon pieces stitched into rings), canals and rivers as lines.
const stitch = (parts) => {
  const rings = [], open = parts.map((g) => g.filter(Boolean).map((p) => [p.lon, p.lat]));
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  while (open.length) {
    let cur = open.shift();
    for (let guard = 0; guard < 500 && !same(cur[0], cur[cur.length - 1]); guard++) {
      const k = open.findIndex((q) => same(q[0], cur[cur.length - 1]) || same(q[q.length - 1], cur[cur.length - 1]));
      if (k < 0) break;
      const q = open.splice(k, 1)[0];
      cur = cur.concat(same(q[0], cur[cur.length - 1]) ? q.slice(1) : q.reverse().slice(1));
    }
    rings.push(cur);
  }
  return rings.map((r) => r.map(([lon, lat]) => xy(lon, lat)));
};
const water = [], channels = [];
for (const e of osm) {
  if (e.tags?.building || e.tags?.highway) continue;
  if (e.type === 'relation') { for (const r of stitch((e.members ?? []).filter((m) => m.role === 'outer').map((m) => m.geometry))) if (r.length >= 4) water.push(r); continue; }
  const pts = ring(e.geometry);
  const g = e.geometry.filter(Boolean);
  const closed = g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
  if (closed) water.push(pts);
  else if (e.tags?.waterway) channels.push({ p: pts, w: Number(e.tags.width) || 12 });
}
const roads = [];
for (const e of osm) {
  if (e.type !== 'way' || !e.tags?.highway) continue;
  const pts = ring(e.geometry);
  if (!pts.some(inside)) continue;
  const g = e.geometry.filter(Boolean);
  const low = Math.min(...g.map((p) => hand(p.lon, p.lat)));
  const major = /^(trunk|primary|secondary|motorway)/.test(e.tags.highway);
  roads.push({ p: pts, m: major ? 1 : 0, w: e.tags.bridge ? 99 : low, b: e.tags.bridge ? 1 : 0, n: e.tags.name ?? '' });
}
writeFileSync('assets/data/saidapet.json', JSON.stringify({ origin: O, radius: R, buildings, water, channels, roads }));
writeFileSync('assets/data/saidapet-facts.json', JSON.stringify({ buildings: buildings.length, heightTagged: tagged, roads: roads.length }, null, 1));
console.log('buildings', buildings.length, 'height tagged', tagged, 'water', water.length, 'roads', roads.length, (JSON.stringify({ buildings, water, roads }).length / 1e6).toFixed(2), 'MB');

// The network scene: the city's real road graph, transit lines and essential places, in 0..1 coordinates.
const [w0, s0, e0, n0] = city.bbox;
const u = (lng, lat) => [Math.round(((lng - w0) / (e0 - w0)) * 1000) / 1000, Math.round(((n0 - lat) / (n0 - s0)) * 1000) / 1000];
const net = {
  roads: city.road.e.filter((e) => (e[5] ?? 5) <= 3).map((e) => { const p = []; for (let i = 0; i < e[4].length; i += 2) p.push(...u(e[4][i], e[4][i + 1])); return p; }),
  minor: city.road.e.filter((e) => (e[5] ?? 5) > 3).map((e) => { const p = []; for (let i = 0; i < e[4].length; i += 2) p.push(...u(e[4][i], e[4][i + 1])); return p; }),
  lines: city.transit.routes.filter((r) => r.mode !== 'bus').concat(city.transit.routes.filter((r) => r.mode === 'bus').slice(0, 40)).map((r) => ({ mode: r.mode, p: r.stops.flatMap((k) => u(city.transit.stops[k].lng, city.transit.stops[k].lat)) })),
  places: [
    ...city.nodes.filter((n) => n.kind === 'hospital').map((n) => ({ k: 'H', p: u(n.lng, n.lat) })),
    ...city.places.map((p) => ({ k: p.kind === 'school' ? 'S' : p.kind === 'market' ? 'M' : 'F', p: u(p.lng, p.lat) })),
  ],
  saidapet: u(80.22395, 13.02082),
};
writeFileSync('assets/data/network.json', JSON.stringify(net));
console.log('network', net.roads.length, 'major,', net.minor.length, 'minor roads,', net.lines.length, 'lines,', net.places.length, 'places');

// Scenes load their data as plain scripts (no fetch at render time).
writeFileSync('assets/data/saidapet.js', `window.__saidapet = ${readFileSync('assets/data/saidapet.json', 'utf8')};`);
writeFileSync('assets/data/network.js', `window.__network = ${readFileSync('assets/data/network.json', 'utf8')};`);
