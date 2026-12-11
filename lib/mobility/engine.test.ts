import { describe, expect, test } from 'vitest';
import { DEFAULT_ASSUMPTIONS as A } from '../assumptions';
import type { CityData } from '../engine/types';
import { analyse, depthFactor, network, NO_FAILURE, pga, stateAt, timeline, type MobScenario } from './engine';

// A toy town: junctions 0-1-2-3 on a line along a dry ridge (hand 10 m), 1 km apart,
// plus a bypass 0-4-3 through a low road (hand 0.5 m). Hospital at 3, school and market at 3,
// a neighbourhood at 0. A bus runs 0 -> 3 along the main line; a metro runs 0 -> 3 too.
const step = 1 / 111.32; // 1 km of latitude
function town(): CityData {
  const v: [number, number, number][] = [[0, 0, 10], [0, step, 10], [0, 2 * step, 10], [0, 3 * step, 10], [2 * step, 1.5 * step, 0.5]];
  const seg = (a: number, b: number, interior: number | null, bridge: string | null = null) =>
    [a, b, interior, bridge, [v[a][0], v[a][1], v[b][0], v[b][1]], 2, 1] as CityData['road']['e'][number];
  return {
    key: `town${Math.random()}`, name: 'Town', country: '', bbox: [-0.1, -0.1, 0.1, 0.1], center: [0, 0], zoom: 12, generatedAt: '',
    nodes: [
      { id: 'hn1', kind: 'hospital', name: 'H', lng: 0, lat: 3 * step, elev: 0, hand: 10, road: 3, osm: '' },
      { id: 'dn1', kind: 'district', name: 'N', lng: 0, lat: 0, elev: 0, hand: 10, road: 0, pop: 1000, osm: '' },
      { id: 'bw1', kind: 'bridge', name: 'B', lng: 0, lat: 1.5 * step, elev: 0, hand: 0, road: 1, osm: '' },
    ],
    places: [
      { id: 'scn1', kind: 'school', name: 'S', lng: 0, lat: 3 * step, road: 3 },
      { id: 'man1', kind: 'market', name: 'M', lng: 0, lat: 3 * step, road: 3 },
    ],
    observed: [],
    road: { v, e: [seg(0, 1, null), seg(1, 2, null, 'bw1'), seg(2, 3, null), seg(0, 4, 0.5), seg(4, 3, 0.5)] },
    grid: { bbox: [-0.1, -0.1, 0.1, 0.1], nx: 1, ny: 1, h: [100] },
    transit: {
      source: 'test',
      stops: [
        { id: 's0', name: 'A', lng: 0, lat: 0, road: 0, hand: 10, step: 1 },
        { id: 's3', name: 'D', lng: 0, lat: 3 * step, road: 3, hand: 10, step: 1 },
      ],
      routes: [
        { id: 'bus', ref: '1', name: 'Bus', mode: 'bus', headway: 10, stops: [0, 1], shape: [] },
        { id: 'met', ref: 'M', name: 'Metro', mode: 'metro', headway: 4, stops: [0, 1], shape: [] },
      ],
    },
  };
}
const S = (x: Partial<MobScenario>): MobScenario => ({ ...NO_FAILURE, ...x });
const at = (c: CityData, s: MobScenario, h = 72, rec = true) => analyse(c, network(c, A), stateAt(c, s, A, h, rec), A).m;

