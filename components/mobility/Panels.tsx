'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { btn, btnGhost, btnPrimary, Card } from '@/components/dashboard/Panels';
import { ASSUMPTION_META, DEFAULT_ASSUMPTIONS, type AssumptionKey, type Assumptions } from '@/lib/assumptions';
import type { CityData } from '@/lib/engine/types';
import { deployAt, HOURS, NO_FAILURE, type DestKind, type Frame, type Metrics, type Recovery, type Timeline } from '@/lib/mobility/engine';
import { presetsFor } from '@/lib/mobility/presets';
import type { RouteAnswer, Trip } from '@/lib/mobility/route';
import { MAX_STAGE, type MobState } from '@/lib/mobility/state';
import { pondingAt, storm } from '@/lib/mobility/rain';
import { cellsNear, EVENTS, replayPlaces } from '@/lib/mobility/replay';
import { destList, stageAt } from '@/lib/mobility/engine';
import type { CityIndex } from './Mobility';
import type { Tool } from './MobilityMap';

export type Ctx = {
  city: CityData | null;
  st: MobState;
  a: Assumptions;
  update: (f: (s: MobState) => MobState) => void;
  setScenario: (f: (s: MobState['s']) => MobState['s']) => void;
  hour: number;
  fresh: Timeline | null;
  frameD: Frame | null;
  frameR: Frame | null;
  hasPlan: boolean;
};

