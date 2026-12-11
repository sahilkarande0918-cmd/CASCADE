// Past floods to check the model against. Each event lists places that news and
// research reported as flooded, the rain that fell (where a figure is published)
// and the sources. There is no complete flood map for these events, so the check
// is one-sided: it shows which reported places the model floods, not false alarms.

import type { CityData } from '../engine/types';
import { handAt } from './engine';

export type ReplayEvent = {
  name: string;
  /** Hourly rain over the city, mm; empty when the flood came from upstream. */
  rain: number[];
  rainNote: string;
  /** Names of OSM features in the city file that mark each reported place. */
  places: { label: string; match: RegExp }[];
  note: string;
  sources: { label: string; url: string }[];
};

export const EVENTS: Record<string, ReplayEvent> = {
  chennai: {
    name: 'Chennai floods, 1 to 2 December 2015',
    rain: Array(24).fill(286 / 24),
    rainNote: '286 mm in 24 hours, the average 24-hour sum across stations (World Weather Attribution), spread evenly here because the hourly profile is not published; the real rain came in bursts.',
    places: [
      { label: 'Saidapet', match: /^Saidapet$/ },
      { label: 'Kotturpuram', match: /^Kotturpuram$/ },
      { label: 'Vadapalani', match: /^Vadapalani$/ },
    ],
    note: 'The Adyar overflowed. Saidapet and Kotturpuram, on its banks, stayed flooded for days; rescue teams worked in Vadapalani.',
    sources: [
      { label: 'World Weather Attribution: Chennai floods, December 2015', url: 'https://www.worldweatherattribution.org/chennai-floods-december-2015/' },
      { label: 'India Water Portal: Braving the deluge', url: 'https://www.indiawaterportal.org/governance-and-policy/governance/braving-deluge-chennais-worst-december' },
      { label: 'Deccan Chronicle: worst affected areas', url: 'https://www.deccanchronicle.com/nation/in-other-news/011216/chennai-floods-ground-floor-houses-and-apts-find-no-takers-in-worst-affected-areas.html' },
      { label: 'Business Standard (PTI): rain fury leaves Chennai marooned', url: 'https://www.business-standard.com/article/pti-stories/rain-fury-leaves-chennai-marooned-115120200336_1.html' },
    ],
  },
  pune: {
    name: 'Pune flash flood, 25 September 2019',
    rain: [112 / 3, 112 / 3, 112 / 3],
    rainNote: 'More than 112 mm in three hours, 8 to 11 pm (Citizen Matters).',
    places: [{ label: 'Sahakar Nagar', match: /^Sahakar Nagar$/ }],
    note: 'Most damage was along the Ambil Odha stream after Katraj lake overflowed. Streams are not in the drainage layer the river model uses (rivers and canals only), so only rain ponding can catch it: a known gap.',
    sources: [
      { label: 'Citizen Matters: the warnings Pune ignored', url: 'https://citizenmatters.in/pune-september-flash-floods-causes-and-aftermath/' },
      { label: 'Down To Earth: what fuelled the flood fury in Pune', url: 'https://www.downtoearth.org.in/news/natural-disasters/what-fuelled-this-year-s-flood-fury-in-pune--67154' },
    ],
  },
  valencia: {
    name: 'Valencia DANA, 29 October 2024',
    rain: [],
    rainNote: 'The water came down the Poyo ravine from rain far upstream, so no local rain is set; raise the river stage instead.',
    places: [
      { label: 'Paiporta', match: /Centro Sanitario Integrado Paiporta/ },
      { label: 'Sedaví', match: /Centre de Salut de Sedaví/ },
      { label: 'Alfafar', match: /^PAC Alfafar$/ },
    ],
    note: 'Paiporta, Sedaví and Alfafar, south of the city, were among the hardest hit. Places are marked by their health centres.',
    sources: [
      { label: 'Wikipedia: 2024 Spanish floods', url: 'https://en.wikipedia.org/wiki/2024_Spanish_floods' },
      { label: 'Universitat Politècnica de València: what caused the flooding', url: 'https://www.upv.es/noticias-upv/noticia-16128-estos-fueron-l-en.html' },
    ],
  },
};

export type ReplayRow = { label: string; found: boolean; lng: number; lat: number; hand: number };

/** The reported places, located in this city's data. */
export function replayPlaces(city: CityData, ev: ReplayEvent): ReplayRow[] {
  return ev.places.map(({ label, match }) => {
    const n = city.nodes.find((x) => match.test(x.name));
    return n ? { label, found: true, lng: n.lng, lat: n.lat, hand: Number.isFinite(n.hand) ? n.hand : handAt(city, n) } : { label, found: false, lng: 0, lat: 0, hand: NaN };
  });
}
