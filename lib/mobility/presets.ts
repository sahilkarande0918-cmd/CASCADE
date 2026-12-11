// Ready-made failure scenarios. The organisers' own set (imported with the city)
// comes first; ours are synthetic and labelled as such.

import { CITIES } from '../cities';
import type { CityData, FailurePreset } from '../engine/types';

export function presetsFor(city: CityData): FailurePreset[] {
  const own = city.presets ?? [];
  const stage = (CITIES as Record<string, { stage: number }>)[city.key]?.stage ?? 1.5;
  const [cx, cy] = city.center;
  const bridges = city.nodes.filter((n) => n.kind === 'bridge').sort((a, b) => a.hand - b.hand).slice(0, 3).map((n) => n.id);
  const rail = (city.transit?.routes ?? []).filter((r) => r.mode !== 'bus').map((r) => r.id);
  const src = 'Synthetic scenario (ours)';
  return [
    ...own,
    { id: 'flood', name: `Monsoon river flood, ${stage} m`, source: src, stage, closures: [], transitOff: [], bridges: [] },
    { id: 'quake', name: 'Earthquake M6.3 under the centre', source: src, closures: [], transitOff: [], bridges: [], quake: { lng: cx + 0.01, lat: cy - 0.01, mag: 6.3 } },
    { id: 'bridges', name: 'Three lowest bridges fail, rail and metro halted', source: src, closures: [], transitOff: rail, bridges },
    { id: 'combined', name: 'Flood plus earthquake plus metro down', source: src, stage: stage * 0.8, closures: [], transitOff: rail.slice(0, 2), bridges: [], quake: { lng: cx - 0.015, lat: cy + 0.01, mag: 5.8 } },
  ];
}