describe('mobility engine', () => {
  test('baseline: drive time follows the fastest route, everything connected', () => {
    const m = at(town(), NO_FAILURE);
    // 3 km of primary road at 35 km/h, the access gap is zero.
    expect(m.avgMin.hospital).toBeCloseTo((3 / A['speed.primary']) * 60, 5);
    expect(m.connectedPct).toBe(100);
    expect(m.isolated).toBe(0);
  });

  test('closing the main line diverts to the bypass; closing both isolates', () => {
    const c = town();
    const one = at(c, S({ closures: [0] }));
    expect(one.avgMin.hospital).toBeGreaterThan(at(c, NO_FAILURE).avgMin.hospital);
    expect(one.isolated).toBe(0);
    // The neighbourhood can leave by junction 0 or junction 1 (its two nearest), so cutting it off
    // takes the bridge (1-2) and the bypass's far half (4-3).
    const both = at(c, S({ closures: [1, 4] }));
    expect(both.isolated).toBe(1);
    // The hospital, school and market at junction 3 are open but nobody can reach them.
    expect(both.inaccessible.hospital[0]).toBe(1);
    expect(both.inaccessible.school[0]).toBe(1);
    expect(one.inaccessible.hospital[0]).toBe(0);
    expect(both.isolatedPop).toBe(1000);
  });

  test('a flood shuts the low bypass only; a failed bridge then isolates', () => {
    const c = town();
    const flood = stateAt(c, S({ stage: 1 }), A, 72, false);
    expect(Number.isFinite(flood.drive[3])).toBe(false);
    expect(Number.isFinite(flood.drive[0])).toBe(true);
    expect(at(c, S({ stage: 1, bridges: ['bw1'] })).isolated).toBe(1);
  });

  test('recovery: a temporary bridge restores access, but only after it is deployed', () => {
    const c = town();
    const s = S({ stage: 1, bridges: ['bw1'], recovery: [{ kind: 'bridge', node: 'bw1' }] });
    expect(at(c, s, A['rec.bridgeHours'] - 1).isolated).toBe(1);
    expect(at(c, s, A['rec.bridgeHours']).isolated).toBe(0);
    const t = timeline(c, s, A);
    expect(t.frames[t.recovered[72]].m.isolated).toBe(0);
    expect(t.frames[t.disrupted[72]].m.isolated).toBe(1);
  });

  test('public transport: a metro beats the bus, and still runs when roads close', () => {
    const c = town();
    const base = at(c, NO_FAILURE);
    expect(base.ptAvgMin).toBeLessThan(60);
    const roadsShut = at(c, S({ closures: [0, 1, 2, 3, 4] }));
    expect(roadsShut.isolated).toBe(1);
    expect(Number.isFinite(roadsShut.ptAvgMin)).toBe(true);
    // Closed roads are still walkable, so losing the metro means walking: slower, not impossible.
    const metroOff = at(c, S({ closures: [0, 1, 2, 3, 4], transitOff: ['met'] }));
    expect(metroOff.ptAvgMin).toBeCloseTo((3 / A['speed.walk']) * 60, 5);
    expect(metroOff.ptAvgMin).toBeGreaterThan(roadsShut.ptAvgMin);
  });

  test('recovery never makes things worse (no-regression)', () => {
    const c = town();
    for (const recovery of [[{ kind: 'reopen', edge: 0 }], [{ kind: 'pump', edge: 3 }], [{ kind: 'bus', route: 'met' }]] as MobScenario['recovery'][]) {
      const s = S({ stage: 1.2, closures: [0], transitOff: ['met'], recovery });
      const t = timeline(c, s, A);
      for (let h = 0; h <= 72; h++) {
        const d = t.frames[t.disrupted[h]].m, r = t.frames[t.recovered[h]].m;
        expect(r.connectedPct).toBeGreaterThanOrEqual(d.connectedPct);
        expect(r.isolated).toBeLessThanOrEqual(d.isolated);
      }
    }
  });

  test('hazard functions: published shapes', () => {
    expect(depthFactor(0, 0.3)).toBe(1);
    expect(depthFactor(0.3, 0.3)).toBe(0);
    expect(depthFactor(0.1, 0.3)).toBeLessThan(depthFactor(0.05, 0.3));
    expect(pga(6.5, 0)).toBeGreaterThan(pga(6.5, 20));
    expect(pga(7, 10)).toBeGreaterThan(pga(6, 10));
  });

  test('earthquake damage is deterministic and grows with magnitude', () => {
    const c = town();
    const q = (mag: number) => stateAt(c, S({ quake: { lng: 0, lat: 0, mag } }), A, 0, false);
    expect([...q(7.5).reason]).toEqual([...q(7.5).reason]);
    const blocked = (m: number) => q(m).reason.reduce((s, x) => s + (x ? 1 : 0), 0);
    expect(blocked(8)).toBeGreaterThanOrEqual(blocked(5));
    expect(blocked(4)).toBe(0);
  });
});

describe('route finder', async () => {
  const { routeFrom } = await import('./route');
  test('drive and transit trips with legs a person can follow', () => {
    const c = town();
    const r = routeFrom(c, NO_FAILURE, A, 0, false, 0, 'hospital');
    expect(r.drive!.legs[0].coords.length).toBeGreaterThan(0);
    expect(r.pt!.legs.some((l) => l.mode === 'metro')).toBe(true);
    const cut = routeFrom(c, S({ closures: [0, 1, 2, 3, 4] }), A, 72, false, 0, 'hospital');
    expect(cut.drive).toBeNull();
    expect(cut.pt).not.toBeNull();
  });
});

describe('city response', async () => {
  const { criticality, detours, hospitalLoad, optimizeRecovery } = await import('./analysis');
  test('the bridge and the main line rank as the most critical links', () => {
    const c = town();
    const list = criticality(c, NO_FAILURE, A);
    expect(list[0].kind === 'bridge' || list[0].edges.some((e) => e <= 2)).toBe(true);
    expect(list.every((x, i) => i === 0 || list[i - 1].lossHours >= x.lossHours)).toBe(true);
  });

  test('a closed main road gets barricades and a detour over the bypass', () => {
    const c = town();
    const d = detours(c, S({ closures: [0] }), A, 72, false);
    expect(d).toHaveLength(1);
    expect(d[0].reason).toBe('closed');
    expect(d[0].extraMin).toBeGreaterThan(0);
    expect(d[0].barricades.length).toBeGreaterThan(0);
  });

  test('hospital load: everyone who can reach a hospital is counted once', () => {
    const c = town();
    const t = timeline(c, NO_FAILURE, A);
    const load = hospitalLoad(network(c, A), t.baseline, A);
    expect(load.reduce((s, x) => s + x, 0)).toBeCloseTo((1000 * A['mob.erPer1000']) / 1000, 6);
  });

  test('the optimizer finds the temporary bridge that ends the isolation', () => {
    const c = town();
    const r = optimizeRecovery(c, S({ stage: 1, bridges: ['bw1'] }), A, 2);
    expect(r.options[0].actions[0]).toEqual({ kind: 'bridge', node: 'bw1' });
    expect(r.options[0].isolatedAfter).toBe(0);
    expect(r.options[0].gainHours).toBeGreaterThan(0);
  });
});