export const DEST_LABEL: Record<DestKind, string> = { hospital: 'Hospital', school: 'School', market: 'Market', fire_station: 'Fire station' };
const min1 = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} min` : 'none');
const pct = (x: number) => `${x.toFixed(1)}%`;
const chip = (on: boolean) => `${btn} ${on ? 'bg-amber font-medium text-ink' : 'bg-surface text-ink hover:bg-surface-2'}`;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="mb-1 block text-muted">{label}</span>{children}</label>;
}

// ---- toolbar over the map ---------------------------------------------------------

const TOOLS: { t: Tool; label: string; group: 'look' | 'fail' | 'fix' }[] = [
  { t: 'inspect', label: 'Inspect', group: 'look' },
  { t: 'route', label: 'Plan a trip', group: 'look' },
  { t: 'report', label: 'Report a road', group: 'look' },
  { t: 'close', label: 'Close a road', group: 'fail' },
  { t: 'bridge', label: 'Fail a bridge', group: 'fail' },
  { t: 'quake', label: 'Place an earthquake', group: 'fail' },
  { t: 'reopen', label: 'Clear a road', group: 'fix' },
  { t: 'pump', label: 'Pump a road', group: 'fix' },
  { t: 'tempbridge', label: 'Temporary bridge', group: 'fix' },
  { t: 'shuttle', label: 'Shuttle bus', group: 'fix' },
];

export function ToolBar({ tool, setTool, hasPlan, mapWorld, setMapWorld }: {
  tool: Tool; setTool: (t: Tool) => void; hasPlan: boolean;
  mapWorld: 'disrupted' | 'recovered'; setMapWorld: (w: 'disrupted' | 'recovered') => void;
}) {
  const tone = (g: string, on: boolean) => on ? (g === 'fail' ? 'bg-signal text-ink' : g === 'fix' ? 'bg-lagoon text-ink' : 'bg-amber text-ink') : 'bg-surface text-ink hover:bg-surface-2';
  return (
    <div className="flex flex-wrap items-center gap-1.5 bg-cream/85 px-3 py-2 backdrop-blur-xl" role="toolbar" aria-label="Map tools">
      {TOOLS.map(({ t, label, group }) => (
        <button key={t} aria-pressed={tool === t} onClick={() => setTool(t)} className={`${btn} min-h-8 text-[13px] ${tone(group, tool === t)}`}>{label}</button>
      ))}
      {hasPlan && (
        <div className="ml-auto flex gap-1" role="radiogroup" aria-label="What the map shows">
          <button role="radio" aria-checked={mapWorld === 'disrupted'} className={`${chip(mapWorld === 'disrupted')} min-h-8 text-[13px]`} onClick={() => setMapWorld('disrupted')}>Disruption</button>
          <button role="radio" aria-checked={mapWorld === 'recovered'} className={`${chip(mapWorld === 'recovered')} min-h-8 text-[13px]`} onClick={() => setMapWorld('recovered')}>With plan</button>
        </div>
      )}
    </div>
  );
}

// ---- left: failures -----------------------------------------------------------------------

export function FailurePanel(props: Ctx & { cities: CityIndex; setCityKey: (k: string) => void; tool: Tool; setTool: (t: Tool) => void }) {
  const { city, st, setScenario, cities, setCityKey, setTool } = props;
  const s = st.s;
  const presets = useMemo(() => (city ? presetsFor(city) : []), [city]);
  const bridgeName = (id: string) => city?.nodes.find((n) => n.id === id)?.name ?? id;
  return (
    <>
      <Card title="City">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="City">
          {(cities.length ? cities : [{ key: st.city, name: st.city, country: '' }]).map((c) => (
            <button key={c.key} role="radio" aria-checked={st.city === c.key} onClick={() => setCityKey(c.key)} className={chip(st.city === c.key)}>{c.name}</button>
          ))}
        </div>
        {city && (
          <p className="mt-3 text-[13px] text-muted">
            {city.road.e.length.toLocaleString('en-US')} road segments, {city.transit?.routes.length ?? 0} transit lines ({city.transit?.source ?? 'none'}),
            {' '}{(city.places ?? []).length + city.nodes.filter((n) => n.kind === 'hospital').length} essential places.
          </p>
        )}
      </Card>

      <Card title="Failures" aside={<span className="text-[13px] text-amber-ink">Simulated</span>}>
        <Row label="Start from a scenario">
          <select className="w-full rounded-xl bg-surface px-3 py-2 text-sm" value="" onChange={(e) => {
            const p = presets.find((x) => x.id === e.target.value);
            if (p) setScenario((x) => ({ ...x, stage: p.stage ?? 0, closures: p.closures, bridges: p.bridges, transitOff: p.transitOff, quake: p.quake ?? null }));
          }}>
            <option value="">Choose…</option>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.source}</option>)}
          </select>
        </Row>
        <div className="mt-4 space-y-4">
          <Row label={`River flood: ${s.stage.toFixed(1)} m above drainage`}>
            <input type="range" min={0} max={MAX_STAGE} step={0.1} value={s.stage} className="w-full"
              onChange={(e) => setScenario((x) => ({ ...x, stage: Number(e.target.value) }))} aria-label="Flood severity, metres" />
          </Row>
          <RainControls {...props} />
          <div>
            <p className="mb-1 text-sm text-muted">Earthquake</p>
            {s.quake ? (
              <>
                <input type="range" min={4} max={8} step={0.1} value={s.quake.mag} className="w-full" aria-label="Earthquake magnitude"
                  onChange={(e) => setScenario((x) => ({ ...x, quake: x.quake && { ...x.quake, mag: Number(e.target.value) } }))} />
                <div className="mt-1 flex items-center justify-between text-sm">
                  <span className="tabular">Magnitude {s.quake.mag.toFixed(1)}</span>
                  <span className="flex gap-1">
                    <button className={btnGhost} onClick={() => setTool('quake')}>Move</button>
                    <button className={btnGhost} onClick={() => setScenario((x) => ({ ...x, quake: null }))}>Remove</button>
                  </span>
                </div>
              </>
            ) : <button className={btnGhost} onClick={() => setTool('quake')}>Place on the map</button>}
          </div>
          <div className="text-sm">
            <p className="text-muted">Closed roads: <span className="tabular text-ink">{s.closures.length}</span> · Failed bridges: <span className="tabular text-ink">{s.bridges.length}</span></p>
            {s.bridges.length > 0 && <p className="mt-1 text-[13px]">{s.bridges.map(bridgeName).join(', ')}</p>}
            <div className="mt-2 flex flex-wrap gap-1">
              <button className={btnGhost} onClick={() => setTool('close')}>Close roads</button>
              <button className={btnGhost} onClick={() => setTool('bridge')}>Fail bridges</button>
              {(s.closures.length > 0 || s.bridges.length > 0) && <button className={btnGhost} onClick={() => setScenario((x) => ({ ...x, closures: [], bridges: [] }))}>Clear</button>}
            </div>
          </div>
          <button className={`${btnGhost} w-full`} onClick={() => setScenario(() => ({ ...NO_FAILURE }))}>Reset everything</button>
        </div>
      </Card>
      <MobilityAssumptions {...props} />
    </>
  );
}

function RainControls({ city, st, a, setScenario }: Ctx) {
  const rain = st.s.rain ?? [];
  const total = rain.reduce((x, y) => x + y, 0);
  const peak = Math.max(0, ...rain);
  const [live, setLive] = useState<{ busy?: boolean; text?: string; error?: string }>({});
  const forecast = async () => {
    if (!city) return;
    setLive({ busy: true });
    try {
      const builtIn = ['pune', 'chennai', 'valencia'].includes(city.key);
      const r = await fetch(builtIn ? `/api/hazard?city=${city.key}` : `/api/hazard?lng=${city.center[0]}&lat=${city.center[1]}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
      const stage = d.ratio === null ? st.s.stage : Math.min(MAX_STAGE, Math.max(0, Math.round(a['hazard.ratingK'] * Math.log2(Math.max(1, d.ratio)) * 10) / 10));
      setScenario((x) => ({ ...x, rain: d.rainHourly ?? [], stage }));
      setLive({ text: `Next 72 h: ${d.rain72mm} mm of rain${d.ratio === null ? '; no river forecast here, stage unchanged' : `; river discharge ×${d.ratio}, stage ${stage} m`}. Scrub to hour 24 for tomorrow's road map.` });
    } catch (e) {
      setLive({ error: `Forecast unavailable (${e instanceof Error ? e.message : 'error'}).` });
    }
  };
  return (
    <div>
      <p className="mb-1 text-sm text-muted">Rain {rain.length ? `· ${total.toFixed(0)} mm, peak ${peak.toFixed(0)} mm/h` : ''}</p>
      <div className="flex flex-wrap gap-1">
        {[[25, 4, 'Heavy shower'], [50, 3, 'Cloudburst'], [100, 2, 'Extreme burst']].map(([mmh, h, label]) => (
          <button key={label} className={btnGhost} onClick={() => setScenario((x) => ({ ...x, rain: storm(Number(mmh), Number(h)) }))} title={`${mmh} mm/h for ${h} h`}>{label}</button>
        ))}
        <button className={btnGhost} onClick={forecast} disabled={live.busy}>{live.busy ? 'Fetching…' : 'Use the 72 h forecast'}</button>
        {rain.length > 0 && <button className={btnGhost} onClick={() => setScenario((x) => ({ ...x, rain: [] }))}>No rain</button>}
      </div>
      {(live.text || live.error) && <p className={`mt-1 text-[12px] ${live.error ? 'text-signal-ink' : 'text-muted'}`}>{live.text ?? live.error}</p>}
      <p className="mt-1 text-[12px] text-muted">Rain beyond the drains ({a['rain.drainMmh']} mm/h) ponds in hollows of the ground (blue spots) and floods the roads through them.</p>
    </div>
  );
}

