// Every default the model relies on, in one place.
//
// None of these are measurements. They are planning assumptions chosen to be
// plausible and easy to argue with. The /method page lists them all and the
// dashboard lets anyone change them; results recompute from whatever is set.

type Meta = { value: number; label: string; unit: string; group: string; note: string };

const DEFS = {
  // Backup buffers: how long a node keeps working after an input is lost.
  'backup.hospital.power': { value: 48, label: 'Hospital generator fuel', unit: 'h', group: 'Backup buffers', note: 'On-site diesel stock before a resupply is needed.' },
  'backup.hospital.water': { value: 24, label: 'Hospital water storage', unit: 'h', group: 'Backup buffers', note: 'Rooftop and sump tanks.' },
  'backup.hospital.access': { value: 24, label: 'Hospital fuel resupply window', unit: 'h', group: 'Backup buffers', note: 'How long a hospital can go without a reachable working fuel station.' },
  'backup.hospital.comms': { value: 12, label: 'Hospital comms fallback', unit: 'h', group: 'Backup buffers', note: 'Landline and radio fallback before coordination breaks down.' },
  'backup.clinic.power': { value: 4, label: 'Clinic backup power', unit: 'h', group: 'Backup buffers', note: 'Small inverter or generator.' },
  'backup.clinic.water': { value: 8, label: 'Clinic water storage', unit: 'h', group: 'Backup buffers', note: '' },
  'backup.telecom.power': { value: 4, label: 'Mast battery', unit: 'h', group: 'Backup buffers', note: 'Battery bank at a mobile mast.' },
  'backup.water_tower.water': { value: 8, label: 'Water tower storage', unit: 'h', group: 'Backup buffers', note: 'Hours of normal draw held in an elevated tank.' },
  'backup.pumping.power': { value: 0, label: 'Pumping station backup power', unit: 'h', group: 'Backup buffers', note: 'Assumes no on-site generator.' },
  'backup.water_works.power': { value: 2, label: 'Water works backup power', unit: 'h', group: 'Backup buffers', note: '' },
  'backup.fuel.power': { value: 0, label: 'Fuel station backup power', unit: 'h', group: 'Backup buffers', note: 'Pumps stop when power does.' },
  'backup.shelter.power': { value: 6, label: 'Shelter backup power', unit: 'h', group: 'Backup buffers', note: '' },
  'backup.shelter.water': { value: 12, label: 'Shelter water storage', unit: 'h', group: 'Backup buffers', note: '' },
  'backup.district.water': { value: 6, label: 'Household water storage', unit: 'h', group: 'Backup buffers', note: 'Typical overhead tank in a neighbourhood.' },
  'backup.district.comms': { value: 2, label: 'Phone battery', unit: 'h', group: 'Backup buffers', note: 'Before a district counts as without comms.' },

  // Flood thresholds: water depth at the node that takes it out.
  'depth.substation': { value: 0.3, label: 'Substation', unit: 'm', group: 'Flood depth that fails a node', note: 'Switchgear at ground level.' },
  'depth.water_works': { value: 0.5, label: 'Water works', unit: 'm', group: 'Flood depth that fails a node', note: '' },
  'depth.pumping': { value: 0.3, label: 'Pumping station', unit: 'm', group: 'Flood depth that fails a node', note: '' },
  'depth.water_tower': { value: 1.0, label: 'Water tower', unit: 'm', group: 'Flood depth that fails a node', note: 'Elevated tank, but valves sit at ground level.' },
  'depth.hospital': { value: 0.5, label: 'Hospital', unit: 'm', group: 'Flood depth that fails a node', note: 'Ground-floor plant rooms.' },
  'depth.clinic': { value: 0.3, label: 'Clinic', unit: 'm', group: 'Flood depth that fails a node', note: '' },
  'depth.telecom': { value: 0.5, label: 'Telecom mast', unit: 'm', group: 'Flood depth that fails a node', note: 'Equipment cabinet at the base.' },
  'depth.fuel': { value: 0.3, label: 'Fuel station', unit: 'm', group: 'Flood depth that fails a node', note: '' },
  'depth.shelter': { value: 0.5, label: 'Shelter', unit: 'm', group: 'Flood depth that fails a node', note: '' },
  'bridge.clearance': { value: 4, label: 'Bridge deck clearance', unit: 'm', group: 'Flood depth that fails a node', note: 'Height of a bridge deck above the ground under it.' },
  'road.passable': { value: 0.3, label: 'Passable road depth', unit: 'm', group: 'Flood depth that fails a node', note: 'Deeper than this and a road counts as blocked.' },

  // Inference: how dependencies are guessed when OSM does not record them.
  'radius.power': { value: 5, label: 'Substation service radius', unit: 'km', group: 'Dependency inference', note: 'A consumer is fed by its nearest substation within this distance.' },
  'radius.water': { value: 6, label: 'Water source service radius', unit: 'km', group: 'Dependency inference', note: 'Nearest tower first, else nearest pumping station or works.' },
  'radius.comms': { value: 2.5, label: 'Mast coverage radius', unit: 'km', group: 'Dependency inference', note: 'Any mast in range can serve (OR logic).' },
  'k.comms': { value: 3, label: 'Masts counted per consumer', unit: '', group: 'Dependency inference', note: '' },
  'k.hospital': { value: 2, label: 'Hospitals counted per district', unit: '', group: 'Dependency inference', note: 'A district has care if any of these is up and reachable.' },
  'k.fuel': { value: 2, label: 'Fuel stations counted per hospital', unit: '', group: 'Dependency inference', note: '' },

  // Impact.
  'weight.power': { value: 1, label: 'Power', unit: 'x', group: 'Criticality weights', note: '' },
  'weight.water': { value: 1, label: 'Water', unit: 'x', group: 'Criticality weights', note: '' },
  'weight.access': { value: 1.5, label: 'Access to a hospital', unit: 'x', group: 'Criticality weights', note: 'Weighted highest: losing it is the most direct risk to life.' },
  'weight.comms': { value: 0.5, label: 'Comms', unit: 'x', group: 'Criticality weights', note: '' },
  'pop.district': { value: 20000, label: 'District population when OSM has none', unit: 'people', group: 'Criticality weights', note: 'Used only where the OSM place has no population tag.' },

  // Hazard and simulation.
  'hazard.riseHours': { value: 6, label: 'Time to peak stage', unit: 'h', group: 'Hazard and simulation', note: 'Water rises linearly to the peak, then holds.' },
  'hazard.stageSigma': { value: 0.3, label: 'Stage uncertainty (1 sigma)', unit: 'm', group: 'Hazard and simulation', note: 'Spread of the peak stage across Monte Carlo runs.' },
  'hazard.ratingK': { value: 1.5, label: 'Live seed: metres per doubling of discharge', unit: 'm', group: 'Hazard and simulation', note: 'Turns a forecast discharge ratio into a stage. A rough rating curve, not a hydraulic model.' },
  'sim.runs': { value: 200, label: 'Monte Carlo runs', unit: '', group: 'Hazard and simulation', note: '' },

  // Interventions.
  'int.generatorHours': { value: 72, label: 'Added generator runtime', unit: 'h', group: 'Interventions', note: '' },
  'int.hardenMetres': { value: 1, label: 'Raise or harden by', unit: 'm', group: 'Interventions', note: 'Flood walls, raised plinth or relocated switchgear.' },
  'int.mobileDeployHours': { value: 12, label: 'Mobile substation arrives after', unit: 'h', group: 'Interventions', note: '' },

  // Mobility: travel speeds. Free-flow urban averages, not posted limits.
  'speed.motorway': { value: 60, label: 'Motorway', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.trunk': { value: 45, label: 'Trunk road', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.primary': { value: 35, label: 'Primary road', unit: 'km/h', group: 'Mobility: speeds', note: 'Typical of Indian arterials outside the peak.' },
  'speed.secondary': { value: 28, label: 'Secondary road', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.tertiary': { value: 22, label: 'Tertiary road', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.unclassified': { value: 18, label: 'Minor road', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.walk': { value: 4.5, label: 'Walking', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'bus.factor': { value: 1.5, label: 'Bus time vs car time', unit: 'x', group: 'Mobility: speeds', note: 'Buses follow the roads, slower than a car because of stops.' },
  'speed.metro': { value: 32, label: 'Metro', unit: 'km/h', group: 'Mobility: speeds', note: 'Including station dwell.' },
  'speed.rail': { value: 35, label: 'Suburban rail', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'speed.tram': { value: 15, label: 'Tram', unit: 'km/h', group: 'Mobility: speeds', note: '' },
  'headway.bus': { value: 15, label: 'Bus frequency when the data has none', unit: 'min', group: 'Mobility: speeds', note: 'Average wait is half of this.' },
  'headway.metro': { value: 8, label: 'Metro frequency when the data has none', unit: 'min', group: 'Mobility: speeds', note: '' },
  'headway.rail': { value: 20, label: 'Rail frequency when the data has none', unit: 'min', group: 'Mobility: speeds', note: '' },
  'headway.tram': { value: 10, label: 'Tram frequency when the data has none', unit: 'min', group: 'Mobility: speeds', note: '' },

  // Mobility: what a failure does.
  'mob.wadeDepth': { value: 0.3, label: 'Deepest water people walk through', unit: 'm', group: 'Mobility: failures', note: 'Above this a street is closed to pedestrians too.' },
  'mob.stationDepth': { value: 0.3, label: 'Water depth that closes a station', unit: 'm', group: 'Mobility: failures', note: 'Entrances and stairs flood first.' },
  'mob.placeDepth': { value: 0.5, label: 'Water depth that closes a school, market or fire station', unit: 'm', group: 'Mobility: failures', note: '' },
  'quake.bridgePga': { value: 0.35, label: 'Shaking that closes a bridge', unit: 'g', group: 'Mobility: failures', note: 'Peak ground acceleration above which a bridge is shut for inspection or damaged.' },
  'quake.roadPga': { value: 0.2, label: 'Shaking where road debris starts', unit: 'g', group: 'Mobility: failures', note: 'Below this no road is blocked by debris.' },
  'quake.roadPgaFull': { value: 0.8, label: 'Shaking where debris is at its worst', unit: 'g', group: 'Mobility: failures', note: 'Between the two, the chance a segment is blocked rises linearly.' },
  'quake.roadBlockMax': { value: 0.25, label: 'Share of road segments blocked at worst', unit: '', group: 'Mobility: failures', note: 'Collapsed buildings, fallen poles and cracks block some streets, not all of them.' },
  'quake.transitPga': { value: 0.15, label: 'Shaking that stops metro and rail', unit: 'g', group: 'Mobility: failures', note: 'Lines halt for track inspection.' },

  // Mobility: measuring access.
  'mob.goldenMinutes': { value: 30, label: 'Emergency response target', unit: 'min', group: 'Mobility: access', note: 'Drive time from the nearest hospital or fire station.' },
  'mob.transitMinutes': { value: 60, label: 'Reachable by public transport within', unit: 'min', group: 'Mobility: access', note: 'Walk plus transit, door to door.' },
  'mob.erPer1000': { value: 1.5, label: 'Hospital arrivals per 1,000 people per day', unit: '', group: 'Mobility: access', note: 'Emergency and urgent arrivals. Higher in a disaster; raise it to stress-test.' },
  'mob.surgePct': { value: 50, label: 'Rise in arrivals flagged as a surge', unit: '%', group: 'Mobility: access', note: 'Compared with the same hospital on a normal day.' },
  'mob.isolationPenalty': { value: 120, label: 'Minutes counted for someone with no route at all', unit: 'min', group: 'Mobility: access', note: 'Lets ranking and the optimizer weigh isolation against slow access.' },
  'mob.accessKmh': { value: 4.5, label: 'Last stretch from the road to the door', unit: 'km/h', group: 'Mobility: access', note: 'Walking speed for the straight-line gap between a place and its nearest junction.' },

  // Mobility: rain waterlogging (blue spots).
  'rain.drainMmh': { value: 25, label: 'Rain the drains can carry away', unit: 'mm/h', group: 'Mobility: rain', note: 'Rain above this rate starts to pond. Older city cores often manage less.' },
  'rain.concentration': { value: 5, label: 'A hollow collects rain from an area this many times its own', unit: 'x', group: 'Mobility: rain', note: 'Rough catchment ratio for a hollow on a city-scale grid.' },

  // Mobility: safety and accessibility.
  'safe.unlit': { value: 2, label: 'Night walking: an unlit street counts as', unit: 'x', group: 'Mobility: safety', note: 'Multiplies walking time, so night routes prefer lit streets (OSM lit=yes).' },
  'safe.unknownLit': { value: 1.3, label: 'Night walking: lighting unknown counts as', unit: 'x', group: 'Mobility: safety', note: 'Most streets have no lit tag in OSM.' },

  // Mobility: crowding in the busiest hour.
  'crowd.tripRate': { value: 0.1, label: 'Trips per person in the busiest hour', unit: '', group: 'Mobility: crowding', note: 'Split evenly between hospitals, schools and markets.' },
  'crowd.carShare': { value: 0.4, label: 'Share of trips by road vehicle', unit: '', group: 'Mobility: crowding', note: 'Car, two-wheeler or auto; the rest walk or take public transport.' },
  'crowd.occupancy': { value: 1.3, label: 'People per vehicle', unit: '', group: 'Mobility: crowding', note: '' },
  'cap.motorway': { value: 6000, label: 'Motorway capacity', unit: 'veh/h', group: 'Mobility: crowding', note: 'Both directions.' },
  'cap.trunk': { value: 4000, label: 'Trunk road capacity', unit: 'veh/h', group: 'Mobility: crowding', note: '' },
  'cap.primary': { value: 2600, label: 'Primary road capacity', unit: 'veh/h', group: 'Mobility: crowding', note: '' },
  'cap.secondary': { value: 1800, label: 'Secondary road capacity', unit: 'veh/h', group: 'Mobility: crowding', note: '' },
  'cap.tertiary': { value: 1200, label: 'Tertiary road capacity', unit: 'veh/h', group: 'Mobility: crowding', note: '' },
  'cap.unclassified': { value: 700, label: 'Minor road capacity', unit: 'veh/h', group: 'Mobility: crowding', note: '' },
  'cap.bus': { value: 70, label: 'People per bus', unit: '', group: 'Mobility: crowding', note: 'Crush load, standing included.' },
  'cap.metro': { value: 900, label: 'People per metro train', unit: '', group: 'Mobility: crowding', note: '' },
  'cap.rail': { value: 1500, label: 'People per suburban train', unit: '', group: 'Mobility: crowding', note: '' },
  'cap.tram': { value: 200, label: 'People per tram', unit: '', group: 'Mobility: crowding', note: '' },

  // Mobility: recovery actions and when they take effect.
  'rec.reopenHours': { value: 6, label: 'Clearing a blocked road takes', unit: 'h', group: 'Mobility: recovery', note: 'Debris removal or a cleared barricade.' },
  'rec.bridgeHours': { value: 24, label: 'Temporary bridge in place after', unit: 'h', group: 'Mobility: recovery', note: 'Bailey or modular bridge.' },
  'rec.pumpHours': { value: 2, label: 'Dewatering pump running after', unit: 'h', group: 'Mobility: recovery', note: '' },
  'rec.pumpMetres': { value: 0.4, label: 'Pump lowers water on its road by', unit: 'm', group: 'Mobility: recovery', note: 'On the road it is placed on and the roads touching it.' },
  'rec.campHours': { value: 12, label: 'Relief medical camp running after', unit: 'h', group: 'Mobility: recovery', note: 'Army, NDRF or NGO medical camp inside a cut-off neighbourhood.' },
  'rec.shuttleHours': { value: 1, label: 'Shuttle or replacement bus running after', unit: 'h', group: 'Mobility: recovery', note: '' },
  'rec.shuttleHeadway': { value: 10, label: 'Shuttle frequency', unit: 'min', group: 'Mobility: recovery', note: '' },
} satisfies Record<string, Meta>;

export type AssumptionKey = keyof typeof DEFS;
export type Assumptions = Record<AssumptionKey, number>;

export const ASSUMPTION_META: Record<AssumptionKey, Meta> = DEFS;

export const DEFAULT_ASSUMPTIONS = Object.fromEntries(
  Object.entries(DEFS).map(([k, m]) => [k, m.value]),
) as Assumptions;

/** Backup hours for a kind and service, 0 when none is assumed. */
export function backupHours(a: Assumptions, kind: string, type: string): number {
  return (a as Record<string, number>)[`backup.${kind}.${type}`] ?? 0;
}

export const SIM = { horizonHours: 72, stepHours: 0.25 } as const;
