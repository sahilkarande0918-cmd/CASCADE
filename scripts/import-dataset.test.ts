import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { geojsonToElements, parseCsv, readGtfs } from './import-dataset';

test('csv: quotes, doubled quotes, CRLF', () => {
  expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n1,\n')).toEqual([{ a: 'x, y', b: 'say "hi"' }, { a: '1', b: '' }]);
});

test('geojson: shared vertices become shared node ids', () => {
  const els = geojsonToElements([
    { type: 'Feature', properties: { highway: 'primary' }, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 0]] } },
    { type: 'Feature', properties: { highway: 'primary' }, geometry: { type: 'LineString', coordinates: [[1, 0], [1, 1]] } },
    { type: 'Feature', properties: { amenity: 'school' }, geometry: { type: 'Point', coordinates: [0.5, 0.5] } },
  ]);
  expect(els[0].nodes![1]).toBe(els[1].nodes![0]);
  expect(els[2]).toMatchObject({ type: 'node', lat: 0.5, lon: 0.5, tags: { amenity: 'school' } });
});

test('gtfs: longest trip is the pattern, headway from peak departures', () => {
  const d = mkdtempSync(join(tmpdir(), 'gtfs-'));
  writeFileSync(join(d, 'stops.txt'), 'stop_id,stop_name,stop_lat,stop_lon,wheelchair_boarding\nA,Alpha,0.1,0.1,1\nB,Beta,0.2,0.2,2\nC,Gamma,0.3,0.3,\nZ,Far,9,9,\n');
  writeFileSync(join(d, 'routes.txt'), 'route_id,route_short_name,route_long_name,route_type\nR1,1,One,3\nM,M1,Metro,1\n');
  const trips = ['route_id,service_id,trip_id,direction_id'];
  const times = ['trip_id,arrival_time,departure_time,stop_id,stop_sequence'];
  for (let i = 0; i < 6; i++) {
    trips.push(`R1,s,t${i},0`);
    const h = `0${7 + Math.floor(i / 2)}`.slice(-2), m = i % 2 ? '30' : '00';
    times.push(`t${i},${h}:${m}:00,${h}:${m}:00,A,1`, `t${i},${h}:${m}:00,${h}:${m}:00,B,2`);
  }
  times.push('t0,07:10:00,07:10:00,C,3', 't0,07:20:00,07:20:00,Z,4');
  trips.push('M,s,m0,0');
  times.push('m0,08:00:00,08:00:00,A,1', 'm0,08:05:00,08:05:00,C,2');
  writeFileSync(join(d, 'trips.txt'), trips.join('\n'));
  writeFileSync(join(d, 'stop_times.txt'), times.join('\n'));
  writeFileSync(join(d, 'frequencies.txt'), 'trip_id,start_time,end_time,headway_secs\nm0,06:00:00,22:00:00,360\n');
  const t = readGtfs(d, [0, 0, 1, 1]);
  expect(t.stops.map((s) => s.name)).toEqual(['Alpha', 'Beta', 'Gamma']); // Z is outside the box
  expect(t.stops.map((s) => s.step)).toEqual([1, 0, -1]);
  const r1 = t.routes.find((r) => r.ref === '1')!;
  expect(r1.stops).toEqual([0, 1, 2]);
  expect(r1.headway).toBe(30); // 6 departures between 07:00 and 10:00
  expect(t.routes.find((r) => r.ref === 'M1')).toMatchObject({ mode: 'metro', headway: 6 });
});
