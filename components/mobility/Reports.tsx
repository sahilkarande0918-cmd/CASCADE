'use client';

import { useCallback, useEffect, useState } from 'react';
import { btn, btnGhost, btnPrimary, Card } from '@/components/dashboard/Panels';
import type { CityData } from '@/lib/engine/types';
import type { Frame } from '@/lib/mobility/engine';
import { P } from '@/lib/palette';
import type { Overlay } from './MobilityMap';

export type FieldReport = { id: string; edge: number; status: 'flooded' | 'blocked' | 'clear'; depth_cm: number | null; note: string | null; created_at: string; pending?: boolean };
type Storage = 'shared' | 'none' | 'offline';

const clientId = () => {
  try {
    let id = localStorage.getItem('cascade:client');
    if (!id) { id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('cascade:client', id); }
    return id;
  } catch { return 'anonymous000'; }
};
const localKey = (city: string) => `cascade:reports:${city}`;
const readLocal = (city: string): FieldReport[] => { try { return JSON.parse(localStorage.getItem(localKey(city)) ?? '[]'); } catch { return []; } };
const writeLocal = (city: string, list: FieldReport[]) => { try { localStorage.setItem(localKey(city), JSON.stringify(list.slice(0, 300))); } catch {} };

/** Shared reports from the server, plus this device's own (pending until they sync). */
export function useReports(city: string) {
  const [shared, setShared] = useState<FieldReport[]>([]);
  const [local, setLocal] = useState<FieldReport[]>(() => readLocal(city));
  const [storage, setStorage] = useState<Storage>('none');
  const [online, setOnline] = useState(() => navigator.onLine);

  const refresh = useCallback(async () => {
    const pull = async () => {
      const r = await fetch(`/api/reports?city=${city}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setStorage(d.storage);
      setShared((d.reports ?? []).map((x: FieldReport) => ({ ...x, id: String(x.id) })));
      return d.storage as Storage;
    };
    try {
      // Push anything made while offline, then read again.
      if ((await pull()) === 'shared') {
        const waiting = readLocal(city).filter((x) => x.pending);
        for (const x of waiting) {
          const ok = await post(city, x).catch(() => null);
          if (ok) writeLocal(city, readLocal(city).filter((y) => y.id !== x.id));
        }
        if (waiting.length) { setLocal(readLocal(city)); await pull(); }
      }
    } catch { setStorage(navigator.onLine ? 'none' : 'offline'); }
  }, [city]);

  useEffect(() => {
    const on = () => { setOnline(true); refresh(); }, off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    const id = setTimeout(refresh, 0);
    return () => { clearTimeout(id); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [refresh]);

  const add = async (r: Omit<FieldReport, 'id' | 'created_at'>) => {
    const item: FieldReport = { ...r, id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, created_at: new Date().toISOString() };
    if (storage === 'shared' && navigator.onLine) {
      const saved = await post(city, item).catch(() => null);
      if (saved) { setShared((s) => [{ ...saved, id: String(saved.id) }, ...s]); return 'shared'; }
    }
    const next = [{ ...item, pending: storage !== 'none' }, ...readLocal(city)];
    writeLocal(city, next); setLocal(next);
    return storage === 'none' ? 'device' : 'queued';
  };
  const clearLocal = () => { writeLocal(city, []); setLocal([]); };
  return { reports: [...local, ...shared], storage, online, add, clearLocal };
}

async function post(city: string, r: FieldReport): Promise<FieldReport | null> {
  const res = await fetch('/api/reports', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ city, edge: r.edge, status: r.status, depth: r.depth_cm, note: r.note, client: clientId() }),
  });
  if (!res.ok) return null;
  return (await res.json()).report;
}

/** Latest report per segment wins. */
export function reportedState(reports: FieldReport[]) {
  const latest = new Map<number, FieldReport>();
  for (const r of [...reports].sort((a, b) => a.created_at.localeCompare(b.created_at))) latest.set(r.edge, r);
  const closed: number[] = [], cleared: number[] = [];
  for (const r of latest.values()) (r.status === 'clear' ? cleared : closed).push(r.edge);
  return { closed, cleared, latest };
}

export function reportOverlays(city: CityData, reports: FieldReport[]): Overlay[] {
  return [...reportedState(reports).latest.values()].flatMap((r) => {
    const e = city.road.e[r.edge];
    if (!e) return [];
    const [x, y] = e;
    return [{ kind: 'point' as const, lng: (city.road.v[x][0] + city.road.v[y][0]) / 2, lat: (city.road.v[x][1] + city.road.v[y][1]) / 2,
      label: r.status === 'flooded' ? 'F' : r.status === 'blocked' ? 'X' : 'C', color: r.status === 'clear' ? P.lagoon : r.status === 'flooded' ? P.dusk : P.signal }];
  });
}

export function ReportsPanel({ city, hub, edge, setEdge, use, setUse, frame, pickRoad }: {
  city: CityData | null; hub: ReturnType<typeof useReports>; edge: number | null; setEdge: (e: number | null) => void;
  use: boolean; setUse: (b: boolean) => void; frame: Frame | null; pickRoad: () => void;
}) {
  const [status, setStatus] = useState<FieldReport['status']>('flooded');
  const [depth, setDepth] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  if (!city) return null;
  const { reports, storage, online } = hub;
  const counts = { flooded: 0, blocked: 0, clear: 0 };
  for (const r of reportedState(reports).latest.values()) counts[r.status]++;
  const where = storage === 'shared' ? 'Shared with everyone using this city' : storage === 'offline' ? 'Offline: saved on this device, will sync' : 'Saved on this device only (no shared database configured)';
  const submit = async () => {
    if (edge === null) return;
    const d = depth === '' ? null : Math.max(0, Math.min(500, Math.round(Number(depth))));
    const r = await hub.add({ edge, status, depth_cm: Number.isFinite(d) ? d : null, note: note.trim().slice(0, 200) || null });
    setMsg(r === 'shared' ? 'Report shared.' : r === 'queued' ? 'Saved; it will sync when you are back online.' : 'Saved on this device.');
    setEdge(null); setNote(''); setDepth('');
  };
  const simulate = async () => {
    if (!frame) return;
    // Demo data, labelled as simulated: reports on the deepest flooded and the blocked roads the model already sees.
    const picks: Omit<FieldReport, 'id' | 'created_at'>[] = [...frame.reason.keys()].filter((i) => frame.reason[i] === 1).sort((x, y) => frame.depth[y] - frame.depth[x]).slice(0, 4)
      .map((i): Omit<FieldReport, 'id' | 'created_at'> => ({ edge: i, status: 'flooded', depth_cm: Math.round(frame.depth[i] * 100), note: 'Simulated report (demo)' }))
      .concat([...frame.reason.keys()].filter((i) => frame.reason[i] === 2 || frame.reason[i] === 4).slice(0, 2).map((i) => ({ edge: i, status: 'blocked' as const, depth_cm: null, note: 'Simulated report (demo)' })));
    for (const p of picks) await hub.add(p);
    setMsg(picks.length ? `${picks.length} simulated reports added.` : 'Nothing is flooded or blocked to report in this scenario.');
  };
  const street = edge !== null ? city.road.e[edge]?.[7] || 'unnamed road' : '';
  return (
    <Card title="Field reports" aside={<span className={`text-[13px] ${online ? 'text-muted' : 'text-signal-ink'}`}>{online ? `${reports.length} in 72 h` : 'offline'}</span>}>
      <p className="text-[13px] text-muted">{where}. All reports here are simulated demo data.</p>
      <p className="mt-1 text-[13px]"><span className="tabular">{counts.flooded}</span> flooded · <span className="tabular">{counts.blocked}</span> blocked · <span className="tabular">{counts.clear}</span> clear</p>
      <label className="mt-2 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} />Use reports in the simulation (a report beats the model on its road)</label>
      {edge === null ? (
        <div className="mt-2 flex flex-wrap gap-1">
          <button className={btnPrimary} onClick={pickRoad}>Report a road</button>
          <button className={btnGhost} onClick={simulate}>Add simulated reports</button>
          {hub.reports.some((r) => r.id.startsWith('local-')) && <button className={btnGhost} onClick={hub.clearLocal}>Clear this device&apos;s reports</button>}
        </div>
      ) : (
        <div className="mt-2 space-y-2 rounded-2xl bg-surface/70 p-3 text-[13px]">
          <p>Road: <span className="font-medium">{street}</span></p>
          <div className="flex gap-1" role="radiogroup" aria-label="What you see">
            {(['flooded', 'blocked', 'clear'] as const).map((s) => (
              <button key={s} role="radio" aria-checked={status === s} onClick={() => setStatus(s)} className={`${btn} ${status === s ? 'bg-amber font-medium' : 'bg-surface'}`}>{s}</button>
            ))}
          </div>
          {status === 'flooded' && <label className="flex items-center gap-2">Depth <input type="number" min={0} max={500} value={depth} onChange={(e) => setDepth(e.target.value)} className="w-20 rounded-lg bg-cream px-2 py-1" /> cm</label>}
          <label className="block">Note <span className="text-muted">(no names or phone numbers)</span>
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-lg bg-cream px-2 py-1" />
          </label>
          <div className="flex gap-1"><button className={btnPrimary} onClick={submit}>Send report</button><button className={btnGhost} onClick={() => setEdge(null)}>Cancel</button></div>
        </div>
      )}
      {msg && <p className="mt-2 text-[12px] text-muted">{msg}</p>}
    </Card>
  );
}
