# Cascade for Incursion 2027: SC-1 build list

Track 5 Survival City, SC-1: Resilient Urban Mobility, Maintaining Transportation Connectivity During Infrastructure Failures.
Scope comes from the brief's Objective and Must-Show Demo (pages 6 and 7). Database allowed: Vercel storage or Neon.

Status key: `[ ]` not started, `[~]` in progress, `[x]` done.

## Priority 1: required by the brief (judged)

- [x] **P1. Public transit and multimodal routing.** Load GTFS bus and metro routes. Show which routes break, and suggest alternatives that combine walking, bus and road.
- [x] **P2. Essential destinations: hospitals, schools and markets.** Use the organisers' list, plus what OSM already provides.
- [x] **P3. Import the organisers' dataset.** Their common OSM + GTFS snapshot, destination list and failure scenarios, alongside our pre-built cities. (`scripts/import-dataset.ts`)
- [x] **P4. Failures beyond floods.** Earthquake damage, damaged or closed roads, transit routes down. Several failures at once.
- [x] **P5. Before, after and recovery metrics panel.** Show each metric for the baseline, after the failure, and after the recovery plan:
  - % of locations still connected to essential places
  - number of isolated neighbourhoods
  - average travel time
  - connectivity improvement

## Priority 2: core mobility story

- [x] **C1. Golden-hour emergency coverage.** Travel time from every hospital and fire station, hour by hour. People outside 30 minutes.
- [x] **C2. Cut-off neighbourhood timeline.** When each ward becomes a road island, how many people are stranded, and an evacuate-by clock.
- [x] **C3. Hospital overload.** Patients redirect to the next reachable hospital. Flag hospitals whose arrivals surge against a normal day (bed counts are almost never in OSM, so the surge threshold is the editable assumption).
- [x] **C4. Road, bridge and transit-link criticality ranking.** Which single link costs the most access if lost. This also covers the brief's bonus "ranked list of links worth strengthening".
- [x] **C5. Detours and barricade plan.** For each blocked link: barricade points, detour route, and an advisory traffic police can use.
- [x] **C6. Mobility repair optimizer.** Given a budget of pumps, temporary bridges, road raising or extra buses, find where to place them to restore the most access.

## Priority 3: bonus items from the brief

- [x] **B1. Women's safety and accessibility layers.** Prefer lit streets (OSM `lit=*`) and step-free routes in recovery plans.
- [x] **B2. Crowding.** Show which remaining roads and transit routes get overloaded when others close.
- [x] **B3. Severity what-if control for every failure type.** Water level, earthquake intensity, road damage extent.

## Priority 4: realism and field use

- [x] **R1. Rain waterlogging.** Hourly rainfall, an assumed drain capacity, and low spots on the terrain model.
- [x] **R2. Replay of real past floods.** Chennai 2015 and Pune 2019, checked against satellite flood maps.
- [ ] **R3. Field reports.** Police or citizens mark a road flooded or clear, stored in Vercel storage or Neon. Simulated or mock reports only: the brief bans real personal data.
- [ ] **R4. Offline / PWA for field teams.**
- [x] **R5. Tomorrow's road map from the 72-hour forecast.** Optional: the brief says real-time feeds are not required.

## Dropped

- SMS alerts.

## Rules to keep (brief and earlier commitments)

- Document data sources, assumptions, limits and baseline comparisons on `/method`.
- Every simulated number labelled as simulated. Every real-world statistic sourced.
- No real personal data and no live infrastructure. Disclose external tools and libraries.
