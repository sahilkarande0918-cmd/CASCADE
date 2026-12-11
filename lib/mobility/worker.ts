// Runs the mobility engine off the main thread. The client replaces the worker
// when a newer request makes the running one stale (see lib/engine/client.ts).

import type { Assumptions } from '../assumptions';
import type { CityData } from '../engine/types';
import { timeline, type DestKind, type MobScenario } from './engine';
import { routeFrom } from './route';
import { criticality, detours, optimizeRecovery } from './analysis';
import { crowding } from './crowding';
import type { TripOptions } from './engine';

export type MobRequest =
  | { type: 'timeline'; city: string; s: MobScenario; a: Assumptions }
  | { type: 'route'; city: string; s: MobScenario; a: Assumptions; h: number; origin: number; kind: DestKind; opt: TripOptions }
  | { type: 'crowding'; city: string; s: MobScenario; a: Assumptions; h: number; rec: boolean }
  | { type: 'criticality'; city: string; s: MobScenario; a: Assumptions }
  | { type: 'detours'; city: string; s: MobScenario; a: Assumptions; h: number; rec: boolean }
  | { type: 'optimize'; city: string; s: MobScenario; a: Assumptions; k: number };

const cities = new Map<string, Promise<CityData>>();
function load(key: string) {
  if (!cities.has(key)) cities.set(key, fetch(`/data/${key}.json`).then((r) => {
    if (!r.ok) throw new Error(`could not load city ${key} (${r.status})`);
    return r.json();
  }));
  return cities.get(key)!;
}

const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (ev: MessageEvent<MobRequest>) => {
  const req = ev.data;
  try {
    const city = await load(req.city);
    if (req.type === 'timeline') {
      post({ type: 'timeline', t: timeline(city, req.s, req.a, (f) => post({ type: 'progress', f })) });
    } else if (req.type === 'criticality') {
      post({ type: 'criticality', list: criticality(city, req.s, req.a, (f) => post({ type: 'progress', f })) });
    } else if (req.type === 'detours') {
      post({ type: 'detours', list: detours(city, req.s, req.a, req.h, req.rec) });
    } else if (req.type === 'optimize') {
      post({ type: 'optimize', ...optimizeRecovery(city, req.s, req.a, req.k, (f) => post({ type: 'progress', f })) });
    } else if (req.type === 'crowding') {
      post({ type: 'crowding', report: crowding(city, req.s, req.a, req.h, req.rec) });
    } else if (req.type === 'route') {
      const none = { stage: 0, closures: [], bridges: [], transitOff: [], quake: null, recovery: [] };
      post({
        type: 'route',
        before: routeFrom(city, none, req.a, 0, false, req.origin, req.kind, req.opt),
        during: routeFrom(city, req.s, req.a, req.h, false, req.origin, req.kind, req.opt),
        after: routeFrom(city, req.s, req.a, req.h, true, req.origin, req.kind, req.opt),
      });
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
