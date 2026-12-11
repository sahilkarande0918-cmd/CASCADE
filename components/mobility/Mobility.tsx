'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as maplibregl from 'maplibre-gl';
import NavPill from '@/components/NavPill';
import Sky from '@/components/Sky';
import { Lane, mobilityWorker } from '@/lib/engine/client';
import type { CityData } from '@/lib/engine/types';
import { km } from '@/lib/engine/infer';
import { HOURS, stageAt, type DestKind, type Recovery, type Timeline } from '@/lib/mobility/engine';
import type { RouteAnswer } from '@/lib/mobility/route';
import { decodeMob, encodeMob, initialMob, mobAssumptions, type MobState } from '@/lib/mobility/state';
import type { MobView, Tool } from './MobilityMap';
import { radiusFor } from './MobilityMap';
import { P } from '@/lib/palette';
import { DistrictPanel, FailurePanel, MetricsPanel, RecoveryPanel, ReplayPanel, RoutePanel, ToolBar, TransitPanel, type Ctx } from './Panels';
import { pondingAt } from '@/lib/mobility/rain';
import { reportedState, reportOverlays, ReportsPanel, useReports } from './Reports';
import { CoveragePanel, CriticalPanel, CrowdingPanel, CutOffPanel, DetourPanel, HospitalPanel, OptimizerPanel } from './Response';
import type { CrowdReport } from '@/lib/mobility/crowding';
import { Guide, StepOne, StepThree, StepTwo } from './Simple';
import type { Critical, Detour, PlanOption } from '@/lib/mobility/analysis';
import type { Overlay } from './MobilityMap';

const MobilityMap = dynamic(() => import('./MobilityMap'), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-muted">Loading map…</div>,
});

export type CityIndex = { key: string; name: string; country: string }[];