export function ReplayPanel({ city, st, a, hour, setScenario }: Ctx) {
  const ev = city ? EVENTS[city.key] : undefined;
  if (!city || !ev) return null;
  const rows = replayPlaces(city, ev);
  const stage = stageAt(st.s, a, hour);
  const pond = st.s.rain?.length ? pondingAt(city, st.s.rain, a, hour) : null;
  // A neighbourhood counts as flooded when water covers the lowest tenth of its land within 500 m.
  const judged = rows.filter((r) => r.found).map((r) => {
    const river = stage - r.lowest;
    const rainD = pond ? Math.max(0, ...cellsNear(city, r, 0.5).map((c) => pond[c])) : 0;
    return { ...r, river, rainD, hit: Math.max(river, rainD) >= 0.1 };
  });
  const loaded = JSON.stringify(st.s.rain ?? []) === JSON.stringify(ev.rain);
  return (
    <Card title="Check against a real flood" aside={<span className="text-[13px] text-muted">{judged.filter((x) => x.hit).length} of {judged.length} caught</span>}>
      <p className="text-sm font-medium">{ev.name}</p>
      <p className="mt-1 text-[12px] text-muted">{ev.rainNote}</p>
      <button className={`${btnGhost} mt-2`} onClick={() => setScenario((x) => ({ ...x, rain: [...ev.rain] }))} disabled={loaded}>{loaded ? 'Event rain loaded' : 'Load the event rain'}</button>
      <table className="mt-2 w-full text-[13px]">
        <thead><tr className="text-left text-muted"><th className="font-normal">Reported flooded</th><th className="text-right font-normal">River floods it from</th><th className="text-right font-normal">Now</th></tr></thead>
        <tbody>
          {judged.map((r) => (
            <tr key={r.label} className="border-t border-ink/10">
              <td className="py-1.5">{r.label}</td>
              <td className="tabular py-1.5 text-right">{(r.lowest + 0.1).toFixed(1)} m</td>
              <td className={`py-1.5 text-right ${r.hit ? 'text-lagoon-ink' : 'text-signal-ink'}`}>{r.hit ? `flooded (${Math.max(r.river, r.rainD).toFixed(1)} m${r.rainD > r.river ? ', rain' : ''})` : 'dry'}</td>
            </tr>
          ))}
          {rows.filter((r) => !r.found).map((r) => <tr key={r.label} className="border-t border-ink/10"><td className="py-1.5">{r.label}</td><td colSpan={2} className="py-1.5 text-right text-muted">not in this city file</td></tr>)}
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-muted">{ev.note} A neighbourhood counts as flooded when water covers the lowest tenth of its land within 500 m of its centre (the river channel itself excluded). Only places reported as flooded are listed, so this checks misses, not false alarms.</p>
      <ul className="mt-1 space-y-0.5 text-[12px]">
        {ev.sources.map((x) => <li key={x.url}><a className="underline" href={x.url} target="_blank" rel="noreferrer">{x.label}</a></li>)}
      </ul>
    </Card>
  );
}

