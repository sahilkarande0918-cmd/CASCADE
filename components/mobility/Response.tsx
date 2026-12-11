'use client';

import { useMemo, useState } from 'react';
import { btn, btnGhost, btnPrimary, Card } from '@/components/dashboard/Panels';
import type { CityData } from '@/lib/engine/types';
import { HOURS, network, type Frame, type Recovery } from '@/lib/mobility/engine';
import { surge, type Critical, type Detour, type PlanOption } from '@/lib/mobility/analysis';
import { P } from '@/lib/palette';
import type { Overlay } from './MobilityMap';
import type { Ctx } from './Panels';
import type { CrowdReport } from '@/lib/mobility/crowding';

const people = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(x >= 10000 ? 0 : 1)}k` : `${Math.round(x)}`);
const districtsOf = (city: CityData | null) => city?.nodes.filter((n) => n.kind === 'district' && n.road >= 0) ?? [];

// ---- C1: emergency coverage -----------------------------------------------------------

export function CoveragePanel({ city, fresh, frameD, frameR, hasPlan, hour, a }: Ctx) {
  const ds = districtsOf(city);
  if (!fresh || !frameD) return null;
  const f = hasPlan && frameR ? frameR : frameD;
  const late = ds.map((n, i) => ({ n, t: f.acc.dResponse[i] })).filter((x) => !(x.t <= a['mob.goldenMinutes'])).sort((x, y) => (y.t || 1e9) - (x.t || 1e9));
  const line = (idx: number[]) => idx.map((k, h) => `${h ? 'L' : 'M'}${(h / HOURS) * 100},${30 - (fresh.frames[k].m.goldenPct / 100) * 28}`).join(' ');
  return (
    <Card title="Emergency response coverage" aside={<span className="text-[13px] text-amber-ink">{a['mob.goldenMinutes']}-min target</span>}>
      <p className="tabular text-[28px] leading-none">{f.m.goldenPct.toFixed(0)}%<span className="ml-2 text-sm text-muted">of people covered at hour {hour} (before: {fresh.baseline.m.goldenPct.toFixed(0)}%)</span></p>
      <svg viewBox="0 0 100 32" className="mt-2 h-12 w-full" aria-label="Share of people within the response target over 72 hours">
        <path d={line(fresh.disrupted)} fill="none" stroke="var(--signal)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {hasPlan && <path d={line(fresh.recovered)} fill="none" stroke="var(--lagoon)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        <line x1={(hour / HOURS) * 100} x2={(hour / HOURS) * 100} y1="0" y2="32" stroke="var(--ink)" strokeOpacity="0.4" vectorEffect="non-scaling-stroke" />
      </svg>
      {late.length > 0 && (
        <ul className="mt-2 space-y-1 text-[13px]">
          {late.slice(0, 6).map(({ n, t }) => (
            <li key={n.id} className="flex justify-between gap-2"><span className="truncate">{n.name}</span><span className="tabular text-signal-ink">{Number.isFinite(t) ? `${t.toFixed(0)} min` : 'unreachable'}</span></li>
          ))}
          {late.length > 6 && <li className="text-muted">and {late.length - 6} more outside the target</li>}
        </ul>
      )}
      <p className="mt-2 text-[12px] text-muted">Drive time from the nearest open hospital or fire station (ambulance or fire crew).</p>
    </Card>
  );
}

// ---- C2: when each neighbourhood is cut off ------------------------------------------------

export function CutOffPanel({ city, fresh, hasPlan, a }: Ctx) {
  const ds = districtsOf(city);
  const rows = useMemo(() => {
    if (!fresh) return [];
    const first = (idx: number[], i: number) => { for (let h = 0; h <= HOURS; h++) if (!Number.isFinite(fresh.frames[idx[h]].acc.dDrive.hospital[i])) return h; return null; };
    const back = (idx: number[], i: number, from: number) => { for (let h = from; h <= HOURS; h++) if (Number.isFinite(fresh.frames[idx[h]].acc.dDrive.hospital[i])) return h; return null; };
    return ds.flatMap((n, i) => {
      const cut = first(fresh.disrupted, i);
      if (cut === null) return [];
      const planCut = first(fresh.recovered, i);
      const reconnect = planCut === null ? null : back(fresh.recovered, i, planCut);
      const onFoot = Number.isFinite(fresh.frames[fresh.disrupted[HOURS]].acc.dPt[i]);
      return [{ n, cut, planCut, reconnect, onFoot }];
    }).sort((x, y) => x.cut - y.cut);
  }, [fresh, ds]);
  if (!fresh) return null;
  return (
    <Card title="Neighbourhoods cut off" aside={<span className="text-[13px] text-amber-ink">{rows.length} of {ds.length}</span>}>
      {rows.length ? (
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-muted"><th className="font-normal">Neighbourhood</th><th className="text-right font-normal">Cut off at</th>{hasPlan && <th className="text-right font-normal">With plan</th>}</tr></thead>
          <tbody>
            {rows.slice(0, 12).map((r) => (
              <tr key={r.n.id} className="border-t border-ink/10 align-top">
                <td className="py-1.5 pr-2">{r.n.name}<span className="block text-[12px] text-muted">{people(r.n.pop ?? a['pop.district'])} people{r.onFoot ? ' · still reachable on foot or by transit' : ' · no way out on foot either'}</span></td>
                <td className="tabular py-1.5 text-right text-signal-ink">hour {r.cut}<span className="block text-[12px] text-muted">evacuate before</span></td>
                {hasPlan && <td className="tabular py-1.5 text-right">{r.planCut === null ? <span className="text-lagoon-ink">never cut</span> : r.reconnect !== null ? <span className="text-lagoon-ink">back at {r.reconnect}</span> : <span className="text-signal-ink">stays cut</span>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-sm text-muted">No neighbourhood loses its last road route to a hospital in this scenario.</p>}
      <p className="mt-2 text-[12px] text-muted">The first hour with no road route to any open hospital: the latest an evacuation by road can leave.</p>
    </Card>
  );
}

// ---- C3: hospital overload ------------------------------------------------------------------

export function HospitalPanel({ city, fresh, frameD, frameR, hasPlan, a }: Ctx) {
  const list = useMemo(() => {
    if (!city || !fresh || !frameD) return [];
    return surge(network(city, a), fresh.baseline, frameD, frameR ?? frameD, a);
  }, [city, fresh, frameD, frameR, a]);
  if (!fresh || !frameD) return null;
  const rise = (x: number, b: number) => (b > 0 ? ((x - b) / b) * 100 : x > 0 ? Infinity : 0);
  const flag = (x: number, b: number) => rise(x, b) >= a['mob.surgePct'];
  const rows = list.filter((x) => x.closed || flag(x.failure, x.before) || (hasPlan && flag(x.plan, x.before)))
    .sort((x, y) => (y.failure - y.before) - (x.failure - x.before));
  const cell = (x: number, b: number, closed: boolean) => closed ? 'closed' : `${x.toFixed(0)}${b > 0 && x !== b ? ` (${x > b ? '+' : ''}${Math.round(rise(x, b))}%)` : b === 0 && x > 0 ? ' (new)' : ''}`;
  return (
    <Card title="Hospital surge" aside={<span className="text-[13px] text-amber-ink">Simulated arrivals per day</span>}>
      {rows.length ? (
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-muted"><th className="font-normal">Hospital</th><th className="text-right font-normal">Normal</th><th className="text-right font-normal">Failure</th>{hasPlan && <th className="text-right font-normal">Plan</th>}</tr></thead>
          <tbody>
            {rows.slice(0, 8).map((x) => (
              <tr key={x.dest} className="border-t border-ink/10">
                <td className="py-1.5 pr-2">{x.name}{x.closed && <span className="block text-[12px] text-signal-ink">flooded, closed</span>}</td>
                <td className="tabular py-1.5 text-right">{x.before.toFixed(0)}</td>
                <td className={`tabular py-1.5 text-right ${flag(x.failure, x.before) ? 'text-signal-ink' : ''}`}>{cell(x.failure, x.before, x.closed)}</td>
                {hasPlan && <td className={`tabular py-1.5 text-right ${flag(x.plan, x.before) ? 'text-signal-ink' : 'text-lagoon-ink'}`}>{cell(x.plan, x.before, x.closed)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-sm text-muted">No hospital sees a surge of {a['mob.surgePct']}% or more at this hour.</p>}
      <p className="mt-2 text-[12px] text-muted">People go to the nearest hospital they can reach by road. When one closes or is cut off, its patients land on the next. Flagged at a rise of {a['mob.surgePct']}% or more; the arrival rate is an assumption.</p>
    </Card>
  );
}

// ---- C4: critical links ---------------------------------------------------------------------------

export function CriticalPanel({ city, setScenario, busy, list, onRun, highlight }: Ctx & {
  busy: number | null; list: Critical[] | null; onRun: () => void; highlight: (o: Overlay[]) => void;
}) {
  if (!city) return null;
  const fail = (c: Critical) => setScenario((s) => c.kind === 'bridge' ? { ...s, bridges: [...new Set([...s.bridges, c.key])] }
    : c.kind === 'line' ? { ...s, transitOff: [...new Set([...s.transitOff, c.key])] } : { ...s, closures: [...new Set([...s.closures, ...c.edges])] });
  const show = (c: Critical) => {
    if (c.kind === 'line') {
      const r = city.transit?.routes.find((x) => x.id === c.key);
      highlight((r?.shape ?? []).map((coords) => ({ kind: 'line' as const, coords, color: P.signal, width: 6 })));
    } else highlight(c.edges.map((e) => ({ kind: 'line' as const, coords: city.road.e[e][4], color: P.signal, width: 8 })));
  };
  return (
    <Card title="Links most worth strengthening" aside={<button className={btnPrimary} onClick={onRun} disabled={busy !== null}>{busy !== null ? `${Math.round(busy * 100)}%` : list ? 'Re-run' : 'Rank'}</button>}>
      {list ? (
        <ol className="space-y-1.5 text-[13px]">
          {list.map((c, i) => (
            <li key={c.kind + c.key} className="flex items-start gap-2">
              <span className="tabular w-5 text-muted">{i + 1}</span>
              <button className="min-w-0 flex-1 text-left hover:underline" onClick={() => show(c)}>
                {c.name}<span className="block text-[12px] text-muted">{c.kind} · {Math.round(c.lossHours).toLocaleString('en-US')} person-hours of access lost{c.isolates > 0 ? ` · isolates ${c.isolates} neighbourhood${c.isolates > 1 ? 's' : ''}` : ''}</span>
              </button>
              <button className={`${btn} min-h-7 bg-surface text-[12px]`} onClick={() => fail(c)}>Fail it</button>
            </li>
          ))}
        </ol>
      ) : <p className="text-sm text-muted">Removes each bridge, each busy road and each transit line in turn, under the current scenario, and ranks them by the access lost.</p>}
    </Card>
  );
}

// ---- C5: detours and barricades ------------------------------------------------------------------

export function DetourPanel({ city, hour, list, highlight }: Ctx & { list: Detour[] | null; highlight: (o: Overlay[]) => void }) {
  const [copied, setCopied] = useState(false);
  if (!city) return null;
  const advisory = (d: Detour) =>
    `Traffic advisory, hour ${hour} (simulated): ${d.streets.join(' / ') || 'unnamed road'} is ${d.reason}. Barricade ${d.barricades.length} point${d.barricades.length === 1 ? '' : 's'}. `
    + (d.extraMin === null ? 'No road detour: the area beyond is cut off.' : `Divert via ${d.via.join(', ') || 'the nearest open roads'} (about ${Math.max(1, Math.round(d.extraMin))} min longer).`);
  const show = (d: Detour) => highlight([
    ...d.edges.map((e) => ({ kind: 'line' as const, coords: city.road.e[e][4], color: P.signal, width: 7 })),
    ...(d.coords.length ? [{ kind: 'line' as const, coords: d.coords, color: P.lagoon, width: 5 }] : []),
    ...d.barricades.map(([lng, lat]) => ({ kind: 'point' as const, lng, lat, label: 'B', color: P.amber })),
  ]);
  return (
    <Card title="Detours and barricades" aside={list?.length ? (
      <button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={() => { navigator.clipboard?.writeText(list.map(advisory).join('\n')); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        {copied ? 'Copied' : 'Copy advisories'}
      </button>) : undefined}>
      {!list ? <p className="text-sm text-muted">Working out diversions…</p> : list.length ? (
        <ul className="space-y-2 text-[13px]">
          {list.map((d, i) => (
            <li key={i}>
              <button className="w-full text-left hover:underline" onClick={() => show(d)}>
                <span className="font-medium">{d.streets.join(' / ') || 'Unnamed road'}</span> <span className="text-signal-ink">{d.reason}</span>
                <span className="block text-muted">{d.extraMin === null ? 'No road detour: the area beyond is cut off.' : `Divert via ${d.via.slice(0, 3).join(', ') || 'nearby roads'}, +${Math.max(1, Math.round(d.extraMin))} min`} · {d.barricades.length} barricade point{d.barricades.length === 1 ? '' : 's'} · used by {people(d.people)} people</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No road that people normally use is blocked at this hour.</p>}
      <p className="mt-2 text-[12px] text-muted">Click one to see it: red is blocked, teal the detour, B the barricade points.</p>
    </Card>
  );
}

// ---- C6: recovery optimizer ----------------------------------------------------------------------

export function OptimizerPanel({ city, setScenario, busy, result, onRun }: Ctx & {
  busy: number | null; result: { options: PlanOption[]; evaluated: number; candidates: number } | null; onRun: (k: number) => void;
}) {
  const [k, setK] = useState(3);
  if (!city) return null;
  const label = (r: Recovery) => {
    const name = (e: number) => city.road.e[e]?.[7] || 'unnamed road';
    if (r.kind === 'reopen') return `Clear ${name(r.edge)}`;
    if (r.kind === 'pump') return `Pump ${name(r.edge)}`;
    if (r.kind === 'bridge') return `Temporary bridge: ${city.nodes.find((n) => n.id === r.node)?.name ?? r.node}`;
    if (r.kind === 'bus') return `Replacement bus: ${city.transit?.routes.find((x) => x.id === r.route)?.name ?? r.route}`;
    if (r.kind === 'camp') return `Relief medical camp: ${city.nodes.find((n) => n.id === r.node)?.name ?? r.node}`;
    return 'Shuttle';
  };
  return (
    <Card title="Recovery optimizer" aside={<span className="text-[13px] text-muted">{result ? `${result.evaluated} plans tried` : ''}</span>}>
      <div className="flex items-center gap-2 text-sm">
        <label className="flex items-center gap-2">Crews available
          <select className="rounded-lg bg-surface px-2 py-1" value={k} onChange={(e) => setK(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6].map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <button className={btnPrimary} onClick={() => onRun(k)} disabled={busy !== null}>{busy !== null ? `${Math.round(busy * 100)}%` : 'Find the best plan'}</button>
      </div>
      {result && (result.options.length ? (
        <ol className="mt-3 space-y-3 text-[13px]">
          {result.options.map((o, i) => (
            <li key={i} className="rounded-2xl bg-surface/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">Option {String.fromCharCode(65 + i)}{i === 0 ? ' · best' : ''}</span>
                <button className={btnGhost} onClick={() => setScenario((s) => ({ ...s, recovery: [...s.recovery, ...o.actions].slice(0, 40) }))}>Use it</button>
              </div>
              <ol className="mt-1 space-y-0.5">
                {o.steps.map((st, j) => <li key={j}>{j + 1}. {label(st.action)} <span className="text-muted">(+{Math.round(st.gainHours).toLocaleString('en-US')} person-hours)</span></li>)}
              </ol>
              <p className="mt-1 text-muted">Isolated neighbourhoods {o.isolatedBefore} → {o.isolatedAfter}. Total {Math.round(o.gainHours).toLocaleString('en-US')} person-hours of access won back.</p>
            </li>
          ))}
        </ol>
      ) : <p className="mt-3 text-sm text-muted">Nothing in the catalogue helps this scenario: no blocked road, failed bridge, shallow flood or downed line on a route people use.</p>)}
      <p className="mt-2 text-[12px] text-muted">Searches clearing roads, pumps, temporary bridges, replacement buses and relief medical camps for the scenario at hour 72, greedy with lazy evaluation. Options B and C do without the best first moves.</p>
    </Card>
  );
}

// ---- B2: crowding --------------------------------------------------------------------------

export function CrowdingPanel({ city, report, highlight, showOnMap }: Ctx & { report: CrowdReport | null; highlight: (o: Overlay[]) => void; showOnMap: () => void }) {
  if (!city) return null;
  const p = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <Card title="Crowding in the busiest hour" aside={<button className={`${btn} min-h-7 text-[13px] text-muted`} onClick={showOnMap}>Show on map</button>}>
      {!report ? <p className="text-sm text-muted">Assigning trips…</p> : (
        <>
          {report.roads.length ? (
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-muted"><th className="font-normal">Road</th><th className="text-right font-normal">Before</th><th className="text-right font-normal">Now</th></tr></thead>
              <tbody>
                {report.roads.map((r) => (
                  <tr key={r.name} className="cursor-pointer border-t border-ink/10 hover:bg-surface/60" onClick={() => highlight(r.edges.map((e) => ({ kind: 'line' as const, coords: city.road.e[e][4], color: P.signal, width: 7 })))}>
                    <td className="py-1.5 pr-2">{r.name}</td><td className="tabular py-1.5 text-right">{p(r.before)}</td>
                    <td className={`tabular py-1.5 text-right ${r.now > 1 ? 'text-signal-ink' : 'text-amber-ink'}`}>{p(r.now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-muted">No road above 80% of capacity.</p>}
          {report.lines.length > 0 && (
            <table className="mt-3 w-full text-[13px]">
              <thead><tr className="text-left text-muted"><th className="font-normal">Line</th><th className="text-right font-normal">Before</th><th className="text-right font-normal">Now</th></tr></thead>
              <tbody>
                {report.lines.map((l) => (
                  <tr key={l.route} className="border-t border-ink/10"><td className="py-1.5 pr-2">{l.name}</td><td className="tabular py-1.5 text-right">{p(l.before)}</td>
                    <td className={`tabular py-1.5 text-right ${l.now > 1 ? 'text-signal-ink' : ''}`}>{p(l.now)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <p className="mt-2 text-[12px] text-muted">Load against capacity. Trips from each neighbourhood to its nearest hospital, school and market; trip rate, vehicle share and capacities are assumptions. Shows where diverted traffic and riders pile up.
        {city.transit?.source.startsWith('OpenStreetMap') ? ' Only part of the transit network is mapped in OSM, so the mapped lines carry every rider and run fuller than they really would; a full GTFS feed fixes that.' : ''}</p>
    </Card>
  );
}

export type { Frame };
