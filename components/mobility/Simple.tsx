'use client';

import Link from 'next/link';
import { useState } from 'react';
import { btn, btnGhost, btnPrimary, Card } from '@/components/dashboard/Panels';
import type { CityData } from '@/lib/engine/types';
import { NO_FAILURE, type MobScenario } from '@/lib/mobility/engine';
import type { PlanOption } from '@/lib/mobility/analysis';
import { presetsFor } from '@/lib/mobility/presets';
import { storm } from '@/lib/mobility/rain';
import type { CityIndex } from './Mobility';
import type { Ctx } from './Panels';

// The simple view: three steps anyone can follow. What goes wrong, what breaks, how to fix it.

type CardDef = { id: string; title: string; line: string; mark: string; level: { label: string; min: number; max: number; step: number; value: (s: MobScenario) => number; set: (s: MobScenario, x: number) => MobScenario } | null; make: (city: CityData) => MobScenario };

const CITY_STAGE: Record<string, number> = { pune: 2, chennai: 2.5, valencia: 1.5 };
const preset = (city: CityData, id: string) => presetsFor(city).find((p) => p.id === id);
const from = (p: ReturnType<typeof preset>): MobScenario => ({ ...NO_FAILURE, stage: p?.stage ?? 0, closures: p?.closures ?? [], bridges: p?.bridges ?? [], transitOff: p?.transitOff ?? [], quake: p?.quake ?? null });

export const CARDS: CardDef[] = [
  {
    id: 'flood', title: 'River flood', line: 'The river rises over six hours and stays high.', mark: 'F',
    level: { label: 'How high the river rises', min: 0.5, max: 6, step: 0.1, value: (s) => s.stage, set: (s, x) => ({ ...s, stage: x }) },
    make: (c) => ({ ...NO_FAILURE, stage: CITY_STAGE[c.key] ?? 2 }),
  },
  {
    id: 'rain', title: 'Cloudburst', line: 'More rain than the drains can take, pooling in low streets.', mark: 'R',
    level: { label: 'Rain per hour (mm), for 3 hours', min: 30, max: 150, step: 5, value: (s) => s.rain?.[0] ?? 0, set: (s, x) => ({ ...s, rain: storm(x, 3) }) },
    make: () => ({ ...NO_FAILURE, rain: storm(80, 3) }),
  },
  {
    id: 'quake', title: 'Earthquake', line: 'Shaking closes bridges and brings debris down on roads.', mark: 'Q',
    level: { label: 'Magnitude', min: 5, max: 7.5, step: 0.1, value: (s) => s.quake?.mag ?? 6, set: (s, x) => ({ ...s, quake: s.quake && { ...s.quake, mag: x } }) },
    make: (c) => from(preset(c, 'quake')),
  },
  {
    id: 'bridges', title: 'Bridges and trains fail', line: 'The three lowest bridges close and metro and rail stop.', mark: 'B',
    level: null, make: (c) => from(preset(c, 'bridges')),
  },
  {
    id: 'combined', title: 'Everything at once', line: 'A flood, an earthquake and the metro down together.', mark: 'X',
    level: null, make: (c) => from(preset(c, 'combined')),
  },
];

