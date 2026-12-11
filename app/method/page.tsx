import type { Metadata } from 'next';
import Link from 'next/link';
import NavPill from '@/components/NavPill';
import Sky from '@/components/Sky';
import { ASSUMPTION_META, type AssumptionKey } from '@/lib/assumptions';
import { CITIES } from '@/lib/cities';

export const metadata: Metadata = { title: 'Method · Cascade' };

const groups = (() => {
  const g = new Map<string, AssumptionKey[]>();
  for (const k of Object.keys(ASSUMPTION_META) as AssumptionKey[]) {
    const name = ASSUMPTION_META[k].group;
    g.set(name, [...(g.get(name) ?? []), k]);
  }
  return [...g];
})();

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="grid gap-6 py-14 md:grid-cols-[4fr_8fr] md:gap-16">
      <h2 className="text-[clamp(1.75rem,1.2rem+1.8vw,2.6rem)]">{title}</h2>
      <div className="space-y-4 text-ink/85">{children}</div>
    </section>
  );
}

export default function Method() {
  return (
    <div className="relative isolate">
      <div className="relative isolate h-[46vh] min-h-[320px] overflow-hidden">
        <Sky />
        <div className="px-4 pt-4"><NavPill /></div>
        <div className="mx-auto mt-[9vh] max-w-5xl px-5">
          <h1 className="text-[clamp(1.9rem,1.2rem+4vw,5rem)]">How Cascade works,<br />and where it doesn’t.</h1>
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-5 pb-24">
        <p className="max-w-3xl pt-10 text-[clamp(1.125rem,1rem+0.5vw,1.4rem)] leading-snug">
          Cascade is a planning sketch, not a forecast. It shows how failures could travel through a city’s infrastructure,
          given open map data and a set of assumptions you can see and change. Every number it shows is a simulated scenario.
        </p>

        <Section title="Data">
          <p>
            <strong className="font-medium">Infrastructure and roads:</strong> OpenStreetMap, via the Overpass API, for a 10 × 10 km area of{' '}
            {Object.values(CITIES).map((c) => c.name).join(', ')}: substations, water works, pumping stations, water towers, hospitals,
            clinics, telecom masts, fuel stations, shelters, bridges, neighbourhoods, major roads, rivers, canals, coastline and power lines.
          </p>
          <p><strong className="font-medium">Elevation:</strong> AWS open Terrain Tiles (Terrarium encoding, zoom 13). These are surface models; buildings and trees can lift the ground they report.</p>
          <p><strong className="font-medium">Mobility layer:</strong> schools, markets and fire stations, road class and street lighting from OpenStreetMap; bus, metro, rail and tram lines from OpenStreetMap route relations. OSM transit coverage is partial (Pune has 11 of its many bus routes mapped), so Chennai uses the community ChennaiGTFS feed (MTC buses, CMRL metro, suburban rail) instead, and the importer reads any GTFS feed, and any organiser-supplied road network, destinations and failure scenarios (<code>scripts/import-dataset.ts</code>).</p>
          <p><strong className="font-medium">Live hazard seed:</strong> Open-Meteo’s forecast API (72-hour rainfall) and Flood API (GloFAS river discharge). Optional; the simulator works without it.</p>
          <p><strong className="font-medium">Explanations:</strong> optional Gemini free tier, which only narrates a failure chain the engine already computed. Without a key, a fixed template says the same thing.</p>
        </Section>

        <Section title="The model">
          <p><strong className="font-medium">Graph.</strong> Nodes are mapped facilities and neighbourhoods. Edges are dependencies of four kinds: power, water, hospital access and comms.</p>
          <p><strong className="font-medium">Hazard.</strong> A river flood as a bathtub model on height above the nearest mapped drainage (river, canal or coast). The stage rises linearly to its peak, then holds. A node fails when the water at it is deeper than its threshold; a road closes when it is deeper than the passable depth; a bridge fails above its deck clearance.</p>
          <p><strong className="font-medium">Cascade.</strong> A discrete-event simulation in 15-minute steps over 72 hours. A node keeps working while its inputs are met, or while the backup buffer for a lost input lasts (a generator, a battery, a tank), and fails the step the buffer runs out. AND edges must all be met; OR edges need any one supplier.</p>
          <p><strong className="font-medium">Road access.</strong> For each access dependency, the engine finds the route whose lowest point is highest (a bottleneck path). Access is lost when the water rises above that point.</p>
          <p><strong className="font-medium">Uncertainty.</strong> Monte Carlo over the peak stage and over which supplier an inferred edge really points at, giving the probability each node fails within 72 hours.</p>
          <p><strong className="font-medium">Optimizer.</strong> For a budget of up to three interventions, exhaustive search over the 15 best single moves. Above three, greedy search with lazy evaluation.</p>
          <p><strong className="font-medium">Tests.</strong> Unit tests cover a simple chain, AND versus OR logic, buffer expiry at the exact step, flood thresholds, bottleneck road access, that adding a backup never makes an outcome worse, determinism with a fixed seed and a golden replay.</p>
        </Section>

        <Section id="mobility" title="The mobility model">
          <p><strong className="font-medium">Network.</strong> Road segments between junctions, with a free-flow speed per road class. Public transport adds one node per line and stop, so changing lines costs a wait of half the headway. Buses follow the open roads (car time × the bus factor), so they detour when a road closes; metro and rail run on their own track and stop only when a station floods, an earthquake halts the line, or you take the line out.</p>
          <p><strong className="font-medium">Failures.</strong> Any mix of: a river flood (bathtub on height above drainage, rising to its peak then holding); an earthquake, where peak ground acceleration falls with distance by Joyner and Boore (1981), bridges close above a threshold and debris blocks a share of road segments that grows with shaking; roads closed by hand; bridges failed by hand; transit lines out of service. Shallow water slows cars by the depth-disruption curve of Pregnolato et al. (2017) and closes the road at the passable depth. Pedestrians walk round debris and barriers but not through deep water or across a missing bridge.</p>
          <p><strong className="font-medium">Neighbourhoods.</strong> A neighbourhood is an area, so its people can leave by any of up to three nearby junctions (within 1.2 km, at least 250 m apart); it is isolated only when every way out is cut.</p>
          <p><strong className="font-medium">Recovery.</strong> Clearing a road, a dewatering pump (lowers the water on a road and the roads touching it), a temporary bridge, a shuttle bus between two stops, a replacement bus on a line that is down, or a relief medical camp inside a cut-off neighbourhood (when no road can be reopened, care comes to the people). Each starts when its crew would arrive, so the plan plays out over the 72 hours.</p>
          <p><strong className="font-medium">Metrics.</strong> For every hour, three worlds: before (nothing failed), the failure, and the failure with the plan. Shortest-path searches from every open hospital, school, market and fire station give each junction and neighbourhood its travel time. Locations connected = share of road junctions with a road route to an open hospital, school and market. Isolated neighbourhood = no road route to any open hospital. Average travel times weight neighbourhoods by population and leave out the isolated ones, which are counted separately. Network in one piece = share of junctions in the largest part that still connects.</p>
          <p><strong className="font-medium">City response.</strong> Emergency coverage is the share of people within the response target of the nearest open hospital or fire station, by road, hour by hour. A neighbourhood is cut off from the first hour it has no road route to an open hospital, which is the latest a road evacuation can leave. Hospital surge sends everyone to the nearest hospital they can still reach and compares each hospital’s arrivals with a normal day. Critical links are found by removing each bridge, each of the 40 busiest roads (one per street name) and each transit line in turn and measuring the person-hours of access lost, with no route counted at the isolation penalty. Detours group the blocked segments people normally use, place barricades where open roads meet them, and route between the two furthest barricades on the open network. The recovery optimizer picks k actions from clearing roads, pumps, temporary bridges and replacement buses, greedy with lazy evaluation, scoring person-hours to hospitals, schools and markets at hour 72.</p>
          <p><strong className="font-medium">Rain waterlogging.</strong> A blue-spot screen, the kind road authorities use to find where rain collects. The ground grid is filled with the Priority-Flood algorithm (Barnes, Lehman and Mulla, 2014); a hollow can hold water up to the depth where it spills. Rain beyond the drainage capacity adds to a running excess each hour, a hollow collects that excess times a concentration factor up to its spill depth, and the drains empty it after the rain stops. Roads, junctions, stations and places in a hollow flood like they do under a river flood. The live button reads the next 72 hours of rain and the river forecast from Open-Meteo, so scrubbing to hour 24 gives tomorrow’s road map.</p>
          <p><strong className="font-medium">Checking against real floods.</strong> For Chennai (December 2015), Pune (September 2019) and Valencia (October 2024), the dashboard lists places that news and research reported as flooded, with sources, and shows the river stage at which the model floods each one and whether it is flooded now. There is no complete flood map for these events, so this checks misses only. Two misses are known: Pune’s worst flooding came from a stream the drainage layer does not include, and Valencia’s came down a ravine from rain far upstream.</p>
          <p><strong className="font-medium">Safety and accessibility.</strong> At night the trip planner multiplies walking time on unlit and unrecorded streets (OSM <code>lit</code> tag), so it prefers lit routes, and reports the share of the walk that is lit, unlit or not recorded. Step-free trips skip stops tagged as not wheelchair accessible and count the stops whose access is unknown. Shuttle actions in a recovery plan show the step-free status of both stops. Lighting and wheelchair tags are sparse in OSM; the map says how sparse.</p>
          <p><strong className="font-medium">Crowding.</strong> Each neighbourhood makes busiest-hour trips to its nearest hospital, school and market. Road trips follow the fastest open road and load it against a capacity per road class; the rest follow the fastest walk-and-transit route and load each line against vehicles an hour times people per vehicle. Comparing before and now shows where diverted traffic and riders pile up.</p>
          <p><strong className="font-medium">Tests.</strong> Diversion round a closed road, isolation when every route is cut, flooding of low roads only, a temporary bridge that helps only once it is in place, transit that keeps running when roads close, that a recovery action never makes a metric worse, deterministic earthquake damage, the published shapes of the two hazard curves, critical-link ranking, a detour round a closed road, hospital arrivals that add up, an optimizer that finds the temporary bridge ending an isolation, night routes that switch to a lit street, step-free trips that skip an inaccessible stop, and traffic that moves to the bypass when the main road closes.</p>
        </Section>

        <Section title="Impact">
          <p className="rounded-2xl bg-surface p-5 text-[17px]">
            Impact = Σ over neighbourhoods d, services s of w<sub>s</sub> × population<sub>d</sub> × hours<sub>d,s</sub> without service ÷ 1000
          </p>
          <p>
            The result is thousands of criticality-weighted person-hours of essential service lost over 72 hours. Services are power, water,
            access to a working hospital, and comms. Weights and the population used where OSM has none are assumptions, listed below.
          </p>
        </Section>

        <Section title="Provenance">
          <ul className="space-y-3">
            <li><span className="mr-2 rounded-full bg-lagoon/25 px-2 py-0.5 text-[14px] text-lagoon-ink">observed</span>Traced in OpenStreetMap: a mapped power line runs from the substation to the facility.</li>
            <li><span className="mr-2 rounded-full bg-dusk/15 px-2 py-0.5 text-[14px] text-dusk">inferred</span>Guessed from geography: the nearest supplier within a service radius, with a confidence. Most edges are inferred, because OSM rarely records what feeds what.</li>
            <li><span className="mr-2 rounded-full bg-amber/30 px-2 py-0.5 text-[14px] text-amber-ink">user-set</span>Confirmed, re-weighted or removed by you in the dashboard.</li>
          </ul>
        </Section>

        <Section title="Assumptions">
          <p>Every one of these is a planning assumption, not a measurement. Each can be changed in the dashboard and results recompute.</p>
          {groups.map(([name, keys]) => (
            <div key={name}>
              <h3 className="mt-6 text-[20px]">{name}</h3>
              <table className="mt-2 w-full text-[15px]">
                <tbody>
                  {keys.map((k) => (
                    <tr key={k} className="align-top odd:bg-surface/60">
                      <td className="px-3 py-2">{ASSUMPTION_META[k].label}{ASSUMPTION_META[k].note && <span className="block text-[14px] text-muted">{ASSUMPTION_META[k].note}</span>}</td>
                      <td className="tabular whitespace-nowrap px-3 py-2 text-right">{ASSUMPTION_META[k].value} {ASSUMPTION_META[k].unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </Section>

        <Section title="Limits">
          <ul className="list-disc space-y-2 pl-5">
            <li>The bathtub model ignores flow, timing along the river, drainage capacity, embankments and rainfall run-off. Height above the <em>nearest</em> drainage is a straight-line approximation, not a flow path.</li>
            <li>The elevation data is coarse (tens of metres) and is a surface model, so river banks and built-up ground can be misread by metres.</li>
            <li>Most dependencies are inferred. Real feeder networks, water mains and mast backhaul are not public. Treat every inferred edge as a hypothesis.</li>
            <li>Backup durations, thresholds and weights are generic defaults, not facility surveys.</li>
            <li>OSM coverage varies: Pune has 8 mapped substations and 2 telecom masts in the area, so single substations look more critical than they may be.</li>
            <li>Restoration is modelled only for the mobile-substation intervention; repair crews and failover switching are not modelled.</li>
            <li>Mobility: only major roads (down to unclassified) are in the graph, so lanes and residential streets that could offer a way out are missing; travel times assume free flow, one-way rules are ignored, and earthquake damage is a screening estimate, not a structural assessment.</li>
          </ul>
        </Section>

        <Section id="credits" title="Credits">
          <ul className="space-y-2">
            <li>Map data © OpenStreetMap contributors (ODbL). Basemap tiles: OpenFreeMap.</li>
            <li>Elevation: AWS open Terrain Tiles (Mapzen terrain, derived from SRTM and other public sources).</li>
            <li>Landing footage: “Obere Schleuse in Thun” by Nachtbold, CC0, via Wikimedia Commons.</li>
            <li>Sky footage: “2011-08-05 21-45-00-timelapse-clouds-seloncourt” by Thomas Bresson, CC BY 3.0, via Wikimedia Commons; cropped, colour graded and looped.</li>
            <li>Weather and river discharge: Open-Meteo (CC BY 4.0), GloFAS via the Copernicus Emergency Management Service.</li>
            <li>Explainer video: footage by Marsupium (CC0), Nachtbold (CC0) and “City skyline (time lapse)” (CC BY 3.0) via Wikimedia Commons; music “Ambient Documentary Build up” by tyops (CC BY 4.0) and sound effects by Joao_Janz (CC0) via Freesound; voiceover generated with Gnani Vachana. Full list in CREDITS.md.</li>
          </ul>
          <p className="pt-4"><Link href="/dashboard" className="underline decoration-ink/30 underline-offset-4 hover:decoration-ink">Open the simulator</Link></p>
        </Section>
      </main>
    </div>
  );
}