export function TransitPanel({ city, st, setScenario, frameD, toggleRecovery }: Ctx & { toggleRecovery: (r: Recovery) => void }) {
  const routes = city?.transit?.routes ?? [];
  const [open, setOpen] = useState(false);
  if (!routes.length) return null;
  const off = new Set(st.s.transitOff);
  const replaced = new Set(st.s.recovery.filter((r) => r.kind === 'bus').map((r) => (r as { route: string }).route));
  const shown = open ? routes : routes.filter((r) => r.mode !== 'bus' || off.has(r.id)).slice(0, 8);
  return (
    <Card title="Public transport lines" aside={<button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={() => setOpen(!open)}>{open ? 'Fewer' : `All ${routes.length}`}</button>}>
      <ul className="space-y-1.5 text-sm">
        {shown.map((r) => {
          const i = routes.indexOf(r);
          const broken = frameD?.broken[i]?.reduce((s, b) => s + b, 0) ?? 0;
          const state = frameD ? frameD.route[i] : 1;
          return (
            <li key={r.id} className="flex items-center gap-2">
              <input type="checkbox" checked={!off.has(r.id)} aria-label={`${r.name} in service`}
                onChange={() => setScenario((s) => ({ ...s, transitOff: off.has(r.id) ? s.transitOff.filter((x) => x !== r.id) : [...s.transitOff, r.id] }))} />
              <span className="min-w-0 flex-1 truncate" title={r.name}><span className="text-muted">{r.mode}</span> {r.ref}</span>
              {state === 0 ? <span className="text-[12px] text-signal-ink">down</span> : broken ? <span className="text-[12px] text-amber-ink">{broken} gap{broken > 1 ? 's' : ''}</span> : <span className="text-[12px] text-lagoon-ink">running</span>}
              {state === 0 && (
                <button className={`${btn} min-h-7 bg-surface text-[12px] ${replaced.has(r.id) ? 'bg-lagoon' : ''}`} onClick={() => toggleRecovery({ kind: 'bus', route: r.id })}>
                  {replaced.has(r.id) ? 'Bus replaces it' : 'Replace by bus'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[12px] text-muted">Untick to take a line out. Earthquakes stop metro and rail where shaking passes the threshold; buses reroute on open roads.</p>
    </Card>
  );
}

function MobilityAssumptions({ st, update }: Ctx) {
  const [open, setOpen] = useState(false);
  const keys = (Object.keys(ASSUMPTION_META) as AssumptionKey[]).filter((k) => ASSUMPTION_META[k].group.startsWith('Mobility') || k === 'road.passable' || k === 'hazard.riseHours');
  const groups = [...new Set(keys.map((k) => ASSUMPTION_META[k].group))];
  return (
    <Card title="Assumptions" aside={<button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Edit'}</button>}>
      <p className="text-[13px] text-muted">Every speed, threshold and delay is an editable assumption, not a measurement. See the method page.</p>
      {open && groups.map((g) => (
        <div key={g} className="mt-3">
          <p className="mb-1 text-[13px] font-medium">{g}</p>
          {keys.filter((k) => ASSUMPTION_META[k].group === g).map((k) => {
            const m = ASSUMPTION_META[k], v = st.a[k] ?? DEFAULT_ASSUMPTIONS[k];
            return (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-[13px]" title={m.note}>
                <span className="min-w-0 flex-1">{m.label}{st.a[k] !== undefined && <span className="text-amber-ink"> · edited</span>}</span>
                <input type="number" step="any" min={0} value={v} className="tabular w-20 rounded-lg bg-surface px-2 py-1 text-right"
                  onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0) update((s) => ({ ...s, a: { ...s.a, [k]: n } })); }} />
                <span className="w-10 text-muted">{m.unit}</span>
              </label>
            );
          })}
        </div>
      ))}
    </Card>
  );
}

// ---- left: recovery plan -------------------------------------------------------------------

export function RecoveryPanel({ city, st, a, setScenario, tool, setTool, shuttleFrom }: Ctx & { tool: Tool; setTool: (t: Tool) => void; shuttleFrom: number | null }) {
  const r = st.s.recovery;
  const describe = (x: Recovery) => {
    if (!city) return '';
    const seg = (e: number) => { const [p, q] = city.road.e[e] ?? []; return p === undefined ? `segment ${e}` : `road near ${nearestName(city, (city.road.v[p][0] + city.road.v[q][0]) / 2, (city.road.v[p][1] + city.road.v[q][1]) / 2)}`; };
    if (x.kind === 'reopen') return `Clear ${seg(x.edge)}`;
    if (x.kind === 'pump') return `Pump ${seg(x.edge)}`;
    if (x.kind === 'bridge') return `Temporary bridge at ${city.nodes.find((n) => n.id === x.node)?.name ?? x.node}`;
    if (x.kind === 'bus') return `Replacement bus for ${city.transit?.routes.find((t) => t.id === x.route)?.name ?? x.route}`;
    if (x.kind === 'camp') return `Relief medical camp in ${city.nodes.find((n) => n.id === x.node)?.name ?? x.node}`;
    const s = city.transit?.stops ?? [];
    const access = (k: number) => (s[k]?.step === 1 ? 'step-free' : s[k]?.step === 0 ? 'not step-free' : 'access unknown');
    return `Shuttle ${s[x.from]?.name ?? x.from} (${access(x.from)}) to ${s[x.to]?.name ?? x.to} (${access(x.to)})`;
  };
  return (
    <Card title="Recovery plan" aside={<span className="text-[13px] text-lagoon-ink">{r.length} action{r.length === 1 ? '' : 's'}</span>}>
      {r.length ? (
        <ol className="space-y-1.5 text-sm">
          {r.map((x, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="min-w-0 flex-1">{describe(x)}<span className="block text-[12px] text-muted">in place from hour {deployAt(x, a)}</span></span>
              <button className={`${btn} min-h-7 bg-surface text-[12px]`} onClick={() => setScenario((s) => ({ ...s, recovery: s.recovery.filter((_, j) => j !== i) }))} aria-label={`Remove ${describe(x)}`}>Remove</button>
            </li>
          ))}
        </ol>
      ) : <p className="text-sm text-muted">No actions yet. Use the green tools above the map, or let the optimizer suggest a plan.</p>}
      <div className="mt-3 flex flex-wrap gap-1">
        {(['reopen', 'pump', 'tempbridge', 'shuttle'] as Tool[]).map((t) => (
          <button key={t} className={`${btn} ${tool === t ? 'bg-lagoon text-ink' : 'bg-surface text-ink'}`} onClick={() => setTool(t)}>
            {t === 'reopen' ? 'Clear a road' : t === 'pump' ? 'Pump' : t === 'tempbridge' ? 'Temp bridge' : 'Shuttle'}
          </button>
        ))}
      </div>
      {tool === 'shuttle' && <p className="mt-2 text-[13px] text-muted">{shuttleFrom === null ? 'Click the first stop (zoom in to see stops).' : 'Now click the second stop.'}</p>}
    </Card>
  );
}

function nearestName(city: CityData, lng: number, lat: number) {
  let best = Infinity, name = '';
  for (const n of city.nodes) {
    if (n.kind !== 'district') continue;
    const d = (n.lng - lng) ** 2 + (n.lat - lat) ** 2;
    if (d < best) { best = d; name = n.name; }
  }
  return name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

// ---- right: metrics -----------------------------------------------------------------------

type MetricDef = { label: string; get: (m: Metrics) => number; fmt: (x: number) => string; better: 'up' | 'down'; note?: string };
export function metricDefs(city: CityData | null): MetricDef[] {
  const pop = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(0)}k` : `${Math.round(x)}`);
  const defs: MetricDef[] = [
    { label: 'Locations connected to hospital, school and market', get: (m) => m.connectedPct, fmt: pct, better: 'up', note: 'Share of road junctions with a road route to all three.' },
    { label: 'Isolated neighbourhoods', get: (m) => m.isolated, fmt: (x) => `${x}`, better: 'down', note: 'No road route to any open hospital.' },
    { label: 'Essential places closed or cut off', get: (m) => m.inaccessible.hospital[0] + m.inaccessible.school[0] + m.inaccessible.market[0], fmt: (x) => `${x}`, better: 'down', note: 'Hospitals, schools and markets that are flooded, or that no neighbourhood can reach by road. Red dots on the map.' },
    { label: 'People in isolated neighbourhoods', get: (m) => m.isolatedPop, fmt: pop, better: 'down' },
    { label: 'Average drive to a hospital', get: (m) => m.avgMin.hospital, fmt: min1, better: 'down', note: 'Neighbourhoods that can still reach one.' },
    { label: 'Average drive to a school', get: (m) => m.avgMin.school, fmt: min1, better: 'down' },
    { label: 'Average drive to a market', get: (m) => m.avgMin.market, fmt: min1, better: 'down' },
    { label: 'Walk and public transport to a hospital', get: (m) => m.ptAvgMin, fmt: min1, better: 'down' },
    { label: 'People reaching a hospital by public transport in time', get: (m) => m.ptReachPct, fmt: pct, better: 'up' },
    { label: 'People within the emergency response target', get: (m) => m.goldenPct, fmt: pct, better: 'up' },
    { label: 'Road network still in one piece', get: (m) => m.lccPct, fmt: pct, better: 'up', note: 'Share of junctions in the largest connected part.' },
  ];
  return city && !(city.places ?? []).some((p) => p.kind === 'market') ? defs.filter((d) => !d.label.includes('market')) : defs;
}

export function MetricsPanel({ city, fresh, frameD, frameR, hasPlan, hour, a }: Ctx) {
  const defs = metricDefs(city);
  if (!fresh || !frameD) return <Card title="Connectivity"><p className="text-sm text-muted">Simulating…</p></Card>;
  const b = fresh.baseline.m, d = frameD.m, r = frameR?.m ?? d;
  const tone = (def: MetricDef, from: number, to: number) => {
    if (!Number.isFinite(from) || !Number.isFinite(to) || Math.abs(to - from) < 1e-6) return 'text-muted';
    return (to > from) === (def.better === 'up') ? 'text-lagoon-ink' : 'text-signal-ink';
  };
  return (
    <Card title="Connectivity" aside={<span className="text-[13px] text-amber-ink">Simulated · hour {hour}</span>}>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-muted"><th className="pb-1 font-normal">Metric</th><th className="pb-1 text-right font-normal">Before</th><th className="pb-1 text-right font-normal">Failure</th>{hasPlan && <th className="pb-1 text-right font-normal">Plan</th>}</tr>
        </thead>
        <tbody>
          {defs.map((def) => (
            <tr key={def.label} className="border-t border-ink/10 align-top" title={def.note}>
              <td className="py-1.5 pr-2">{def.label}</td>
              <td className="tabular py-1.5 text-right">{def.fmt(def.get(b))}</td>
              <td className={`tabular py-1.5 text-right ${tone(def, def.get(b), def.get(d))}`}>{def.fmt(def.get(d))}</td>
              {hasPlan && <td className={`tabular py-1.5 text-right ${tone(def, def.get(d), def.get(r))}`}>{def.fmt(def.get(r))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <Inaccessible city={city} frame={frameR && hasPlan ? frameR : frameD} />
      <Sparks fresh={fresh} hasPlan={hasPlan} hour={hour} />
      <p className="mt-2 text-[12px] text-muted">
        Before: nothing failed. Failure: the scenario at hour {hour}. {hasPlan ? 'Plan: the same with your recovery actions in place. ' : ''}
        Response target {a['mob.goldenMinutes']} min; public transport target {a['mob.transitMinutes']} min.
      </p>
    </Card>
  );
}

function Inaccessible({ city, frame }: { city: CityData | null; frame: Frame }) {
  const list = useMemo(() => {
    if (!city) return [];
    return destList(city).flatMap((x, i) => (frame.acc.destReach[i] || x.kind === 'fire_station' || x.camp ? [] : [{ kind: x.kind, name: x.name, closed: !frame.destOpen[i] }]));
  }, [city, frame]);
  if (!list.length) return null;
  const order: DestKind[] = ['hospital', 'school', 'market'];
  const sorted = [...list].sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));
  return (
    <details className="mt-3 text-[13px]">
      <summary className="cursor-pointer">Which places are out ({list.length})</summary>
      <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
        {sorted.map((x, i) => <li key={i}><span className="text-muted">{DEST_LABEL[x.kind]}:</span> {x.name} <span className="text-signal-ink">{x.closed ? 'flooded' : 'cut off by road'}</span></li>)}
      </ul>
    </details>
  );
}

function Sparks({ fresh, hasPlan, hour }: { fresh: Timeline; hasPlan: boolean; hour: number }) {
  const series = (idx: number[], get: (m: Metrics) => number) => idx.map((i) => get(fresh.frames[i].m));
  const path = (xs: number[], max: number) => xs.map((x, i) => `${i ? 'L' : 'M'}${(i / HOURS) * 100},${30 - (Math.min(x, max) / (max || 1)) * 28}`).join(' ');
  const conD = series(fresh.disrupted, (m) => m.connectedPct), conR = series(fresh.recovered, (m) => m.connectedPct);
  const isoD = series(fresh.disrupted, (m) => m.isolated), isoR = series(fresh.recovered, (m) => m.isolated);
  const isoMax = Math.max(1, ...isoD);
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      {[{ t: 'Connected locations, %', d: conD, r: conR, max: 100 }, { t: 'Isolated neighbourhoods', d: isoD, r: isoR, max: isoMax }].map((s) => (
        <figure key={s.t}>
          <svg viewBox="0 0 100 32" className="h-12 w-full" aria-hidden>
            <path d={path(s.d, s.max)} fill="none" stroke="var(--signal)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            {hasPlan && <path d={path(s.r, s.max)} fill="none" stroke="var(--lagoon)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
            <line x1={(hour / HOURS) * 100} x2={(hour / HOURS) * 100} y1="0" y2="32" stroke="var(--ink)" strokeOpacity="0.4" vectorEffect="non-scaling-stroke" />
          </svg>
          <figcaption className="text-[12px] text-muted">{s.t} over 72 h{hasPlan ? ' · red failure, teal plan' : ''}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export function DistrictPanel({ city, fresh, frameD, frameR, hasPlan, district, close, a }: Ctx & { district: number; close: () => void }) {
  const ds = city?.nodes.filter((n) => n.kind === 'district' && n.road >= 0) ?? [];
  const n = ds[district];
  if (!n || !fresh || !frameD) return null;
  const row = (label: string, f: (x: Frame) => number) => (
    <tr className="border-t border-ink/10">
      <td className="py-1.5 pr-2">{label}</td>
      <td className="tabular py-1.5 text-right">{min1(f(fresh.baseline))}</td>
      <td className="tabular py-1.5 text-right">{min1(f(frameD))}</td>
      {hasPlan && frameR && <td className="tabular py-1.5 text-right">{min1(f(frameR))}</td>}
    </tr>
  );
  return (
    <Card title={n.name} aside={<button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={close}>Close</button>}>
      <p className="text-[13px] text-muted">Neighbourhood · {n.pop ? `${n.pop.toLocaleString('en-US')} people (OSM)` : `${a['pop.district'].toLocaleString('en-US')} people (assumed)`}</p>
      <table className="mt-2 w-full text-[13px]">
        <thead><tr className="text-left text-muted"><th className="font-normal">Minutes to</th><th className="text-right font-normal">Before</th><th className="text-right font-normal">Failure</th>{hasPlan && <th className="text-right font-normal">Plan</th>}</tr></thead>
        <tbody>
          {row('Hospital by road', (f) => f.acc.dDrive.hospital[district])}
          {row('School by road', (f) => f.acc.dDrive.school[district])}
          {row('Market by road', (f) => f.acc.dDrive.market[district])}
          {row('Ambulance or fire crew', (f) => f.acc.dResponse[district])}
          {row('Hospital by transit', (f) => f.acc.dPt[district])}
        </tbody>
      </table>
    </Card>
  );
}

// ---- right: trip planner -------------------------------------------------------------------

export function RoutePanel({ origin, pick, destKind, setDestKind, answer, showTrip, setShowTrip, clear, tripOpt, setTripOpt }: Ctx & {
  origin: { lng: number; lat: number } | null; pick: () => void; destKind: DestKind; setDestKind: (k: DestKind) => void;
  answer: { before: RouteAnswer; during: RouteAnswer; after: RouteAnswer } | null;
  showTrip: 'before' | 'during' | 'after'; setShowTrip: (t: 'before' | 'during' | 'after') => void; clear: () => void;
  tripOpt: { night: boolean; stepFree: boolean }; setTripOpt: (o: { night: boolean; stepFree: boolean }) => void;
}) {
  const trip = (t: Trip, title: string) => (
    <div>
      <p className="text-[13px] text-muted">{title}</p>
      {t ? (
        <>
          <p className="tabular text-sm">{t.minutes.toFixed(0)} min{t.dest ? ` to ${t.dest}` : ''}</p>
          <p className="text-[12px] text-muted">{t.legs.map((l) => `${l.label} ${Math.max(1, Math.round(l.minutes))}′`).join(' → ')}</p>
          {t.lit && (t.lit.yes + t.lit.no + t.lit.unknown > 0) && (
            <p className="text-[12px] text-muted">Walking on lit streets {Math.round(t.lit.yes * 100)}% · unlit {Math.round(t.lit.no * 100)}% · not recorded {Math.round(t.lit.unknown * 100)}%
              {t.stopsUnknown ? ` · ${t.stopsUnknown} stop${t.stopsUnknown > 1 ? 's' : ''} with unknown step-free access` : ''}</p>
          )}
        </>
      ) : <p className="text-sm text-signal-ink">No route</p>}
    </div>
  );
  const ans = answer?.[showTrip];
  return (
    <Card title="Trip planner" aside={origin ? <button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={clear}>Clear</button> : undefined}>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Destination">
        {(['hospital', 'school', 'market', 'fire_station'] as DestKind[]).map((k) => (
          <button key={k} role="radio" aria-checked={destKind === k} className={chip(destKind === k)} onClick={() => setDestKind(k)}>{DEST_LABEL[k]}</button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[13px]">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={tripOpt.night} onChange={(e) => setTripOpt({ ...tripOpt, night: e.target.checked })} />At night: prefer lit streets</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={tripOpt.stepFree} onChange={(e) => setTripOpt({ ...tripOpt, stepFree: e.target.checked })} />Step-free</label>
      </div>
      {!origin ? (
        <button className={`${btnPrimary} mt-3`} onClick={pick}>Pick a starting point on the map</button>
      ) : !answer ? <p className="mt-3 text-sm text-muted">Finding routes…</p> : (
        <>
          <div className="mt-3 flex gap-1" role="radiogroup" aria-label="Which world">
            {(['before', 'during', 'after'] as const).map((w) => (
              <button key={w} role="radio" aria-checked={showTrip === w} className={chip(showTrip === w)} onClick={() => setShowTrip(w)}>
                {w === 'before' ? 'Before' : w === 'during' ? 'Failure' : 'With plan'}
              </button>
            ))}
          </div>
          {ans && <div className="mt-3 space-y-2">{trip(ans.drive, 'By car or ambulance')}{trip(ans.pt, 'Walking and public transport')}</div>}
          <p className="mt-2 text-[12px] text-muted">The map draws the selected world: coral for the drive, line colours for transit legs.</p>
        </>
      )}
    </Card>
  );
}