export default function Mobility() {
  const [st, setSt] = useState<MobState>(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem('cascade:mobility'); } catch {}
    return decodeMob(location.hash) ?? (saved ? decodeMob(saved) : null) ?? initialMob();
  });
  const [cities, setCities] = useState<CityIndex>([]);
  const [loaded, setLoaded] = useState<CityData | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [tl, setTl] = useState<{ t: Timeline; key: string } | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hour, setHour] = useState(HOURS);
  const [playing, setPlaying] = useState(false);
  const [tool, setTool] = useState<Tool>('inspect');
  const [district, setDistrict] = useState(-1);
  const [origin, setOrigin] = useState<{ v: number; lng: number; lat: number } | null>(null);
  const [destKind, setDestKind] = useState<DestKind>('hospital');
  const [route, setRoute] = useState<{ r: { before: RouteAnswer; during: RouteAnswer; after: RouteAnswer }; key: string } | null>(null);
  const [showTrip, setShowTrip] = useState<'before' | 'during' | 'after'>('during');
  const [shuttleFrom, setShuttleFrom] = useState<number | null>(null);
  const lanes = useRef<{ tl: Lane; route: Lane; crit: Lane; det: Lane; opt: Lane; crowd: Lane } | null>(null);
  const [crit, setCrit] = useState<{ list: Critical[] | null; busy: number | null; key: string }>({ list: null, busy: null, key: '' });
  const [det, setDet] = useState<{ list: Detour[]; key: string } | null>(null);
  const [opt, setOpt] = useState<{ r: { options: PlanOption[]; evaluated: number; candidates: number } | null; busy: number | null; key: string }>({ r: null, busy: null, key: '' });
  const [highlight, setHighlight] = useState<Overlay[]>([]);
  // Simple view by default; expert tools on request, remembered on this device.
  const [expert, setExpertState] = useState(() => { try { return localStorage.getItem('cascade:expert') === '1'; } catch { return false; } });
  const setExpert = (x: boolean) => { setExpertState(x); try { localStorage.setItem('cascade:expert', x ? '1' : '0'); } catch {} };
  const [guide, setGuideState] = useState(() => { try { return localStorage.getItem('cascade:guided') !== '1'; } catch { return true; } });
  const closeGuide = () => { setGuideState(false); try { localStorage.setItem('cascade:guided', '1'); } catch {} };
  const [card, setCard] = useState<string | null>(null);
  const [tripOpt, setTripOpt] = useState<{ night: boolean; stepFree: boolean }>({ night: false, stepFree: false });
  const [roadColour, setRoadColour] = useState<MobView['roadColour']>('time');
  const [crowd, setCrowd] = useState<{ r: CrowdReport; key: string } | null>(null);
  const hub = useReports(st.city);
  const [useField, setUseField] = useState(false);
  const [reportEdge, setReportEdge] = useState<number | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    lanes.current = {
      tl: new Lane(mobilityWorker), route: new Lane(mobilityWorker), crit: new Lane(mobilityWorker),
      det: new Lane(mobilityWorker), opt: new Lane(mobilityWorker), crowd: new Lane(mobilityWorker),
    };
    const l = lanes.current;
    return () => Object.values(l).forEach((x) => x.dispose());
  }, []);

  useEffect(() => {
    fetch('/data/index.json').then((r) => r.json()).then(setCities).catch(() => setCities([]));
  }, []);

  useEffect(() => {
    const h = encodeMob(st);
    history.replaceState(null, '', `#${h}`);
    try { localStorage.setItem('cascade:mobility', h); } catch {}
  }, [st]);

  useEffect(() => {
    let live = true;
    fetch(`/data/${st.city}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: CityData) => { if (live) { setLoaded(d); setCityError(null); } })
      .catch((e) => live && setCityError(String(e.message ?? e)));
    return () => { live = false; };
  }, [st.city]);
  const city = loaded?.key === st.city ? loaded : null;
  const a = useMemo(() => mobAssumptions(st), [st]);
  // Field reports, when switched on, are folded into the scenario the engine sees.
  const reported = useMemo(() => reportedState(hub.reports), [hub.reports]);
  const scen = useMemo(() => (useField
    ? { ...st.s, closures: [...new Set([...st.s.closures, ...reported.closed])], cleared: reported.cleared }
    : st.s), [useField, st.s, reported]);
  const runKey = city ? JSON.stringify([city.key, scen, st.a]) : '';

  useEffect(() => {
    // Offline support for field teams; only in production builds, where assets are stable.
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  useEffect(() => {
    if (!city || !lanes.current) return;
    const id = setTimeout(() => {
      setProgress(0);
      lanes.current!.tl.send({ type: 'timeline', city: city.key, s: scen, a }, (msg) => {
        if (msg.type === 'progress') setProgress(msg.f);
        else if (msg.type === 'timeline') { setTl({ t: msg.t, key: runKey }); setError(null); setProgress(1); }
        else if (msg.type === 'error') setError(msg.message);
      });
    }, 150);
    return () => clearTimeout(id);
  }, [city, scen, a, runKey]);

  // The route finder follows the origin, destination kind, hour and scenario.
  const routeKey = origin && city ? JSON.stringify([runKey, origin.v, destKind, hour, tripOpt]) : '';
  useEffect(() => {
    if (!origin || !city || !lanes.current) return;
    const id = setTimeout(() => {
      lanes.current!.route.send({ type: 'route', city: city.key, s: scen, a, h: hour, origin: origin.v, kind: destKind, opt: tripOpt }, (msg) => {
        if (msg.type === 'route') setRoute({ r: { before: msg.before, during: msg.during, after: msg.after }, key: routeKey });
        else if (msg.type === 'error') setError(msg.message);
      });
    }, 200);
    return () => clearTimeout(id);
  }, [origin, city, scen, a, hour, destKind, tripOpt, routeKey]);

  const [mapWorld, setMapWorld] = useState<'disrupted' | 'recovered'>('recovered');
  const hasPlan = st.s.recovery.length > 0;
  const withPlan = mapWorld === 'recovered' && hasPlan;
  const detKey = city ? JSON.stringify([runKey, hour, withPlan]) : '';
  useEffect(() => {
    if (!city || !lanes.current || !expert) return;
    const id = setTimeout(() => {
      lanes.current!.det.send({ type: 'detours', city: city.key, s: scen, a, h: hour, rec: withPlan }, (msg) => {
        if (msg.type === 'detours') setDet({ list: msg.list, key: detKey });
      });
    }, 300);
    return () => clearTimeout(id);
  }, [city, scen, a, hour, withPlan, detKey, expert]);

  useEffect(() => {
    if (!city || !lanes.current || !expert) return;
    const id = setTimeout(() => {
      lanes.current!.crowd.send({ type: 'crowding', city: city.key, s: scen, a, h: hour, rec: withPlan }, (msg) => {
        if (msg.type === 'crowding') setCrowd({ r: msg.report, key: detKey });
      });
    }, 400);
    return () => clearTimeout(id);
  }, [city, scen, a, hour, withPlan, detKey, expert]);

  const runCriticality = () => {
    if (!city || !lanes.current) return;
    setCrit({ list: null, busy: 0, key: runKey });
    lanes.current.crit.send({ type: 'criticality', city: city.key, s: scen, a }, (msg) => {
      if (msg.type === 'progress') setCrit((c) => ({ ...c, busy: msg.f }));
      else if (msg.type === 'criticality') setCrit({ list: msg.list, busy: null, key: runKey });
      else if (msg.type === 'error') { setCrit({ list: null, busy: null, key: '' }); setError(msg.message); }
    });
  };
  const runOptimizer = (k: number) => {
    if (!city || !lanes.current) return;
    setOpt({ r: null, busy: 0, key: runKey });
    lanes.current.opt.send({ type: 'optimize', city: city.key, s: scen, a, k }, (msg) => {
      if (msg.type === 'progress') setOpt((o) => ({ ...o, busy: msg.f }));
      else if (msg.type === 'optimize') setOpt({ r: { options: msg.options, evaluated: msg.evaluated, candidates: msg.candidates }, busy: null, key: runKey });
      else if (msg.type === 'error') { setOpt({ r: null, busy: null, key: '' }); setError(msg.message); }
    });
  };

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setHour((h) => { if (h >= HOURS) { setPlaying(false); return h; } return h + 1; }), 180);
    return () => clearInterval(id);
  }, [playing]);

  const update = useCallback((f: (s: MobState) => MobState) => setSt((s) => f(s)), []);
  const setScenario = useCallback((f: (s: MobState['s']) => MobState['s']) => update((x) => ({ ...x, s: f(x.s) })), [update]);
  const setCityKey = (key: string) => {
    setSt(initialMob(key)); setTl(null); setRoute(null); setOrigin(null); setDistrict(-1); setHour(HOURS);
  };

  const fresh = tl && tl.key === runKey ? tl.t : null;
  const frameD = fresh ? fresh.frames[fresh.disrupted[hour]] : null;
  const frameR = fresh ? fresh.frames[fresh.recovered[hour]] : null;
  const shown = withPlan ? frameR : frameD;

  const toggleRecovery = (r: Recovery) => setScenario((s) => {
    const k = JSON.stringify(r);
    return { ...s, recovery: s.recovery.some((x) => JSON.stringify(x) === k) ? s.recovery.filter((x) => JSON.stringify(x) !== k) : [...s.recovery, r].slice(0, 40) };
  });

  const onRoad = (edge: number) => {
    if (tool === 'report') { setReportEdge(edge); return; }
    if (tool === 'close') setScenario((s) => ({ ...s, closures: s.closures.includes(edge) ? s.closures.filter((x) => x !== edge) : [...s.closures, edge].slice(0, 500) }));
    else if (tool === 'reopen') toggleRecovery({ kind: 'reopen', edge });
    else if (tool === 'pump') toggleRecovery({ kind: 'pump', edge });
  };
  const onBridge = (id: string) => {
    if (tool === 'bridge') setScenario((s) => ({ ...s, bridges: s.bridges.includes(id) ? s.bridges.filter((x) => x !== id) : [...s.bridges, id] }));
    else if (tool === 'tempbridge') toggleRecovery({ kind: 'bridge', node: id });
  };
  const onStop = (i: number) => {
    if (shuttleFrom === null) setShuttleFrom(i);
    else { if (i !== shuttleFrom) toggleRecovery({ kind: 'shuttle', from: shuttleFrom, to: i }); setShuttleFrom(null); }
  };
  const onPoint = (lng: number, lat: number) => {
    if (!city) return;
    if (tool === 'quake') setScenario((s) => ({ ...s, quake: { lng, lat, mag: s.quake?.mag ?? 6.3 } }));
    if (tool === 'route') {
      let best = Infinity, v = -1;
      city.road.v.forEach(([x, y], i) => { const d = km({ lng, lat }, { lng: x, lat: y }); if (d < best) { best = d; v = i; } });
      if (v >= 0) setOrigin({ v, lng: city.road.v[v][0], lat: city.road.v[v][1] });
    }
  };

  const stage = stageAt(st.s, a, hour);
  const pond = useMemo(() => (city && st.s.rain?.length ? pondingAt(city, st.s.rain, a, hour) : null), [city, st.s.rain, a, hour]);
  const trip = route && route.key === routeKey ? route.r[showTrip] : null;
  const view: MobView = {
    frame: shown, stage, pond, quake: st.s.quake,
    quakeRings: st.s.quake ? [radiusFor(st.s.quake.mag, a['quake.bridgePga']), radiusFor(st.s.quake.mag, a['quake.roadPga'])] : [],
    closures: st.s.closures, bridgesFailed: st.s.bridges, recovery: st.s.recovery,
    legs: trip ? [...(trip.pt?.legs ?? []), ...(showTrip === 'before' ? [] : [])] : [],
    origin: origin ? [origin.lng, origin.lat] : null,
    selectedDistrict: district,
    overlays: [...highlight, ...(city ? reportOverlays(city, hub.reports) : []), ...(trip?.drive ? [{ kind: 'line' as const, coords: trip.drive.legs[0].coords, color: P.coral, width: 3 }] : [])],
    roadColour, load: crowd && crowd.key === detKey ? crowd.r.now.road : null,
  };

  const ctx: Ctx = { city, st, a, update, setScenario, hour, fresh, frameD, frameR, hasPlan };

  return (
    <div className="relative isolate flex min-h-dvh flex-col text-ink lg:h-dvh lg:overflow-hidden">
      <Sky fixed still />
      <div className="px-4 pt-4"><NavPill action={{ href: '/dashboard', label: 'Cascade simulator' }} /></div>
      <div className="grid flex-1 grid-cols-1 gap-4 p-4 lg:min-h-0 lg:grid-cols-[330px_minmax(0,1fr)_400px]">
        <aside className="order-2 flex flex-col gap-4 lg:order-1 lg:overflow-y-auto lg:pr-1">
          <ViewSwitch expert={expert} setExpert={setExpert} openGuide={() => setGuideState(true)} />
          {!expert ? <StepOne {...ctx} cities={cities} setCityKey={setCityKey} card={card} setCard={setCard} /> : <>
          <FailurePanel {...ctx} cities={cities} setCityKey={setCityKey} tool={tool} setTool={setTool} />
          <TransitPanel {...ctx} toggleRecovery={toggleRecovery} />
          <RecoveryPanel {...ctx} tool={tool} setTool={setTool} shuttleFrom={shuttleFrom} />
          <ReportsPanel city={city} hub={hub} edge={reportEdge} setEdge={setReportEdge} use={useField} setUse={setUseField} frame={frameD} pickRoad={() => setTool('report')} />
          <ReplayPanel {...ctx} />
          </>}
        </aside>

        <main className="order-1 flex min-h-[64vh] flex-col overflow-hidden rounded-3xl bg-cream/60 shadow-[0_20px_60px_-30px_color-mix(in_oklab,var(--ink)_40%,transparent)] lg:order-2 lg:min-h-0">
          {expert && <ToolBar tool={tool} setTool={(t) => { setTool(t); setShuttleFrom(null); }} hasPlan={hasPlan} mapWorld={mapWorld} setMapWorld={setMapWorld} />}
          <div className="relative flex-1">
            {guide && <Guide onClose={closeGuide} />}
            {city ? (
              <MobilityMap city={city} view={view} tool={tool} onRoad={onRoad} onBridge={onBridge} onStop={onStop}
                onDistrict={(i) => setDistrict(i)} onPoint={onPoint} onReady={(m) => (mapRef.current = m)} />
            ) : (
              <div className="grid h-full place-items-center p-6 text-center"><p className="text-muted">{cityError ? `Could not load city data: ${cityError}` : 'Loading city data…'}</p></div>
            )}
            <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2">
              <div className="rounded-2xl bg-cream/85 px-4 py-2 backdrop-blur">
                <p className="text-[13px] text-muted">Simulated · hour {hour} of 72 · {mapWorld === 'recovered' && hasPlan ? 'with your fix' : 'no fix yet'}</p>
                <p className="tabular text-[15px]">{expert ? `River ${stage.toFixed(2)} m above drainage` : stage > 0 ? `River ${stage.toFixed(1)} m above normal` : st.s.rain?.length ? 'Heavy rain' : st.s.quake ? 'After the earthquake' : 'Normal day'}{st.s.quake ? ` · M${st.s.quake.mag.toFixed(1)} earthquake` : ''}</p>
              </div>
              <div className="flex flex-col items-end gap-2">
                {progress < 1 && <p className="rounded-full bg-cream/85 px-4 py-2 text-[14px] text-muted backdrop-blur">Simulating {Math.round(progress * 100)}%</p>}
                {!hub.online && <p className="rounded-full bg-amber px-4 py-2 text-[14px] text-ink">Offline: using saved city data</p>}
                {error && <p className="rounded-full bg-signal px-4 py-2 text-[14px] text-ink">Engine error: {error}</p>}
              </div>
            </div>
            <Legend mode={roadColour} setMode={setRoadColour} city={city} />
            {highlight.length > 0 && (
              <button className="absolute bottom-10 right-14 rounded-full bg-cream/90 px-3 py-1.5 text-[13px] shadow" onClick={() => setHighlight([])}>Clear highlight</button>
            )}
          </div>
          <div className="bg-cream/85 px-4 py-3 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <button className="inline-flex min-h-9 w-24 items-center justify-center rounded-full bg-amber px-3 text-sm font-medium text-ink hover:bg-ember"
                onClick={() => { if (!playing && hour >= HOURS) setHour(0); setPlaying(!playing); }}>{playing ? 'Pause' : hour >= HOURS ? 'Replay' : 'Play'}</button>
              <input type="range" min={0} max={HOURS} value={hour} onChange={(e) => { setPlaying(false); setHour(Number(e.target.value)); }}
                className="flex-1" aria-label="Hour of the scenario" aria-valuetext={`hour ${hour}`} />
              <span className="tabular w-20 text-right text-sm">T+{hour}h</span>
            </div>
            <p className="mt-1 text-xs text-muted">Press Play to watch the 72 hours unfold. Water rises to its peak over {a['hazard.riseHours']} h; fixes start when their crews arrive.</p>
          </div>
        </main>

        <aside className="order-3 flex flex-col gap-4 lg:overflow-y-auto lg:pl-1">
          {!expert ? <>
            <StepTwo {...ctx} />
            <StepThree {...ctx} busy={opt.busy} result={opt.key === runKey ? opt.r : null} onRun={runOptimizer} />
            {district >= 0 && <DistrictPanel {...ctx} district={district} close={() => setDistrict(-1)} />}
          </> : <>
          <MetricsPanel {...ctx} />
          {district >= 0 && <DistrictPanel {...ctx} district={district} close={() => setDistrict(-1)} />}
          <OptimizerPanel {...ctx} busy={opt.busy} result={opt.key === runKey ? opt.r : null} onRun={runOptimizer} />
          <CutOffPanel {...ctx} />
          <CoveragePanel {...ctx} />
          <HospitalPanel {...ctx} />
          <DetourPanel {...ctx} list={det && det.key === detKey ? det.list : null} highlight={setHighlight} />
          <CriticalPanel {...ctx} busy={crit.busy} list={crit.key === runKey ? crit.list : null} onRun={runCriticality} highlight={setHighlight} />
          <RoutePanel {...ctx} origin={origin} pick={() => setTool('route')} destKind={destKind} setDestKind={setDestKind}
            answer={route && route.key === routeKey ? route.r : null} showTrip={showTrip} setShowTrip={setShowTrip} clear={() => { setOrigin(null); setRoute(null); }}
            tripOpt={tripOpt} setTripOpt={setTripOpt} />
          <CrowdingPanel {...ctx} report={crowd && crowd.key === detKey ? crowd.r : null} highlight={setHighlight} showOnMap={() => setRoadColour('load')} />
          </>}
        </aside>
      </div>
    </div>
  );
}

function ViewSwitch({ expert, setExpert, openGuide }: { expert: boolean; setExpert: (x: boolean) => void; openGuide: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-full bg-cream/80 p-1 shadow-[0_10px_40px_-20px_color-mix(in_oklab,var(--ink)_30%,transparent)] backdrop-blur-xl">
      <div className="flex flex-1 gap-1" role="radiogroup" aria-label="View">
        <button role="radio" aria-checked={!expert} onClick={() => setExpert(false)} className={`flex-1 rounded-full px-3 py-1.5 text-sm ${!expert ? 'bg-amber font-medium' : ''}`}>Simple</button>
        <button role="radio" aria-checked={expert} onClick={() => setExpert(true)} className={`flex-1 rounded-full px-3 py-1.5 text-sm ${expert ? 'bg-amber font-medium' : ''}`}>Expert tools</button>
      </div>
      <button onClick={openGuide} aria-label="How it works" className="grid size-8 place-items-center rounded-full bg-surface text-sm font-medium">?</button>
    </div>
  );
}

function Legend({ mode, setMode, city }: { mode: MobView['roadColour']; setMode: (m: MobView['roadColour']) => void; city: CityData | null }) {
  const sw = (c: string) => <span className="inline-block h-1.5 w-5 rounded-full" style={{ background: c }} />;
  const litShare = city ? (() => {
    let yes = 0, no = 0, all = 0;
    for (const e of city.road.e) { const n = e[4].length / 2; all += n; if (e[6] === 1) yes += n; else if (e[6] === 0) no += n; }
    return { yes: (100 * yes) / (all || 1), no: (100 * no) / (all || 1) };
  })() : null;
  const stepKnown = city?.transit?.stops.length ? (100 * city.transit.stops.filter((s) => s.step !== -1).length) / city.transit.stops.length : null;
  return (
    <div className="absolute bottom-10 left-3 hidden max-w-[300px] rounded-2xl bg-cream/90 px-3 py-2 text-[12px] backdrop-blur sm:block">
      <div className="mb-1.5 flex gap-1" role="radiogroup" aria-label="Colour roads by">
        {([['time', 'Travel time'], ['lit', 'Lighting'], ['load', 'Crowding']] as const).map(([m, l]) => (
          <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            className={`rounded-full px-2 py-0.5 ${mode === m ? 'bg-amber font-medium' : 'bg-surface'}`}>{l}</button>
        ))}
      </div>
      {mode === 'time' && <>
        <p className="mb-1">Drive time to the nearest hospital</p>
        <div className="flex items-center gap-1.5">{sw('var(--lagoon)')} 0 {sw('var(--amber)')} 20 {sw('var(--coral)')} 35 {sw('var(--dusk)')} 60+ min</div>
      </>}
      {mode === 'lit' && <>
        <p className="mb-1">Street lighting from OSM (lit tag)</p>
        <div className="flex items-center gap-1.5">{sw('var(--amber)')} lit {sw('var(--plum)')} unlit {sw('color-mix(in oklab, var(--ink) 40%, var(--cream))')} not recorded</div>
        {litShare && <p className="mt-1 text-muted">{litShare.yes.toFixed(0)}% of mapped road length tagged lit, {litShare.no.toFixed(0)}% unlit, the rest unknown.{stepKnown !== null ? ` ${stepKnown.toFixed(0)}% of stops record wheelchair access.` : ''}</p>}
      </>}
      {mode === 'load' && <>
        <p className="mb-1">Busiest-hour traffic against capacity</p>
        <div className="flex items-center gap-1.5">{sw('color-mix(in oklab, var(--lagoon) 70%, var(--cream))')} light {sw('var(--amber)')} 60% {sw('var(--coral)')} full {sw('var(--signal)')} 150%</div>
      </>}
      <div className="mt-1 flex items-center gap-1.5">{sw('var(--signal)')} closed, debris, bridge out {sw('color-mix(in oklab, var(--lagoon) 55%, var(--plum))')} flooded</div>
    </div>
  );
}