export function StepOne({ city, st, setScenario, cities, setCityKey, card, setCard }: Ctx & {
  cities: CityIndex; setCityKey: (k: string) => void; card: string | null; setCard: (id: string | null) => void;
}) {
  const active = CARDS.find((c) => c.id === card);
  return (
    <>
      <Card title="Pick a city">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="City">
          {cities.map((c) => (
            <button key={c.key} role="radio" aria-checked={st.city === c.key} onClick={() => { setCityKey(c.key); setCard(null); }}
              className={`${btn} ${st.city === c.key ? 'bg-amber font-medium text-ink' : 'bg-surface text-ink hover:bg-surface-2'}`}>{c.name}</button>
          ))}
        </div>
      </Card>
      <Card title="1 · What goes wrong?" aside={<span className="text-[13px] text-amber-ink">Simulated</span>}>
        <div className="grid gap-2">
          {CARDS.map((c) => (
            <button key={c.id} aria-pressed={card === c.id} disabled={!city}
              onClick={() => { if (city) { setScenario(() => c.make(city)); setCard(c.id); } }}
              className={`flex items-start gap-3 rounded-2xl p-3 text-left transition-colors ${card === c.id ? 'bg-amber' : 'bg-surface hover:bg-surface-2'}`}>
              <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-medium ${card === c.id ? 'bg-ink text-cream' : 'bg-cream text-ink'}`} aria-hidden>{c.mark}</span>
              <span><span className="block text-[15px] font-medium">{c.title}</span><span className="block text-[13px] text-ink/70">{c.line}</span></span>
            </button>
          ))}
        </div>
        {active?.level && (
          <label className="mt-4 block text-sm">
            <span className="mb-1 flex justify-between text-muted"><span>{active.level.label}</span><span className="tabular text-ink">{active.level.value(st.s).toFixed(active.level.step < 1 ? 1 : 0)}</span></span>
            <input type="range" className="w-full" min={active.level.min} max={active.level.max} step={active.level.step} value={active.level.value(st.s)}
              onChange={(e) => setScenario((s) => active.level!.set(s, Number(e.target.value)))} />
          </label>
        )}
        {card && <button className={`${btnGhost} mt-3 w-full`} onClick={() => { setScenario(() => ({ ...NO_FAILURE })); setCard(null); }}>Back to a normal day</button>}
      </Card>
    </>
  );
}

const big = (x: number) => (x >= 1000 ? `${Math.round(x / 1000)},000` : `${Math.round(x)}`);

export function StepTwo({ fresh, frameD, frameR, hasPlan, hour, a, st }: Ctx) {
  if (!fresh || !frameD) return <Card title="2 · What breaks?"><p className="text-sm text-muted">Simulating…</p></Card>;
  const b = fresh.baseline.m, f = (hasPlan && frameR ? frameR : frameD).m;
  const nothing = JSON.stringify({ ...st.s, recovery: [] }) === JSON.stringify({ ...NO_FAILURE, recovery: [] });
  const out = f.inaccessible.hospital[0] + f.inaccessible.school[0] + f.inaccessible.market[0];
  const outBefore = b.inaccessible.hospital[0] + b.inaccessible.school[0] + b.inaccessible.market[0];
  const rows = [
    { n: big(f.isolatedPop), what: `people in ${f.isolated} neighbourhood${f.isolated === 1 ? '' : 's'} with no road to a hospital`, bad: f.isolated > b.isolated },
    { n: `${Math.max(0, out - outBefore)}`, what: 'hospitals, schools and markets flooded or cut off', bad: out > outBefore },
    { n: `${Math.round(100 - f.goldenPct)}%`, what: `of people beyond a ${a['mob.goldenMinutes']}-minute ambulance`, bad: f.goldenPct < b.goldenPct - 0.5 },
    { n: `${Math.round(f.connectedPct)}%`, what: 'of places can still reach a hospital, school and market', bad: f.connectedPct < b.connectedPct - 0.5 },
  ];
  return (
    <Card title="2 · What breaks?" aside={<span className="text-[13px] text-muted">hour {hour} of 72</span>}>
      {nothing ? <p className="text-sm text-muted">A normal day: everyone can reach care. Pick something to go wrong.</p> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.what} className="flex items-baseline gap-3">
              <span className={`tabular w-24 shrink-0 text-right text-[26px] leading-none ${r.bad ? 'text-signal-ink' : 'text-lagoon-ink'}`}>{r.n}</span>
              <span className="text-[14px]">{r.what}</span>
            </li>
          ))}
        </ul>
      )}
      {!nothing && <p className="mt-3 text-[12px] text-muted">{hasPlan ? 'With your fix in place. ' : ''}Drag the timeline under the map to watch it unfold. Red on the map is out of reach.</p>}
    </Card>
  );
}

export function StepThree({ st, setScenario, fresh, frameD, frameR, hasPlan, busy, result, onRun, city }: Ctx & {
  busy: number | null; result: { options: PlanOption[] } | null; onRun: (k: number) => void;
}) {
  const [crews, setCrews] = useState(3);
  const nothing = JSON.stringify({ ...st.s, recovery: [] }) === JSON.stringify({ ...NO_FAILURE, recovery: [] });
  if (nothing || !fresh || !frameD) return null;
  const best = result?.options[0];
  const d = frameD.m, r = frameR?.m;
  const name = (x: PlanOption['actions'][number]) => {
    if (!city) return '';
    if (x.kind === 'camp') return `Medical camp in ${city.nodes.find((n) => n.id === x.node)?.name ?? 'a cut-off area'}`;
    if (x.kind === 'bridge') return `Temporary bridge at ${city.nodes.find((n) => n.id === x.node)?.name ?? 'a failed bridge'}`;
    if (x.kind === 'reopen') return `Clear ${city.road.e[x.edge]?.[7] || 'a blocked road'}`;
    if (x.kind === 'pump') return `Pump water off ${city.road.e[x.edge]?.[7] || 'a flooded road'}`;
    if (x.kind === 'bus') return `Replacement bus for ${city.transit?.routes.find((t) => t.id === x.route)?.ref ?? 'a line'}`;
    return 'Shuttle bus';
  };
  return (
    <Card title="3 · Fix it">
      {!hasPlan ? (
        <>
          <p className="text-sm">How many repair crews do you have?</p>
          <div className="mt-2 flex items-center gap-2">
            {[1, 2, 3, 5].map((k) => <button key={k} className={`${btn} ${crews === k ? 'bg-amber font-medium' : 'bg-surface'}`} onClick={() => setCrews(k)}>{k}</button>)}
            <button className={`${btnPrimary} ml-auto`} disabled={busy !== null} onClick={() => onRun(crews)}>{busy !== null ? `Thinking… ${Math.round(busy * 100)}%` : 'Find the best fix'}</button>
          </div>
          {result && !best && <p className="mt-3 text-sm text-muted">Nothing on the list helps here: no blocked road, failed bridge or cut-off area a crew could fix.</p>}
          {best && (
            <div className="mt-3 rounded-2xl bg-surface/70 p-3 text-sm">
              <ol className="space-y-1">{best.actions.map((x, i) => <li key={i}>{i + 1}. {name(x)}</li>)}</ol>
              <button className={`${btnPrimary} mt-3 w-full`} onClick={() => setScenario((s) => ({ ...s, recovery: best.actions }))}>Use this plan</button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="text-sm">With the plan, at the hour shown:</p>
          <p className="mt-2 text-[15px]">
            Cut-off neighbourhoods <span className="tabular text-signal-ink">{d.isolated}</span> → <span className="tabular text-lagoon-ink">{r?.isolated ?? d.isolated}</span>,
            people without a road to care <span className="tabular text-signal-ink">{big(d.isolatedPop)}</span> → <span className="tabular text-lagoon-ink">{big(r?.isolatedPop ?? d.isolatedPop)}</span>.
          </p>
          <ol className="mt-2 space-y-1 text-[13px] text-ink/80">{st.s.recovery.map((x, i) => <li key={i}>{i + 1}. {name(x)}</li>)}</ol>
          <button className={`${btnGhost} mt-3 w-full`} onClick={() => setScenario((s) => ({ ...s, recovery: [] }))}>Remove the plan</button>
        </>
      )}
      <p className="mt-2 text-[12px] text-muted">The planner tries clearing roads, pumps, temporary bridges, replacement buses and medical camps, and picks what reconnects the most people.</p>
    </Card>
  );
}

const STEPS = [
  { n: '1', t: 'Pick what goes wrong', d: 'A flood, a cloudburst, an earthquake or failed bridges, on a real city map.' },
  { n: '2', t: 'See who gets cut off', d: 'Cascade works out, hour by hour, which neighbourhoods lose their road to a hospital, school or market.' },
  { n: '3', t: 'Find the best fix', d: 'Tell it how many repair crews you have. It picks the actions that reconnect the most people.' },
];

export function Guide({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="guide-title">
      <div className="w-full max-w-xl rounded-3xl bg-cream p-6 shadow-2xl">
        <h2 id="guide-title" className="text-[24px]">How a city keeps moving when things break</h2>
        <ol className="mt-4 space-y-4">
          {STEPS.map((s) => (
            <li key={s.n} className="flex gap-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber text-[15px] font-medium">{s.n}</span>
              <span><span className="block text-[16px] font-medium">{s.t}</span><span className="block text-[14px] text-ink/75">{s.d}</span></span>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[13px] text-muted">Everything shown is a simulation built from open map data. Switch on Expert tools for the full set: trip planning, critical links, detours, crowding and more.</p>
        <div className="mt-5 flex gap-2">
          <Link href="/#explainer" className={`${btnGhost} flex-1`}>Watch the 2-minute video</Link>
          <button className={`${btnPrimary} flex-1`} onClick={onClose} autoFocus>Start</button>
        </div>
      </div>
    </div>
  );
}