describe('safety, accessibility and crowding', async () => {
  const { routeFrom } = await import('./route');
  const { crowding } = await import('./crowding');
  const unlitMain = () => {
    const c = town();
    c.road.e = c.road.e.map((e, i) => (i <= 2 ? [e[0], e[1], e[2], e[3], e[4], e[5], 0, e[7]] : e)) as CityData['road']['e'];
    return c;
  };
  test('at night, walking prefers the lit bypass over the unlit main street', () => {
    const c = unlitMain();
    const noTransit = S({ transitOff: ['bus', 'met'] });
    const day = routeFrom(c, noTransit, A, 0, false, 0, 'hospital');
    const night = routeFrom(c, noTransit, A, 0, false, 0, 'hospital', { night: true });
    expect(day.pt!.lit!.no).toBeCloseTo(1, 5);
    expect(night.pt!.lit!.yes).toBeCloseTo(1, 5);
    expect(night.pt!.minutes).toBeGreaterThan(day.pt!.minutes); // a longer walk, timed honestly
  });
  test('step-free trips skip stops tagged as not accessible', () => {
    const c = town();
    c.transit!.stops[0].step = 0;
    const r = routeFrom(c, NO_FAILURE, A, 0, false, 0, 'hospital', { stepFree: true });
    expect(r.pt!.legs.some((l) => l.mode === 'metro' || l.mode === 'bus')).toBe(false);
  });
  test('closing the main line moves its traffic onto the bypass', () => {
    const c = town();
    const r = crowding(c, S({ closures: [0] }), A, 72, false);
    expect(r.before.road[0]).toBeGreaterThan(0);
    expect(r.now.road[0]).toBe(0);
    expect(r.now.road[3]).toBeGreaterThan(r.before.road[3]);
  });
});

describe('rain waterlogging', async () => {
  const { hollows, pondingAt, storm, excessSeries } = await import('./rain');
  // A 5x5 grid, 10 m high, with a 2 m deep hollow in the middle cell.
  const bowl = () => {
    const c = town();
    c.grid = { bbox: [-0.05, -0.05, 0.05, 0.05], nx: 5, ny: 5, h: Array(25).fill(100), e: Array.from({ length: 25 }, (_, i) => (i === 12 ? 8 : 10)) };
    return c;
  };
  test('Priority-Flood finds the hollow and nothing else', () => {
    const d = hollows(bowl());
    expect(d[12]).toBeCloseTo(2, 5);
    expect([...d].filter((x) => x > 0)).toHaveLength(1);
  });
  test('ponding builds while it rains beyond the drains, and drains away after', () => {
    const c = bowl();
    const rain = storm(A['rain.drainMmh'] + 40, 3);
    expect(excessSeries(storm(A['rain.drainMmh'], 5), A)[5]).toBe(0);
    const at = (h: number) => pondingAt(c, rain, A, h)[12];
    expect(at(1)).toBeGreaterThan(0);
    expect(at(3)).toBeGreaterThan(at(1));
    expect(at(72)).toBe(0);
  });
  test('a road through a waterlogged hollow closes', () => {
    const c = bowl();
    // Put junction 4 (the bypass corner) in the hollow's cell: the grid centre.
    c.road.v[4] = [0, 0, 10];
    const st = stateAt(c, S({ rain: storm(150, 6) }), A, 6, false);
    expect(st.reason[3]).toBe(1);
  });
});

test('a field report that a road is clear beats the model, but not a missing bridge', () => {
  const c = town();
  const st = stateAt(c, S({ stage: 1, closures: [0], bridges: ['bw1'], cleared: [0, 1, 3] }), A, 72, false);
  expect(st.reason[0]).toBe(0); // closed by hand, reported clear
  expect(st.reason[3]).toBe(0); // flooded in the model, reported clear
  expect(st.reason[1]).toBe(3); // the bridge is still gone
});

test('a relief medical camp brings care to a cut-off neighbourhood once it is set up', () => {
  const c = town();
  const s = S({ closures: [1, 4], recovery: [{ kind: 'camp', node: 'dn1' }] });
  expect(at(c, s, A['rec.campHours'] - 1).isolated).toBe(1);
  expect(at(c, s, A['rec.campHours']).isolated).toBe(0);
  expect(at(c, S({ closures: [1, 4] }), 72).inaccessible.hospital[1]).toBe(1); // unused camps are not counted
});
